// Turns the packaged Windows app into a one-click installer and a Microsoft Store package. Needs Windows.
import { cpSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { build, Platform } from "electron-builder";

/** @param {{ root: string, work: string, app: string, version: string, electronVersion: string }} options */
export async function packageWindows({ root, work, app, version, electronVersion }) {
  const store = JSON.parse(readFileSync(join(root, "desktop/store.json"), "utf8"));
  const output = join(work, "windows");
  const resources = join(work, "windows-resources");
  rmSync(output, { recursive: true, force: true });
  mkdirSync(resources, { recursive: true });
  cpSync(join(root, "desktop/store"), join(resources, "appx"), { recursive: true });
  return build({
    prepackaged: app,
    projectDir: join(work, "app"),
    targets: Platform.WINDOWS.createTarget(["nsis", "appx"]),
    publish: "never",
    config: {
      appId: "ai.warroom.desktop",
      productName: "War Room",
      copyright: "MIT License",
      electronVersion,
      extraMetadata: { version, description: "War Room", author: "War Room" },
      directories: { output, buildResources: resources },
      win: { icon: join(root, "desktop/icon.ico"), executableName: "War Room" },
      // One click, for this person only, so Windows never asks for an administrator.
      nsis: {
        oneClick: true,
        perMachine: false,
        artifactName: "War-Room-Setup-${arch}.${ext}",
        differentialPackage: false,
      },
      appx: {
        ...store,
        artifactName: "War-Room-Store-${arch}.${ext}",
        languages: ["en-US"],
        backgroundColor: "#0a0a0a",
      },
    },
  });
}
