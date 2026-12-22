//! Vault + XOXNO + Aquarius, covering LP entry, yield, imbalance, slippage
//! and a stuck Aquarius exit.

use nema_mock_aquarius::{MockAquarius, MockAquariusClient};
use nema_mock_lending::MockLending;
use nema_strategy_aquarius::{AquariusStrategy, AquariusStrategyClient};
use nema_strategy_xoxno::{XoxnoStrategy, XoxnoStrategyClient};
use nema_vault::{NemaVault, NemaVaultClient, VaultError, ONE_SHARE};
use soroban_sdk::{
    testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    vec, Address, Env, IntoVal,
};

const UNIT: i128 = ONE_SHARE;
const YEAR: u64 = 31_536_000;
const HUB_ID: u32 = 1;
const SPOKE_ID: u32 = 1;
const XOXNO_APR_BPS: u32 = 76;
const POOL_FEE: u32 = 10;
const SLIPPAGE_BPS: u32 = 100;

struct World {
    env: Env,
    vault: NemaVaultClient<'static>,
    xoxno: XoxnoStrategyClient<'static>,
    aqua: AquariusStrategyClient<'static>,
    pool: MockAquariusClient<'static>,
    asset: TokenClient<'static>,
    asset_admin: StellarAssetClient<'static>,
    usdc: TokenClient<'static>,
    shares: TokenClient<'static>,
}

impl World {
    fn new() -> Self {
        Self::with_slippage(SLIPPAGE_BPS)
    }

    fn with_slippage(max_slippage_bps: u32) -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.cost_estimate().budget().reset_unlimited();
        env.ledger().with_mut(|l| l.timestamp = 1_000_000);

        let admin = Address::generate(&env);
        let asset_sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
        let usdc_sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
        let share_sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
        let asset = asset_sac.address();
        let usdc = usdc_sac.address();
        let asset_admin = StellarAssetClient::new(&env, &asset);
        let usdc_admin = StellarAssetClient::new(&env, &usdc);

        let lending_id = env.register(
            MockLending,
            (admin.clone(), HUB_ID, asset.clone(), XOXNO_APR_BPS),
        );
        asset_admin.mint(&lending_id, &(1_000_000 * UNIT));

        let pool_id = env.register(
            MockAquarius,
            (admin.clone(), asset.clone(), usdc.clone(), POOL_FEE),
        );
        // Deep external liquidity so the strategy is a minority LP.
        let seeder = Address::generate(&env);
        asset_admin.mint(&seeder, &(500_000 * UNIT));
        usdc_admin.mint(&seeder, &(500_000 * UNIT));
        MockAquariusClient::new(&env, &pool_id).deposit(
            &seeder,
            &vec![&env, (500_000 * UNIT) as u128, (500_000 * UNIT) as u128],
            &0,
        );

        let vault_id = env.register(
            NemaVault,
            (
                admin.clone(),
                asset.clone(),
                share_sac.address(),
                admin.clone(),
                1_000u32,
                500u32,
                0u64,
            ),
        );
        StellarAssetClient::new(&env, &share_sac.address()).set_admin(&vault_id);

        let xoxno_id = env.register(
            XoxnoStrategy,
            (
                vault_id.clone(),
                asset.clone(),
                lending_id.clone(),
                HUB_ID,
                SPOKE_ID,
            ),
        );
        let aqua_id = env.register(
            AquariusStrategy,
            (
                vault_id.clone(),
                asset.clone(),
                pool_id.clone(),
                max_slippage_bps,
            ),
        );

        let vault = NemaVaultClient::new(&env, &vault_id);
        vault.propose_strategy(&xoxno_id, &10_000);
        vault.activate_strategy(&xoxno_id);
        vault.propose_strategy(&aqua_id, &10_000);
        vault.activate_strategy(&aqua_id);
        vault.set_allocation(&xoxno_id, &4_500);
        vault.set_allocation(&aqua_id, &4_500);

        World {
            vault,
            xoxno: XoxnoStrategyClient::new(&env, &xoxno_id),
            aqua: AquariusStrategyClient::new(&env, &aqua_id),
            pool: MockAquariusClient::new(&env, &pool_id),
            asset: TokenClient::new(&env, &asset),
            asset_admin,
            usdc: TokenClient::new(&env, &usdc),
            shares: TokenClient::new(&env, &share_sac.address()),
            env,
        }
    }

    fn user(&self, balance: i128) -> Address {
        let user = Address::generate(&self.env);
        self.asset_admin.mint(&user, &balance);
        user
    }

    fn deposit(&self, user: &Address, assets: i128) -> i128 {
        self.env.mock_auths(&[MockAuth {
            address: user,
            invoke: &MockAuthInvoke {
                contract: &self.vault.address,
                fn_name: "deposit",
                args: (user.clone(), assets, 0i128).into_val(&self.env),
                sub_invokes: &[MockAuthInvoke {
                    contract: &self.asset.address,
                    fn_name: "transfer",
                    args: (user.clone(), self.vault.address.clone(), assets).into_val(&self.env),
                    sub_invokes: &[],
                }],
            },
        }]);
        self.vault.deposit(user, &assets, &0)
    }

    fn withdraw(&self, user: &Address, shares: i128) -> i128 {
        self.env.mock_auths(&[MockAuth {
            address: user,
            invoke: &MockAuthInvoke {
                contract: &self.vault.address,
                fn_name: "withdraw",
                args: (user.clone(), shares, 0i128).into_val(&self.env),
                sub_invokes: &[MockAuthInvoke {
                    contract: &self.shares.address,
                    fn_name: "burn",
                    args: (user.clone(), shares).into_val(&self.env),
                    sub_invokes: &[],
                }],
            },
        }]);
        self.vault.withdraw(user, &shares, &0)
    }

    fn rebalance_both(&self) {
        self.env.set_auths(&[]);
        self.vault.rebalance(&self.xoxno.address);
        self.vault.rebalance(&self.aqua.address);
    }

    fn generate_pool_fees(&self) {
        // Round-trip swaps leave the fee in the reserves.
        let trader = Address::generate(&self.env);
        self.env.mock_all_auths();
        self.asset_admin.mint(&trader, &(20_000 * UNIT));
        self.pool
            .swap(&trader, &0, &1, &((20_000 * UNIT) as u128), &0);
        let got = self.usdc.balance(&trader);
        self.pool.swap(&trader, &1, &0, &(got as u128), &0);
    }
}

#[test]
fn two_strategies_keep_vault_invariants() {
    let w = World::new();
    let user = w.user(1_000 * UNIT);
    let shares = w.deposit(&user, 1_000 * UNIT);
    w.rebalance_both();

    assert_eq!(w.vault.strategies().len(), 2);
    assert!(w.xoxno.balance() > 0);
    assert!(w.aqua.balance() > 0);
    let total = w.vault.total_assets();
    assert!(
        total <= 1_000 * UNIT,
        "zap costs must not inflate assets: {total}"
    );
    assert!(total > 980 * UNIT, "total {total}");
    assert_eq!(
        w.vault.idle_assets() + w.xoxno.balance() + w.aqua.balance(),
        total
    );

    let out = w.withdraw(&user, shares);
    assert!(out > 980 * UNIT && out <= 1_000 * UNIT, "out {out}");
    assert_eq!(w.asset.balance(&user), out);
}

#[test]
fn deposit_rebalance_yield_withdraw_through_aquarius() {
    let w = World::new();
    let user = w.user(1_000 * UNIT);
    let shares = w.deposit(&user, 1_000 * UNIT);
    w.rebalance_both();

    let aqua_before = w.aqua.balance();
    w.generate_pool_fees();
    w.advance_year();
    let aqua_after = w.aqua.balance();
    assert!(
        aqua_after > aqua_before,
        "fees should raise LP value: {aqua_before} -> {aqua_after}"
    );

    w.env.set_auths(&[]);
    let fee_shares = w.vault.harvest();
    assert!(fee_shares > 0);

    let out = w.withdraw(&user, shares);
    assert!(out > 990 * UNIT, "out {out}");
    assert_eq!(w.shares.balance(&user), 0);
}

#[test]
fn pool_imbalance_does_not_over_report_aquarius_balance() {
    let w = World::new();
    let user = w.user(1_000 * UNIT);
    w.deposit(&user, 1_000 * UNIT);
    w.rebalance_both();
    let manipulator = Address::generate(&w.env);
    w.env.mock_all_auths();
    w.asset_admin.mint(&manipulator, &(200_000 * UNIT));
    w.pool
        .swap(&manipulator, &0, &1, &((200_000 * UNIT) as u128), &0);

    let reported = w.aqua.balance();
    let shares = w.pool.get_user_shares(&w.aqua.address);
    let out = w.pool.estimate_withdraw(&shares);
    let usdt_out = out.get(0).unwrap() as i128;
    let usdc_out = out.get(1).unwrap() as i128;
    let swapped = if usdc_out > 0 {
        w.pool.estimate_swap(&1, &0, &(usdc_out as u128)) as i128
    } else {
        0
    };
    let exit = usdt_out + swapped + w.asset.balance(&w.aqua.address);
    assert!(
        reported <= exit,
        "Aquarius balance {reported} > exit {exit}"
    );
    assert_eq!(
        w.vault.total_assets(),
        w.vault.idle_assets() + w.xoxno.balance() + reported
    );
}

#[test]
fn tight_slippage_rejects_a_dislocated_entry() {
    let w = World::with_slippage(1);
    let user = w.user(1_000 * UNIT);
    w.deposit(&user, 1_000 * UNIT);

    w.env.mock_all_auths();
    w.pool.set_shortfall(&true);

    w.env.set_auths(&[]);
    assert!(w.vault.try_rebalance(&w.aqua.address).is_err());
    assert_eq!(w.aqua.balance(), 0);
}

#[test]
fn vault_withdraw_fails_when_aquarius_cannot_exit() {
    let w = World::new();
    let user = w.user(1_000 * UNIT);
    let shares = w.deposit(&user, 1_000 * UNIT);
    w.rebalance_both();

    w.env.mock_all_auths();
    w.pool.set_killed_withdraw(&true);

    // Idle cash cannot cover a full exit, and Aquarius cannot unwind.
    w.env.mock_auths(&[MockAuth {
        address: &user,
        invoke: &MockAuthInvoke {
            contract: &w.vault.address,
            fn_name: "withdraw",
            args: (user.clone(), shares, 0i128).into_val(&w.env),
            sub_invokes: &[MockAuthInvoke {
                contract: &w.shares.address,
                fn_name: "burn",
                args: (user.clone(), shares).into_val(&w.env),
                sub_invokes: &[],
            }],
        },
    }]);
    assert_eq!(
        w.vault.try_withdraw(&user, &shares, &0),
        Err(Ok(VaultError::InsufficientLiquidity))
    );
}

#[test]
fn impaired_aquarius_keeps_withdrawals_open() {
    let w = World::new();
    let user = w.user(1_000 * UNIT);
    let shares = w.deposit(&user, 1_000 * UNIT);
    w.rebalance_both();

    w.env.mock_all_auths();
    w.pool.set_broken(&true);
    assert_eq!(
        w.vault.try_withdraw(&user, &shares, &0),
        Err(Ok(VaultError::StrategyUnavailable))
    );

    w.vault.report_unavailable(&w.aqua.address);
    assert_eq!(w.vault.impaired_strategies().len(), 1);

    // Cash still in the vault, plus XOXNO, can pay a partial withdrawal.
    let partial = shares / 10;
    let out = w.withdraw(&user, partial);
    assert!(out > 0, "out {out}");
    assert_eq!(w.asset.balance(&user), out);

    w.env.mock_all_auths();
    assert_eq!(
        w.vault.try_deposit(&user, &(10 * UNIT), &0),
        Err(Ok(VaultError::StrategyImpaired))
    );
}

impl World {
    fn advance_year(&self) {
        self.env.ledger().with_mut(|l| l.timestamp += YEAR);
    }
}
