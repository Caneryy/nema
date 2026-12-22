//! Subset of an Aquarius AMM pool (`AquaToken/soroban-amm`) used by the Nema
//! Aquarius strategy. Signatures match the standard pool surface exposed by
//! both constant-product pools and the concentrated USDT0/USDC pool
//! (`deposit` / `withdraw` / `swap` / reserve views). Amounts are `u128` on
//! Aquarius; the strategy converts to the vault's `i128`.

use soroban_sdk::{contractclient, Address, Env, Vec};

#[contractclient(name = "AquariusPoolClient")]
pub trait AquariusPool {
    /// Token addresses in pool index order.
    fn get_tokens(env: Env) -> Vec<Address>;

    /// Current reserves, same order as [`Self::get_tokens`].
    fn get_reserves(env: Env) -> Vec<u128>;

    fn get_total_shares(env: Env) -> u128;

    fn get_user_shares(env: Env, user: Address) -> u128;

    /// Swap fee in hundredths of a bip (Aquarius `fee_fraction`; 10 = 0.10%).
    fn get_fee_fraction(env: Env) -> u32;

    /// Shares that `desired_amounts` would mint at current reserves.
    fn estimate_deposit(env: Env, desired_amounts: Vec<u128>) -> u128;

    /// Tokens returned by burning `share_amount` at current reserves.
    fn estimate_withdraw(env: Env, share_amount: u128) -> Vec<u128>;

    /// Output of swapping `in_amount` from `in_idx` to `out_idx`.
    fn estimate_swap(env: Env, in_idx: u32, out_idx: u32, in_amount: u128) -> u128;

    /// Adds liquidity. Returns `(deposited_amounts, shares_minted)`.
    fn deposit(
        env: Env,
        user: Address,
        desired_amounts: Vec<u128>,
        min_shares: u128,
    ) -> (Vec<u128>, u128);

    /// Burns `share_amount` and returns the tokens paid to `user`.
    fn withdraw(env: Env, user: Address, share_amount: u128, min_amounts: Vec<u128>) -> Vec<u128>;

    /// Swaps `in_amount` of token `in_idx` for token `out_idx`.
    fn swap(
        env: Env,
        user: Address,
        in_idx: u32,
        out_idx: u32,
        in_amount: u128,
        out_min: u128,
    ) -> u128;
}
