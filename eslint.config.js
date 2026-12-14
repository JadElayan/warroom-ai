// Lint config for all TypeScript in the repo. Plain-JS folders that are being replaced by the
// Next.js app (see AGENTS.md) are ignored until they are removed.
import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "dist/",
      "node_modules/",
      "rooms/",
      "dashboard/",
      "relay/",
      "api/",
      "hosting/",
      "docs/",
      "assets/",
      "bin/",
      "eslint.config.js",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    // Legacy files that the unified-room PR rewrites or deletes. Do not add to this list.
    ignores: [
      "src/room.ts",
      "src/rooms.ts",
      "src/roomtools.ts",
      "src/room-repository.ts",
      "src/server.ts",
      "test/rooms.test.ts",
      "test/hosted.test.ts",
      "test/dashboard.test.ts",
      "test/room.test.ts",
      "test/server.test.ts",
      "test/merge.test.ts",
    ],
  },
  {
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: { "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }] },
  },
  {
    // node:test's test() returns a promise that the runner awaits itself.
    files: ["test/**/*.ts"],
    rules: {
      "@typescript-eslint/no-floating-promises": "off",
      "@typescript-eslint/no-non-null-assertion": "off",
    },
  },
);
