#![no_std]
//! # Mock Aquarius pool (testnet only)
//!
//! Constant-product stand-in for an Aquarius AMM pool. It implements the
//! standard pool surface Nema calls (`deposit`, `withdraw`, `swap`, reserve
//! and share views, estimates) so `nema-strategy-aquarius` runs unchanged
//! against it. Shares are accounted internally (`share_id` is this contract),
//! matching Aquarius pools whose LP token is the pool itself.
//!
//! Swap fees stay in the reserves, so LP shares appreciate with volume.
//! Admin helpers can freeze withdrawals or make every view fail, which lets
//! tests cover a stuck exit and `report_unavailable`.

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, token::TokenClient,
    Address, Env, Vec,
};

const FEE_DENOM: u128 = 10_000;
const DAY_IN_LEDGERS: u32 = 17_280;
const BUMP: u32 = 60 * DAY_IN_LEDGERS;
const THRESHOLD: u32 = BUMP - DAY_IN_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum PoolError {
    InvalidAmount = 1,
    InsufficientLiquidity = 2,
    Slippage = 3,
    Broken = 4,
    WithdrawKilled = 5,
    SameToken = 6,
    BadIndex = 7,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Admin,
    Token0,
    Token1,
    Reserve0,
    Reserve1,
    TotalShares,
    Fee,
    Shares(Address),
    Broken,
    KillWithdraw,
    Shortfall,
}

#[contract]
pub struct MockAquarius;

#[contractimpl]
impl MockAquarius {
    pub fn __constructor(
        env: Env,
        admin: Address,
        token_a: Address,
        token_b: Address,
        fee_fraction: u32,
    ) {
        if token_a == token_b || fee_fraction as u128 >= FEE_DENOM {
            panic_with_error!(&env, PoolError::InvalidAmount);
        }
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::Token0, &token_a);
        env.storage().instance().set(&DataKey::Token1, &token_b);
        env.storage().instance().set(&DataKey::Reserve0, &0u128);
        env.storage().instance().set(&DataKey::Reserve1, &0u128);
        env.storage().instance().set(&DataKey::TotalShares, &0u128);
        env.storage().instance().set(&DataKey::Fee, &fee_fraction);
        env.storage().instance().set(&DataKey::Broken, &false);
        env.storage().instance().set(&DataKey::KillWithdraw, &false);
        env.storage().instance().set(&DataKey::Shortfall, &false);
        bump(&env);
    }

    pub fn get_tokens(env: Env) -> Vec<Address> {
        assert_live(&env);
        tokens(&env)
    }

    pub fn get_reserves(env: Env) -> Vec<u128> {
        assert_live(&env);
        reserves_vec(&env)
    }

    pub fn get_total_shares(env: Env) -> u128 {
        assert_live(&env);
        total_shares(&env)
    }

    pub fn get_user_shares(env: Env, user: Address) -> u128 {
        assert_live(&env);
        user_shares(&env, &user)
    }

    pub fn get_fee_fraction(env: Env) -> u32 {
        assert_live(&env);
        fee(&env)
    }

    pub fn share_id(env: Env) -> Address {
        env.current_contract_address()
    }

    pub fn estimate_deposit(env: Env, desired_amounts: Vec<u128>) -> u128 {
        assert_live(&env);
        let (d0, d1) = pair(&env, &desired_amounts);
        preview_deposit(&env, d0, d1).2
    }

    pub fn estimate_withdraw(env: Env, share_amount: u128) -> Vec<u128> {
        assert_live(&env);
        let (a0, a1) = preview_withdraw(&env, share_amount);
        vec_u128(&env, a0, a1)
    }

    pub fn estimate_swap(env: Env, in_idx: u32, out_idx: u32, in_amount: u128) -> u128 {
        assert_live(&env);
        preview_swap(&env, in_idx, out_idx, in_amount)
    }

    pub fn deposit(
        env: Env,
        user: Address,
        desired_amounts: Vec<u128>,
        min_shares: u128,
    ) -> (Vec<u128>, u128) {
        user.require_auth();
        assert_live(&env);
        bump(&env);
        let (d0, d1) = pair(&env, &desired_amounts);
        if d0 == 0 || d1 == 0 {
            panic_with_error!(&env, PoolError::InvalidAmount);
        }

        let (used0, used1, shares) = preview_deposit(&env, d0, d1);
        if shares == 0 || shares < min_shares {
            panic_with_error!(&env, PoolError::Slippage);
        }

        let pool = env.current_contract_address();
        pull(&env, &token0(&env), &user, &pool, d0);
        pull(&env, &token1(&env), &user, &pool, d1);
        if d0 > used0 {
            push(&env, &token0(&env), &pool, &user, d0 - used0);
        }
        if d1 > used1 {
            push(&env, &token1(&env), &pool, &user, d1 - used1);
        }

        set_reserves(&env, reserve0(&env) + used0, reserve1(&env) + used1);
        set_total_shares(&env, total_shares(&env) + shares);
        set_user_shares(&env, &user, user_shares(&env, &user) + shares);
        (vec_u128(&env, used0, used1), shares)
    }

    pub fn withdraw(
        env: Env,
        user: Address,
        share_amount: u128,
        min_amounts: Vec<u128>,
    ) -> Vec<u128> {
        user.require_auth();
        assert_live(&env);
        if killed_withdraw(&env) {
            panic_with_error!(&env, PoolError::WithdrawKilled);
        }
        bump(&env);
        if share_amount == 0 || share_amount > user_shares(&env, &user) {
            panic_with_error!(&env, PoolError::InvalidAmount);
        }
        let (min0, min1) = pair(&env, &min_amounts);
        let (out0, out1) = preview_withdraw(&env, share_amount);
        if out0 < min0 || out1 < min1 {
            panic_with_error!(&env, PoolError::Slippage);
        }

        set_reserves(&env, reserve0(&env) - out0, reserve1(&env) - out1);
        set_total_shares(&env, total_shares(&env) - share_amount);
        set_user_shares(&env, &user, user_shares(&env, &user) - share_amount);

        let pool = env.current_contract_address();
        push(&env, &token0(&env), &pool, &user, out0);
        push(&env, &token1(&env), &pool, &user, out1);
        vec_u128(&env, out0, out1)
    }

    pub fn swap(
        env: Env,
        user: Address,
        in_idx: u32,
        out_idx: u32,
        in_amount: u128,
        out_min: u128,
    ) -> u128 {
        user.require_auth();
        assert_live(&env);
        bump(&env);
        let quoted = preview_swap(&env, in_idx, out_idx, in_amount);
        // Shortfall makes execution worse than the quote so strategy
        // slippage bounds can be tested without a second trader.
        let out = if shortfall(&env) { quoted / 2 } else { quoted };
        if out < out_min {
            panic_with_error!(&env, PoolError::Slippage);
        }

        let pool = env.current_contract_address();
        let (token_in, token_out) = token_pair(&env, in_idx, out_idx);
        pull(&env, &token_in, &user, &pool, in_amount);
        push(&env, &token_out, &pool, &user, out);

        if in_idx == 0 {
            set_reserves(&env, reserve0(&env) + in_amount, reserve1(&env) - out);
        } else {
            set_reserves(&env, reserve0(&env) - out, reserve1(&env) + in_amount);
        }
        out
    }

    /// Makes every pool view fail so a strategy that reads the pool looks
    /// unavailable to the vault.
    pub fn set_broken(env: Env, broken: bool) {
        admin(&env).require_auth();
        env.storage().instance().set(&DataKey::Broken, &broken);
    }

    /// Leaves views intact but makes `withdraw` fail, so a strategy can
    /// report a balance it cannot actually exit.
    pub fn set_killed_withdraw(env: Env, killed: bool) {
        admin(&env).require_auth();
        env.storage()
            .instance()
            .set(&DataKey::KillWithdraw, &killed);
    }

    /// Swap quotes stay honest, but execution pays half. Strategy min-out
    /// checks then fail, which is the slippage-exceeded path.
    pub fn set_shortfall(env: Env, shortfall: bool) {
        admin(&env).require_auth();
        env.storage()
            .instance()
            .set(&DataKey::Shortfall, &shortfall);
    }
}

fn bump(env: &Env) {
    env.storage().instance().extend_ttl(THRESHOLD, BUMP);
}

fn admin(env: &Env) -> Address {
    env.storage().instance().get(&DataKey::Admin).unwrap()
}

fn assert_live(env: &Env) {
    if env
        .storage()
        .instance()
        .get(&DataKey::Broken)
        .unwrap_or(false)
    {
        panic_with_error!(env, PoolError::Broken);
    }
}

fn killed_withdraw(env: &Env) -> bool {
    env.storage()
        .instance()
        .get(&DataKey::KillWithdraw)
        .unwrap_or(false)
}

fn shortfall(env: &Env) -> bool {
    env.storage()
        .instance()
        .get(&DataKey::Shortfall)
        .unwrap_or(false)
}

fn token0(env: &Env) -> Address {
    env.storage().instance().get(&DataKey::Token0).unwrap()
}

fn token1(env: &Env) -> Address {
    env.storage().instance().get(&DataKey::Token1).unwrap()
}

fn tokens(env: &Env) -> Vec<Address> {
    let mut out = Vec::new(env);
    out.push_back(token0(env));
    out.push_back(token1(env));
    out
}

fn token_pair(env: &Env, in_idx: u32, out_idx: u32) -> (Address, Address) {
    if in_idx == out_idx {
        panic_with_error!(env, PoolError::SameToken);
    }
    match (in_idx, out_idx) {
        (0, 1) => (token0(env), token1(env)),
        (1, 0) => (token1(env), token0(env)),
        _ => panic_with_error!(env, PoolError::BadIndex),
    }
}

fn fee(env: &Env) -> u32 {
    env.storage().instance().get(&DataKey::Fee).unwrap()
}

fn reserve0(env: &Env) -> u128 {
    env.storage().instance().get(&DataKey::Reserve0).unwrap()
}

fn reserve1(env: &Env) -> u128 {
    env.storage().instance().get(&DataKey::Reserve1).unwrap()
}

fn set_reserves(env: &Env, r0: u128, r1: u128) {
    env.storage().instance().set(&DataKey::Reserve0, &r0);
    env.storage().instance().set(&DataKey::Reserve1, &r1);
}

fn total_shares(env: &Env) -> u128 {
    env.storage().instance().get(&DataKey::TotalShares).unwrap()
}

fn set_total_shares(env: &Env, value: u128) {
    env.storage().instance().set(&DataKey::TotalShares, &value);
}

fn user_shares(env: &Env, user: &Address) -> u128 {
    env.storage()
        .persistent()
        .get(&DataKey::Shares(user.clone()))
        .unwrap_or(0)
}

fn set_user_shares(env: &Env, user: &Address, value: u128) {
    let key = DataKey::Shares(user.clone());
    if value == 0 {
        env.storage().persistent().remove(&key);
    } else {
        env.storage().persistent().set(&key, &value);
        env.storage().persistent().extend_ttl(&key, THRESHOLD, BUMP);
    }
}

fn reserves_vec(env: &Env) -> Vec<u128> {
    vec_u128(env, reserve0(env), reserve1(env))
}

fn vec_u128(env: &Env, a: u128, b: u128) -> Vec<u128> {
    let mut out = Vec::new(env);
    out.push_back(a);
    out.push_back(b);
    out
}

fn pair(env: &Env, values: &Vec<u128>) -> (u128, u128) {
    if values.len() != 2 {
        panic_with_error!(env, PoolError::InvalidAmount);
    }
    (values.get(0).unwrap(), values.get(1).unwrap())
}

fn pull(env: &Env, token: &Address, from: &Address, to: &Address, amount: u128) {
    if amount == 0 {
        return;
    }
    TokenClient::new(env, token).transfer(from, to, &(amount as i128));
}

fn push(env: &Env, token: &Address, from: &Address, to: &Address, amount: u128) {
    if amount == 0 {
        return;
    }
    TokenClient::new(env, token).transfer(from, to, &(amount as i128));
}

fn preview_deposit(env: &Env, d0: u128, d1: u128) -> (u128, u128, u128) {
    let supply = total_shares(env);
    if supply == 0 {
        let shares = isqrt(d0.saturating_mul(d1));
        return (d0, d1, shares);
    }
    let r0 = reserve0(env);
    let r1 = reserve1(env);
    if r0 == 0 || r1 == 0 {
        panic_with_error!(env, PoolError::InsufficientLiquidity);
    }
    let shares = (d0 * supply / r0).min(d1 * supply / r1);
    let used0 = ceil_div(shares * r0, supply);
    let used1 = ceil_div(shares * r1, supply);
    (used0.min(d0), used1.min(d1), shares)
}

fn preview_withdraw(env: &Env, share_amount: u128) -> (u128, u128) {
    let supply = total_shares(env);
    if supply == 0 || share_amount > supply {
        panic_with_error!(env, PoolError::InsufficientLiquidity);
    }
    (
        reserve0(env) * share_amount / supply,
        reserve1(env) * share_amount / supply,
    )
}

fn preview_swap(env: &Env, in_idx: u32, out_idx: u32, in_amount: u128) -> u128 {
    if in_amount == 0 {
        panic_with_error!(env, PoolError::InvalidAmount);
    }
    let (rin, rout) = match (in_idx, out_idx) {
        (0, 1) => (reserve0(env), reserve1(env)),
        (1, 0) => (reserve1(env), reserve0(env)),
        (a, b) if a == b => panic_with_error!(env, PoolError::SameToken),
        _ => panic_with_error!(env, PoolError::BadIndex),
    };
    if rin == 0 || rout == 0 {
        panic_with_error!(env, PoolError::InsufficientLiquidity);
    }
    let fee = fee(env) as u128;
    let in_with_fee = in_amount * (FEE_DENOM - fee) / FEE_DENOM;
    if in_with_fee == 0 {
        return 0;
    }
    rout * in_with_fee / (rin + in_with_fee)
}

fn ceil_div(a: u128, b: u128) -> u128 {
    if b == 0 {
        0
    } else {
        a.div_ceil(b)
    }
}

fn isqrt(n: u128) -> u128 {
    if n == 0 {
        return 0;
    }
    let mut x = n;
    let mut y = x.div_ceil(2);
    while y < x {
        x = y;
        y = (x + n / x) / 2;
    }
    x
}
