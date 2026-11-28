// Bundles the Electron main + preload (with the API server and core logic inlined, so the packaged
// app needs no node_modules) and copies the built web app next to it.
import { build } from "esbuild";
import { cpSync, existsSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const common = { bundle: true, platform: "node", target: "node22", format: "cjs", external: ["electron"], sourcemap: true, logLevel: "info" };

await build({ ...common, entryPoints: [join(here, "src/main.ts")], outfile: join(here, "dist/main.cjs") });
await build({ ...common, entryPoints: [join(here, "src/preload.ts")], outfile: join(here, "dist/preload.cjs") });

const web = join(here, "../web/dist");
if (!existsSync(web)) throw new Error("Build the web app first: npm run build (from the repo root)");
rmSync(join(here, "web"), { recursive: true, force: true });
cpSync(web, join(here, "web"), { recursive: true });
console.log("copied web app");
