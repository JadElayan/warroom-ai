import { build } from "esbuild";
for (const [entry, outfile] of [
  ["src/server.ts", "dist/server.js"],
  ["src/hook.ts", "dist/hook.js"],
  ["rooms/agent.js", "dist/room-agent.js"],
  ["src/room-repository.ts", "dist/room-repository.js"],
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

import { mkdir, copyFile } from "node:fs/promises";
await mkdir("dist/room-web", { recursive: true });
for (const name of ["index.html", "app.js", "mark.svg", "style.css"]) {
  await copyFile("rooms/" + name, "dist/room-web/" + name);
}
