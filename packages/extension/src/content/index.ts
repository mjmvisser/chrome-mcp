import { startContent } from "./guard.js";

/** Set by `scripts/build.mjs`. Each build gets a new id. */
declare const __LCM_BUILD_ID__: string;

startContent(__LCM_BUILD_ID__);
