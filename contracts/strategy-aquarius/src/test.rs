#![cfg(test)]
extern crate std;

use crate::{AquariusStrategy, AquariusStrategyClient};
use nema_mock_aquarius::{MockAquarius, MockAquariusClient};
use soroban_sdk::{
    testutils::Address as _,
    token::{StellarAssetClient, TokenClient},
    vec, Address, Env,
};

const UNIT: i128 = 10_000_000;
const FEE: u32 = 10;
const SLIPPAGE: u32 = 100;

struct Setup {
    env: Env,
    vault: Address,
    usdt0: TokenClient<'static>,
    usdt0_admin: StellarAssetClient<'static>,
    usdc_admin: StellarAssetClient<'static>,
    pool: MockAquariusClient<'static>,
    strategy: AquariusStrategyClient<'static>,
}

impl Setup {
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.cost_estimate().budget().reset_unlimited();

        let admin = Address::generate(&env);
        let vault = Address::generate(&env);
        let usdt0_sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
        let usdc_sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
        let usdt0 = usdt0_sac.address();
        let usdc = usdc_sac.address();

        let pool_id = env.register(
            MockAquarius,
            (admin.clone(), usdt0.clone(), usdc.clone(), FEE),
        );
        let strategy_id = env.register(
            AquariusStrategy,
            (vault.clone(), usdt0.clone(), pool_id.clone(), SLIPPAGE),
        );

        let setup = Setup {
            usdt0: TokenClient::new(&env, &usdt0),
            usdt0_admin: StellarAssetClient::new(&env, &usdt0),
            usdc_admin: StellarAssetClient::new(&env, &usdc),
            pool: MockAquariusClient::new(&env, &pool_id),
            strategy: AquariusStrategyClient::new(&env, &strategy_id),
            vault,
            env,
        };
        setup.seed_pool(100_000 * UNIT, 100_000 * UNIT);
        setup
    }

    fn seed_pool(&self, usdt0: i128, usdc: i128) {
        let seeder = Address::generate(&self.env);
        self.usdt0_admin.mint(&seeder, &usdt0);
        self.usdc_admin.mint(&seeder, &usdc);
        self.pool
            .deposit(&seeder, &vec![&self.env, usdt0 as u128, usdc as u128], &0);
    }

    fn fund_strategy(&self, amount: i128) {
        self.usdt0_admin.mint(&self.strategy.address, &amount);
        self.strategy.deposit(&amount);
    }
}

#[test]
fn single_sided_deposit_mints_lp_and_reports_conservative_balance() {
    let s = Setup::new();
    s.fund_strategy(1_000 * UNIT);

    let reported = s.strategy.balance();
    assert!(reported > 0);
    // Zap fees and rounding keep the reported value at or below the deposit.
    assert!(reported <= 1_000 * UNIT, "reported {reported}");
    assert!(s.pool.get_user_shares(&s.strategy.address) > 0);
}

#[test]
fn withdraw_returns_what_it_actually_paid() {
    let s = Setup::new();
    s.fund_strategy(1_000 * UNIT);
    let before = s.strategy.balance();
    let to = Address::generate(&s.env);

    let paid = s.strategy.withdraw(&(200 * UNIT), &to);
    assert_eq!(s.usdt0.balance(&to), paid);
    assert!(paid > 0 && paid <= 200 * UNIT, "paid {paid}");
    assert!(s.strategy.balance() < before);
}

#[test]
fn full_withdraw_exits_the_lp() {
    let s = Setup::new();
    s.fund_strategy(500 * UNIT);
    let to = Address::generate(&s.env);
    let reported = s.strategy.balance();
    let paid = s.strategy.withdraw(&reported, &to);
    assert_eq!(s.usdt0.balance(&to), paid);
    assert_eq!(s.pool.get_user_shares(&s.strategy.address), 0);
    assert_eq!(s.strategy.balance(), 0);
}

#[test]
fn manipulated_pool_price_cannot_over_report_balance() {
    let s = Setup::new();
    s.fund_strategy(1_000 * UNIT);
    // Dump USDT0 into the pool so a spot price marks USDC up.
    let manipulator = Address::generate(&s.env);
    s.usdt0_admin.mint(&manipulator, &(50_000 * UNIT));
    s.pool
        .swap(&manipulator, &0, &1, &(50_000 * UNIT as u128), &0);

    let reported = s.strategy.balance();
    let shares = s.pool.get_user_shares(&s.strategy.address);
    let out = s.pool.estimate_withdraw(&shares);
    let usdt_out = out.get(0).unwrap() as i128;
    let usdc_out = out.get(1).unwrap() as i128;
    let swapped = if usdc_out > 0 {
        s.pool.estimate_swap(&1, &0, &(usdc_out as u128)) as i128
    } else {
        0
    };
    let idle = s.usdt0.balance(&s.strategy.address);
    let exit = usdt_out + swapped + idle;
    // Never above what a real exit at current reserves would return.
    assert!(reported <= exit, "balance {reported} > exit {exit}");

    // Spot-pricing the USDC leg at the manipulated rate over-reports; the
    // conservative mark must stay strictly below that naive figure.
    let reserves = s.pool.get_reserves();
    let spot = if reserves.get(1).unwrap() > 0 {
        usdc_out * (reserves.get(0).unwrap() as i128) / (reserves.get(1).unwrap() as i128)
    } else {
        usdc_out
    };
    let naive = usdt_out + spot + idle;
    assert!(
        reported < naive,
        "conservative {reported} should trail naive {naive}"
    );
}

#[test]
fn harvest_reinvests_idle_usdt0_and_skips_aqua() {
    let s = Setup::new();
    s.fund_strategy(100 * UNIT);
    s.usdt0_admin.mint(&s.strategy.address, &(50 * UNIT));
    let idle_before = s.usdt0.balance(&s.strategy.address);
    assert!(idle_before >= 50 * UNIT);
    let put_to_work = s.strategy.harvest();
    assert_eq!(put_to_work, idle_before);
    assert!(s.strategy.balance() > 0);
}

#[test]
fn only_the_vault_moves_funds() {
    let s = Setup::new();
    s.env.set_auths(&[]);
    let thief = Address::generate(&s.env);
    assert!(s.strategy.try_deposit(&(UNIT)).is_err());
    assert!(s.strategy.try_withdraw(&UNIT, &thief).is_err());
    assert!(s.strategy.try_harvest().is_err());
    let _ = s.vault;
}
