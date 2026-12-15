// Lint config for all TypeScript in the repo: the plugin (src/), its tests, and the web app (web/).
import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "dist/",
      "node_modules/",
      "docs/",
      "assets/",
      "scripts/",
      "eslint.config.js",
      "web/.next/",
      "web/next-env.d.ts",
      "web/*.mjs",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: { "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }] },
  },
  { files: ["web/**/*.tsx", "web/**/*.ts"], ...reactHooks.configs.flat.recommended },
  {
    // node:test's test() returns a promise that the runner awaits itself.
    files: ["test/**/*.ts"],
    rules: {
      "@typescript-eslint/no-floating-promises": "off",
      "@typescript-eslint/no-non-null-assertion": "off",
    },
  },
);
