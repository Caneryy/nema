#![no_std]
//! # Nema Aquarius strategy
//!
//! Provides single-sided USDT0 liquidity to an Aquarius AMM pool and reports
//! a conservative USDT0 value of the LP position. Only the bound vault can
//! move funds. There is no admin and no upgrade path. The same code runs
//! against `nema-mock-aquarius` on testnet.
//!
//! AQUA reward compounding is out of scope: `harvest` only reinvests idle
//! USDT0 sitting on the strategy.
//!
//! ## Entry and exit
//!
//! The vault pushes USDT0 here and calls `deposit`. The strategy swaps part
//! of that USDT0 into the paired token so the two sides match the pool
//! ratio, then adds liquidity. `withdraw` burns enough LP shares to cover
//! the request, swaps the paired token back to USDT0, and returns the USDT0
//! actually paid. A request at or above `balance()` exits the whole
//! position.
//!
//! Every swap and LP call is bounded by `max_slippage_bps` set at
//! construction.
//!
//! ## Conservative `balance()`
//!
//! `balance()` never reports more than a full exit at the current reserves
//! would return, and a manipulated pool price cannot inflate it:
//!
//! 1. Idle USDT0 on the strategy counts at face value.
//! 2. Idle paired tokens and the paired-token leg of the LP are valued at
//!    `min(token amount, simulated swap to USDT0, 1:1 peg)`. The 1:1 cap
//!    stops a flash imbalance from marking USDC up above one USDT0.
//! 3. The USDT0 leg of the LP counts at the amount `estimate_withdraw`
//!    would return.
//!
//! The result is therefore `<=` the USDT0 a real exit would produce after
//! selling the paired token into the same reserves (the exit can only do
//! better than the 1:1 cap when the pool is willing to pay more).

use nema_interfaces::{aquarius::AquariusPoolClient, strategy::Strategy};
use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contracterror, contractimpl, contracttype, panic_with_error, symbol_short,
    token::TokenClient,
    Address, Env, IntoVal, Vec,
};

const BPS: i128 = 10_000;
const DAY_IN_LEDGERS: u32 = 17_280;
const INSTANCE_BUMP: u32 = 60 * DAY_IN_LEDGERS;
const INSTANCE_THRESHOLD: u32 = INSTANCE_BUMP - DAY_IN_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum StrategyError {
    AmountNotPositive = 1,
    InvalidConfig = 2,
    SlippageExceeded = 3,
    PoolMismatch = 4,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub vault: Address,
    pub asset: Address,
    pub pool: Address,
    pub max_slippage_bps: u32,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Config,
}

#[contract]
pub struct AquariusStrategy;

#[contractimpl]
impl AquariusStrategy {
    pub fn __constructor(
        env: Env,
        vault: Address,
        asset: Address,
        pool: Address,
        max_slippage_bps: u32,
    ) {
        if max_slippage_bps == 0 || max_slippage_bps as i128 >= BPS {
            panic_with_error!(&env, StrategyError::InvalidConfig);
        }
        let tokens = AquariusPoolClient::new(&env, &pool).get_tokens();
        if token_index(&tokens, &asset).is_none() || tokens.len() != 2 {
            panic_with_error!(&env, StrategyError::PoolMismatch);
        }
        env.storage().instance().set(
            &DataKey::Config,
            &Config {
                vault,
                asset,
                pool,
                max_slippage_bps,
            },
        );
        extend_instance(&env);
    }

    pub fn config(env: Env) -> Config {
        config(&env)
    }

    /// Reinvests idle USDT0. Does not claim or compound AQUA rewards.
    /// Returns the USDT0 put back to work.
    pub fn harvest(env: Env) -> i128 {
        let cfg = config(&env);
        cfg.vault.require_auth();
        extend_instance(&env);
        let idle = token_balance(&env, &cfg.asset, &env.current_contract_address());
        if idle > 1 {
            enter(&env, &cfg, idle);
            idle
        } else {
            0
        }
    }
}

#[contractimpl]
impl Strategy for AquariusStrategy {
    fn asset(env: Env) -> Address {
        config(&env).asset
    }

    fn vault(env: Env) -> Address {
        config(&env).vault
    }

    fn balance(env: Env) -> i128 {
        conservative_balance(&env, &config(&env))
    }

    fn deposit(env: Env, amount: i128) {
        let cfg = config(&env);
        cfg.vault.require_auth();
        extend_instance(&env);
        if amount <= 0 {
            panic_with_error!(&env, StrategyError::AmountNotPositive);
        }
        enter(&env, &cfg, amount);
    }

    fn withdraw(env: Env, amount: i128, to: Address) -> i128 {
        let cfg = config(&env);
        cfg.vault.require_auth();
        extend_instance(&env);
        if amount <= 0 {
            panic_with_error!(&env, StrategyError::AmountNotPositive);
        }

        let me = env.current_contract_address();
        let reported = conservative_balance(&env, &cfg);
        let full = amount >= reported;
        exit(
            &env,
            &cfg,
            if full { reported.max(amount) } else { amount },
            full,
        );

        let held = token_balance(&env, &cfg.asset, &me);
        let pay = if full { held } else { amount.min(held) };
        if pay > 0 {
            TokenClient::new(&env, &cfg.asset).transfer(&me, &to, &pay);
        }
        pay
    }
}

fn enter(env: &Env, cfg: &Config, amount: i128) {
    let pool = pool(env, cfg);
    let (idx_a, idx_b, other) = sides(env, cfg, &pool);
    let reserves = pool.get_reserves();
    let r_a = reserves.get(idx_a).unwrap() as i128;
    let r_b = reserves.get(idx_b).unwrap() as i128;
    if r_a <= 0 || r_b <= 0 {
        panic_with_error!(env, StrategyError::PoolMismatch);
    }

    let swap_in = zap_swap_amount(amount, r_a, r_b, pool.get_fee_fraction());
    if swap_in > 0 {
        let expected = pool.estimate_swap(&idx_a, &idx_b, &(swap_in as u128)) as i128;
        let min_out = apply_slippage(expected, cfg.max_slippage_bps);
        authorize_transfers(env, &[(cfg.asset.clone(), pool.address.clone(), swap_in)]);
        pool.swap(
            &env.current_contract_address(),
            &idx_a,
            &idx_b,
            &(swap_in as u128),
            &(min_out as u128),
        );
    }

    let me = env.current_contract_address();
    let bal_a = token_balance(env, &cfg.asset, &me);
    let bal_b = token_balance(env, &other, &me);
    if bal_a <= 0 || bal_b <= 0 {
        panic_with_error!(env, StrategyError::SlippageExceeded);
    }

    let mut desired = Vec::new(env);
    // Pool deposit amounts follow token index order.
    if idx_a == 0 {
        desired.push_back(bal_a as u128);
        desired.push_back(bal_b as u128);
    } else {
        desired.push_back(bal_b as u128);
        desired.push_back(bal_a as u128);
    }
    let expected_shares = pool.estimate_deposit(&desired) as i128;
    let min_shares = apply_slippage(expected_shares, cfg.max_slippage_bps);
    authorize_transfers(
        env,
        &[
            (cfg.asset.clone(), pool.address.clone(), bal_a),
            (other, pool.address.clone(), bal_b),
        ],
    );
    pool.deposit(&me, &desired, &(min_shares as u128));
}

fn exit(env: &Env, cfg: &Config, amount: i128, full: bool) {
    let pool = pool(env, cfg);
    let (idx_a, idx_b, other) = sides(env, cfg, &pool);
    let me = env.current_contract_address();
    let shares = pool.get_user_shares(&me) as i128;
    if shares > 0 {
        let burn = if full {
            shares
        } else {
            shares_for_amount(env, cfg, &pool, idx_a, idx_b, shares, amount)
        };
        if burn > 0 {
            let estimated = pool.estimate_withdraw(&(burn as u128));
            let min_a = apply_slippage(estimated.get(idx_a).unwrap() as i128, cfg.max_slippage_bps);
            let min_b = apply_slippage(estimated.get(idx_b).unwrap() as i128, cfg.max_slippage_bps);
            let mut min_amounts = Vec::new(env);
            if idx_a == 0 {
                min_amounts.push_back(min_a as u128);
                min_amounts.push_back(min_b as u128);
            } else {
                min_amounts.push_back(min_b as u128);
                min_amounts.push_back(min_a as u128);
            }
            pool.withdraw(&me, &(burn as u128), &min_amounts);
        }
    }

    let other_bal = token_balance(env, &other, &me);
    if other_bal > 0 {
        let expected = pool.estimate_swap(&idx_b, &idx_a, &(other_bal as u128)) as i128;
        let min_out = apply_slippage(expected, cfg.max_slippage_bps);
        authorize_transfers(env, &[(other, pool.address.clone(), other_bal)]);
        pool.swap(
            &me,
            &idx_b,
            &idx_a,
            &(other_bal as u128),
            &(min_out as u128),
        );
    }
}

fn shares_for_amount(
    env: &Env,
    cfg: &Config,
    pool: &AquariusPoolClient,
    idx_a: u32,
    idx_b: u32,
    shares: i128,
    amount: i128,
) -> i128 {
    let lp_value = lp_value_usdt0(env, cfg, pool, idx_a, idx_b, shares);
    if lp_value <= 0 {
        return shares;
    }
    if amount >= lp_value {
        return shares;
    }
    let burn = (shares * amount + lp_value - 1) / lp_value;
    burn.clamp(1, shares)
}

/// Conservative USDT0 value of idle inventory plus the LP.
fn conservative_balance(env: &Env, cfg: &Config) -> i128 {
    let pool = pool(env, cfg);
    let (idx_a, idx_b, other) = sides(env, cfg, &pool);
    let me = env.current_contract_address();
    let idle_a = token_balance(env, &cfg.asset, &me);
    let idle_b = token_balance(env, &other, &me);
    let shares = pool.get_user_shares(&me) as i128;
    idle_a
        + value_other(env, &pool, idx_b, idx_a, idle_b)
        + lp_value_usdt0(env, cfg, &pool, idx_a, idx_b, shares)
}

fn lp_value_usdt0(
    _env: &Env,
    _cfg: &Config,
    pool: &AquariusPoolClient,
    idx_a: u32,
    idx_b: u32,
    shares: i128,
) -> i128 {
    if shares <= 0 {
        return 0;
    }
    let withdrawn = pool.estimate_withdraw(&(shares as u128));
    let out_a = withdrawn.get(idx_a).unwrap() as i128;
    let out_b = withdrawn.get(idx_b).unwrap() as i128;
    // After a hypothetical exit the paired token is swapped into the
    // remaining reserves, then capped at the 1:1 peg.
    let reserves = pool.get_reserves();
    let remain_a = (reserves.get(idx_a).unwrap() as i128 - out_a).max(0);
    let remain_b = (reserves.get(idx_b).unwrap() as i128 - out_b).max(0);
    let swapped = swap_out(out_b, remain_b, remain_a, pool.get_fee_fraction());
    out_a + swapped.min(out_b).max(0)
}

/// `min(amount, swap proceeds, 1:1 peg)` for the paired stablecoin.
fn value_other(
    _env: &Env,
    pool: &AquariusPoolClient,
    in_idx: u32,
    out_idx: u32,
    amount: i128,
) -> i128 {
    if amount <= 0 {
        return 0;
    }
    let swapped = pool.estimate_swap(&in_idx, &out_idx, &(amount as u128)) as i128;
    swapped.min(amount).max(0)
}

fn zap_swap_amount(amount: i128, reserve_a: i128, reserve_b: i128, fee_fraction: u32) -> i128 {
    if amount <= 1 {
        return 0;
    }
    // Constant-product zap: sell enough USDT0 that leftover USDT0 and
    // bought paired-token match the post-swap reserve ratio.
    let mut lo = 0i128;
    let mut hi = amount;
    for _ in 0..24 {
        let mid = (lo + hi) / 2;
        let out = swap_out(mid, reserve_a, reserve_b, fee_fraction);
        let left_a = amount - mid;
        let new_a = reserve_a + mid;
        let new_b = reserve_b - out;
        if new_a <= 0 || new_b <= 0 {
            hi = mid;
            continue;
        }
        // left_a / new_a  ?  out / new_b
        if left_a * new_b > out * new_a {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    lo.min(amount - 1).max(0)
}

fn swap_out(amount_in: i128, reserve_in: i128, reserve_out: i128, fee_fraction: u32) -> i128 {
    if amount_in <= 0 || reserve_in <= 0 || reserve_out <= 0 {
        return 0;
    }
    let fee = fee_fraction as i128;
    let in_with_fee = amount_in * (BPS - fee) / BPS;
    if in_with_fee <= 0 {
        return 0;
    }
    reserve_out * in_with_fee / (reserve_in + in_with_fee)
}

fn apply_slippage(amount: i128, slippage_bps: u32) -> i128 {
    if amount <= 0 {
        return 0;
    }
    amount * (BPS - slippage_bps as i128) / BPS
}

fn sides(env: &Env, cfg: &Config, pool: &AquariusPoolClient) -> (u32, u32, Address) {
    let tokens = pool.get_tokens();
    let idx_a = token_index(&tokens, &cfg.asset)
        .unwrap_or_else(|| panic_with_error!(env, StrategyError::PoolMismatch));
    let idx_b = 1 - idx_a;
    let other = tokens.get(idx_b).unwrap();
    (idx_a, idx_b, other)
}

fn token_index(tokens: &Vec<Address>, asset: &Address) -> Option<u32> {
    tokens.first_index_of(asset)
}

/// Pre-authorize the exact token pulls the pool is about to make. A later
/// call replaces the previous set, so every transfer needed by the next
/// pool invocation is listed together.
fn authorize_transfers(env: &Env, pulls: &[(Address, Address, i128)]) {
    let me = env.current_contract_address();
    let mut entries = Vec::new(env);
    for (token, to, amount) in pulls {
        if *amount <= 0 {
            continue;
        }
        entries.push_back(InvokerContractAuthEntry::Contract(SubContractInvocation {
            context: ContractContext {
                contract: token.clone(),
                fn_name: symbol_short!("transfer"),
                args: (me.clone(), to.clone(), *amount).into_val(env),
            },
            sub_invocations: Vec::new(env),
        }));
    }
    if !entries.is_empty() {
        env.authorize_as_current_contract(entries);
    }
}

fn token_balance(env: &Env, token: &Address, who: &Address) -> i128 {
    TokenClient::new(env, token).balance(who)
}

fn extend_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);
}

fn config(env: &Env) -> Config {
    env.storage().instance().get(&DataKey::Config).unwrap()
}

fn pool<'a>(env: &'a Env, cfg: &Config) -> AquariusPoolClient<'a> {
    AquariusPoolClient::new(env, &cfg.pool)
}

#[cfg(test)]
mod test;
