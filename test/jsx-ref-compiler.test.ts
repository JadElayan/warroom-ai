import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as z from "zod/v4";

test("the frozen ref-removal fixture has a new TypeScript error after the proposed removal", () => {
  const data = z
    .object({
      cases: z.array(z.object({ id: z.string(), files: z.array(z.object({ path: z.string(), content: z.string() })) })),
    })
    .parse(JSON.parse(readFileSync(new URL("../evals/jsx-final-heldout.json", import.meta.url), "utf8")) as unknown);
  const fixture = data.cases.find((item) => item.id === "h14");
  assert.ok(fixture);
  const root = mkdtempSync(join(tmpdir(), "jsx-ref-compiler-"));
  const compiler = fileURLToPath(new URL("../node_modules/typescript/bin/tsc", import.meta.url));
  try {
    for (const file of fixture.files) {
      const path = join(root, file.path);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, file.content);
    }
    const config = fixture.files.find((file) => file.path.endsWith("tsconfig.json"));
    const component = fixture.files.find((file) => file.path.endsWith("FocusPanel.tsx"));
    assert.ok(config && component);
    const compile = () =>
      spawnSync(process.execPath, [compiler, "--pretty", "false", "-p", join(root, config.path)], { encoding: "utf8" });
    assert.equal(compile().status, 0);
    const after = component.content.replace("ref?: { current: string | null }", "");
    assert.notEqual(after, component.content);
    writeFileSync(join(root, component.path), after);
    const result = compile();
    assert.notEqual(result.status, 0);
    assert.match(result.stdout, /TS2322/);
    assert.match(result.stdout, /Property 'ref' does not exist/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
