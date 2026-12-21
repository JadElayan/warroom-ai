import { build } from "esbuild";
for (const [entry, outfile] of [
  ["src/server.ts", "dist/server.js"],
  ["src/hook.ts", "dist/hook.js"],
  ["src/listen.ts", "dist/listen.js"],
  ["src/desktop.ts", "dist/desktop.js"],
]) {
  await build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    minify: true,
    banner: { js: "import{createRequire}from'module';const require=createRequire(import.meta.url);" },
  });
}
