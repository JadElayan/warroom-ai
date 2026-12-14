// Bundles the MCP server and the Claude Code hook into dist/, which is committed: the plugin runs from it.
import { build } from "esbuild";

for (const [entry, outfile] of [
  ["src/server.ts", "dist/server.js"],
  ["src/hook.ts", "dist/hook.js"],
]) {
  await build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    banner: { js: "import{createRequire}from'module';const require=createRequire(import.meta.url);" },
  });
}
