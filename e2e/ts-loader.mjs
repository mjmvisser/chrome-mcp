// Lets Node run the TypeScript files in e2e/ directly (type stripping, Node 22.18 or later).
// The files import each other as "./name.js", as tsc wants. This hook maps such an import
// to "./name.ts" when no ".js" file exists. Use: node --import ./e2e/ts-loader.mjs <file.ts>
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (!/^\.\.?\/.*\.js$/.test(specifier)) throw err;
      return nextResolve(specifier.replace(/\.js$/, ".ts"), context);
    }
  },
});
