import { initNodeRuntime } from "../runtime.ts";

initNodeRuntime();

const { runKeeper } = await import("../../../frontend/src/server/keeper.ts");
await runKeeper();
