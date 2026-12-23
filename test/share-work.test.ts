import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { git, repo, teammate, tmp } from "./helpers.ts";
import { sharedBranch, shareWork, type Sharing } from "../src/share-work.ts";

const room = "a".repeat(16);
const put = (dir: string, file: string, text: string) => {
  writeFileSync(join(dir, file), text);
};
const has = (dir: string, file: string) => existsSync(join(dir, file));
async function share(dir: string): Promise<Sharing> {
  const sharing = await shareWork(dir, room);
  assert.ok(sharing);
  return sharing;
}

/** A remote with one commit on main unless `empty`, and a clone of it for each person. */
function project({ empty = false } = {}) {
  const remote = tmp("remote");
  git(remote, "init", "--bare", "-b", "main");
  const clone = (name: string) => {
    const dir = tmp(name.toLowerCase());
    git(dir, "clone", "--quiet", remote, ".");
    return repo(dir, name);
  };
  if (!empty) {
    const seed = clone("Seed");
    put(seed, "app.js", "one\n");
    git(seed, "add", ".");
    git(seed, "commit", "-qm", "First");
    git(seed, "push", "-q", "origin", "HEAD:main");
  }
  return { remote, jad: clone("Jad"), sam: clone("Sam") };
}

test("a finished step reaches a teammate, and main and the person's own edits are left alone", async () => {
  const { remote, jad, sam } = project();
  const main = git(remote, "rev-parse", "main");
  put(jad, "app.js", "one\nmine, unsaved\n");
  const mine = await share(jad);
  await mine.begin("1");
  put(jad, "listing page.js", "listings\n");
  const saved = await mine.save("1", "Build listings");
  assert.deepEqual(saved.files, ["listing page.js"]);
  assert.match(git(jad, "status", "--porcelain"), /^M app\.js$/m);

  await (await share(sam)).update();
  assert.equal(readFileSync(join(sam, "listing page.js"), "utf8"), "listings\n");
  assert.equal(readFileSync(join(sam, "app.js"), "utf8"), "one\n");
  assert.equal(git(remote, "rev-parse", "main"), main);
  assert.equal(git(sam, "log", "-1", "--format=%s %an"), "Build listings Jad");
});

test("two people starting in an empty repository at the same time end up with both parts", async () => {
  const { jad, sam } = project({ empty: true });
  const both = [
    { dir: jad, file: "api.js" },
    { dir: sam, file: "page.js" },
  ];
  const sharing = await Promise.all(both.map(({ dir }) => share(dir)));
  await Promise.all(
    both.map(async ({ dir, file }, i) => {
      await sharing[i]?.begin(file);
      put(dir, file, file);
      await sharing[i]?.save(file, "Add " + file);
    }),
  );
  await Promise.all(sharing.map((s) => s.update()));
  for (const { dir } of both) assert.ok(has(dir, "api.js") && has(dir, "page.js"));
});

test("a step stopped halfway is shared whole after the next Start", async () => {
  const { jad, sam } = project();
  await (await share(jad)).begin("1");
  put(jad, "half.js", "half");
  const again = await share(jad);
  await again.begin("2");
  put(jad, "other.js", "other");
  assert.deepEqual((await again.save("2", "Other")).files, ["other.js"]);
  await again.begin("1");
  put(jad, "rest.js", "rest");
  assert.deepEqual((await again.save("1", "Whole")).files, ["half.js", "rest.js"]);
  await (await share(sam)).update();
  assert.ok(has(sam, "half.js"));
});

test("clashing changes stop with both versions intact, and an unfinished merge is not undone", async () => {
  const { jad, sam } = project();
  const [mine, theirs] = [await share(jad), await share(sam)];
  for (const [dir, sharing] of [
    [jad, mine],
    [sam, theirs],
  ] as const) {
    await sharing.begin("1");
    put(dir, "app.js", dir);
  }
  await mine.save("1", "Mine");
  await assert.rejects(theirs.save("1", "Theirs"), /both changed app\.js/);
  assert.equal(readFileSync(join(sam, "app.js"), "utf8"), sam);
  assert.equal(git(sam, "status", "--porcelain"), "");
  assert.throws(() => git(sam, "merge", "origin/" + git(sam, "branch", "--show-current")));
  await assert.rejects(theirs.update(), /Finish it/);
  assert.match(git(sam, "status", "--porcelain"), /^AA|^UU/);
  // Settling the clash by hand is enough to carry on.
  put(sam, "app.js", "both");
  git(sam, "commit", "-qam", "Merge");
  await (await share(sam)).save("1", "Theirs");
  await mine.update();
  assert.equal(readFileSync(join(jad, "app.js"), "utf8"), "both");
});

test("keys and installed packages never leave the computer", async () => {
  const { jad } = project();
  const mine = await share(jad);
  await mine.begin("1");
  put(jad, ".env.local", "A=1");
  put(jad, ".env.example", "A=");
  put(jad, "config.js", 'const key = "sk-proj-' + "a1b2c3d4".repeat(4) + '";');
  put(jad, "style.css", ".sk-loading-spinner-large-dark { color: red }");
  mkdirSync(join(jad, "node_modules/x"), { recursive: true });
  put(jad, "node_modules/x/index.js", "x");
  const saved = await mine.save("1", "Config");
  assert.deepEqual(saved.files.sort(), [".env.example", "style.css"]);
  assert.deepEqual(saved.withheld.sort(), [".env.local", "config.js"]);
});

test("a folder that can't share says why instead of losing work", async () => {
  const { remote, jad, sam } = project();
  assert.equal(await shareWork(teammate("Solo"), room), undefined);
  assert.equal(await sharedBranch(tmp("plain"), room), undefined);

  const mine = await share(jad);
  await mine.begin("1");
  put(jad, "a.js", "a");
  git(jad, "switch", "-q", "main");
  await assert.rejects(mine.save("1", "A"), /another branch/);

  // Sam's unsaved file is in the way of the room's branch.
  await (await share(jad)).save("1", "A");
  put(sam, "a.js", "mine");
  await assert.rejects(shareWork(sam, room), /unsaved changes/);
  assert.equal(readFileSync(join(sam, "a.js"), "utf8"), "mine");

  writeFileSync(join(remote, "hooks/pre-receive"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const again = await share(jad);
  await again.begin("2");
  put(jad, "b.js", "b");
  await assert.rejects(again.save("2", "B"), /could not be pushed/);
  assert.equal(git(jad, "log", "-1", "--format=%s"), "B");
});
