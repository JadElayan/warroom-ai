// Builds the desktop app folder, then either opens it (--run) or packages it:
//   npm run desktop:package -- win32 x64
//   npm run desktop:package -- darwin universal   (on a Mac)
import { execFileSync, spawn } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { packager } from "@electron/packager";
import { build } from "esbuild";
import electron from "electron";
import { packageWindows } from "./package-windows.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const work = join(root, ".warroom-dev");
const dir = join(work, "app");
const electronVersion = JSON.parse(readFileSync(join(root, "node_modules/electron/package.json"), "utf8")).version;
const { version, license } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
const shared = { bundle: true, platform: "node", external: ["electron"], minify: true };
await build({
  ...shared,
  entryPoints: [join(root, "desktop/main.ts")],
  outfile: join(dir, "main.js"),
  format: "esm",
  target: "node24",
  banner: { js: "import{createRequire}from'module';const require=createRequire(import.meta.url);" },
});
// Sandboxed preload scripts have to be CommonJS.
for (const name of ["preload", "review-preload"])
  await build({
    ...shared,
    entryPoints: [join(root, "desktop", name + ".ts")],
    outfile: join(dir, name + ".cjs"),
    format: "cjs",
  });
for (const [from, to = from] of [
  ["desktop/review.html", "review.html"],
  ["desktop/offline.html", "offline.html"],
  ["assets/brand/avatar-512.png", "icon.png"],
  ["dist/desktop.js"],
  // The Codex installer copies these to the person's computer.
  ["dist/server.js"],
  ["dist/hook.js"],
  ["scripts/warroom-ai.js"],
  ["prompts/conflict-check.md"],
  ["skills/war-room/SKILL.md"],
  ["LICENSE"],
])
  cpSync(join(root, from), join(dir, to), { recursive: true });
writeFileSync(
  join(dir, "package.json"),
  JSON.stringify({
    name: "warroom-desktop",
    productName: "War Room",
    version,
    license,
    type: "module",
    main: "main.js",
  }),
);

/** The usual Mac download: a window with the app next to a shortcut to Applications. */
function diskImage(folder) {
  const app = join(folder, "War Room.app");
  // Without a complete signature macOS calls a downloaded app damaged and offers no way to open it.
  execFileSync("codesign", ["--force", "--deep", "--sign", "-", app], { stdio: "inherit" });
  execFileSync("codesign", ["--verify", "--deep", "--strict", app], { stdio: "inherit" });
  const contents = join(work, "disk-image");
  rmSync(contents, { recursive: true, force: true });
  mkdirSync(contents);
  execFileSync("ditto", [app, join(contents, "War Room.app")]);
  symlinkSync("/Applications", join(contents, "Applications"));
  const image = join(work, "War-Room-Mac.dmg");
  execFileSync("hdiutil", ["create", "-volname", "War Room", "-srcfolder", contents, "-format", "ULFO", "-ov", image], {
    stdio: "inherit",
  });
  return image;
}

const [first, arch = process.arch] = process.argv.slice(2);
if (first === "--build") console.log(dir);
else if (first === "--run") {
  spawn(electron, [dir, ...process.argv.slice(3)], { stdio: "inherit" }).on("exit", (code) => {
    process.exitCode = code ?? 1;
  });
} else {
  const platform = first ?? process.platform;
  const [app] = await packager({
    dir,
    out: join(work, "packages"),
    overwrite: true,
    platform,
    arch,
    asar: false,
    prune: false,
    executableName: "War Room",
    appBundleId: "ai.warroom.desktop",
    icon: join(root, "desktop/icon"),
    electronVersion,
  });
  if (platform === "darwin") {
    console.log(diskImage(app));
    process.exit();
  }
  if (platform === "win32" && process.platform === "win32")
    await packageWindows({ root, work, app, version, electronVersion });
  const names = { win32: "Windows", darwin: "Mac", linux: "Linux" };
  const zip = join(work, `War-Room-${names[platform]}-${arch}.zip`);
  rmSync(zip, { force: true });
  const from = { cwd: dirname(app), stdio: "inherit" };
  if (process.platform === "win32") execFileSync("tar", ["-a", "-cf", zip, basename(app)], from);
  else execFileSync("zip", ["-qry", zip, basename(app)], from);
  console.log(zip);
}
