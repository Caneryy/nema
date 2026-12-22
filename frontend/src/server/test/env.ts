/** Dummy credentials so server modules can load without touching a real network. */
process.env.SUPABASE_URL ??= "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "test-service-role-key";
process.env.FAUCET_ISSUER_SECRET ??= "SBFUHGUDQ27MBFJTXSO3DU26PBF3B6IGEX2GX257Z66YQ2YWIFPWZQ7O";
process.env.KEEPER_SECRET ??= "SBM4MML55XFOEBIRYQFQURFIBEPU2AEOZ6ILZQLGJAUTLCBKBB5DKQMK";
process.env.CRON_SECRET ??= "test-cron-secret-value";
process.env.KEEPER_ENABLED ??= "true";
process.env.FAUCET_AMOUNT ??= "1000";

const blocked = (input: unknown) => {
  throw new Error(`offline tests must not fetch: ${String(input)}`);
};

globalThis.fetch = blocked as typeof fetch;
