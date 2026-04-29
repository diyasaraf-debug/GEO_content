import { metafieldRegistry } from "./config/metafields.ts";
import { loadState } from "./services/runtime/state.ts";
import { buildRuntimeSnapshot } from "./services/runtime/runtime.ts";
import { dashboardModules } from "./platform/modules.ts";

export const phaseOneFunctionalCore = await buildRuntimeSnapshot(loadState());
export { dashboardModules, metafieldRegistry };
