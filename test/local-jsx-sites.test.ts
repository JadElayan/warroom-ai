import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, linkSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalJsxSites } from "../src/jsx-sites.ts";

test("local JSX candidates bind distinct aliased, nested and multiline sites to source and room context", () => {
  const root = mkdtempSync(join(tmpdir(), "jsx-sites-"));
  try {
    mkdirSync(join(root, "src"));
    const path = join(root, "src/View.tsx");
    writeFileSync(
      path,
      'import {Card as Alias} from "./Card";\nconst x = <Alias\n label="x"><Nested /><Alias /></Alias>;',
    );
    let n = 0,
      head = "a".repeat(40),
      time = 1;
    const sites = new LocalJsxSites(
      () => time,
      () => String(++n).padStart(64, "0"),
      () => head,
    );
    const context = {
      root,
      room: "room",
      member: "member",
      session: "session",
      order: "order",
      componentRevision: 3,
      roomRevision: 1,
    };
    const found = sites.discover(context, "src/View.tsx");
    assert.deepEqual(
      found.candidates.map(({ tag, site }) => ({ tag, site })),
      [
        { tag: "Alias", site: { line: 2, column: 11 } },
        { tag: "Nested", site: { line: 3, column: 12 } },
        { tag: "Alias", site: { line: 3, column: 22 } },
      ],
    );
    assert.ok(!JSON.stringify(found).includes("label="));
    const first = found.candidates[0];
    assert.ok(first);
    const newer = sites.discover({ ...context, roomRevision: 2 }, "src/View.tsx").candidates[0];
    assert.ok(newer);
    assert.throws(() => sites.consume(context, [first.id, newer.id]), /ambiguous/);
    assert.throws(() => sites.consume({ ...context, order: "other" }, [first.id]), /stale/);
    assert.throws(() => sites.consume({ ...context, session: "other" }, [first.id]), /stale/);
    assert.throws(() => sites.consume(context, [first.id, first.id]), /distinct/);
    assert.throws(() => sites.consume(context, ["f".repeat(64)]), /stale/);
    writeFileSync(path, "const x = <Other />;");
    assert.throws(() => sites.consume(context, [first.id]), /changed/);
    writeFileSync(
      path,
      'import {Card as Alias} from "./Card";\nconst x = <Alias\n label="x"><Nested /><Alias /></Alias>;',
    );
    head = "b".repeat(40);
    assert.throws(() => sites.consume(context, [first.id]), /changed/);
    head = "a".repeat(40);
    time = 300002;
    assert.throws(() => sites.consume(context, [first.id]), /stale/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
test("local inspection refuses symlinks, sensitive paths, malformed syntax and oversized files", () => {
  const root = mkdtempSync(join(tmpdir(), "jsx-sites-")),
    outside = mkdtempSync(join(tmpdir(), "jsx-outside-"));
  try {
    mkdirSync(join(root, "src"));
    mkdirSync(join(root, ".aws"));
    writeFileSync(join(root, ".aws/inside.tsx"), "const x = <Private />;");
    writeFileSync(join(outside, "Outside.tsx"), "const x = <Secret />;");
    const link = join(root, "src/Link.tsx");
    try {
      symlinkSync(join(outside, "Outside.tsx"), link);
    } catch (error) {
      // Non-admin Windows profiles can create junctions without Developer Mode.
      if (process.platform !== "win32" || !(error instanceof Error) || !("code" in error) || error.code !== "EPERM")
        throw error;
      symlinkSync(outside, link, "junction");
    }
    linkSync(join(outside, "Outside.tsx"), join(root, "src/Hardlink.tsx"));
    symlinkSync(outside, join(root, "foreign"), process.platform === "win32" ? "junction" : "dir");
    writeFileSync(join(root, "src/Bad.tsx"), "const x = <Card");
    writeFileSync(join(root, "src/Large.tsx"), "x".repeat(524289));
    writeFileSync(join(root, "src/Namespace.tsx"), "const x = <svg:path />;");
    writeFileSync(join(root, "src/Many.tsx"), "const x = <>" + "<A />".repeat(21) + "</>;");
    const sites = new LocalJsxSites(
      () => 1,
      () => "a".repeat(64),
      () => "b".repeat(40),
    );
    const context = {
      root,
      room: "r",
      member: "m",
      session: "session",
      order: "o",
      componentRevision: 0,
      roomRevision: 1,
    };
    assert.throws(() => sites.discover(context, "src/Link.tsx"), /symlink/i);
    for (const path of [
      "src/Link.tsx",
      ".aws/inside.tsx",
      "src/Hardlink.tsx",
      "foreign/Outside.tsx",
      ".env.tsx",
      "src/Bad.tsx",
      "src/Large.tsx",
      "src/Namespace.tsx",
      "src/Many.tsx",
      "../Outside.tsx",
    ])
      assert.throws(() => sites.discover(context, path));
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test("identical tags show bounded enclosing function names for explicit selection", () => {
  const root = mkdtempSync(join(tmpdir(), "jsx-sites-"));
  try {
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src/View.tsx"), "const First = () => <Card />;\nfunction Second() { return <Card />; }");
    let n = 0;
    const sites = new LocalJsxSites(
      () => 1,
      () => String(++n).padStart(64, "0"),
      () => "a".repeat(40),
    );
    const found = sites.discover(
      { root, room: "r", member: "m", session: "s", order: "o", componentRevision: 0, roomRevision: 1 },
      "src/View.tsx",
    );
    assert.deepEqual(
      found.candidates.map((candidate) => candidate.enclosing),
      ["First", "Second"],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("identical tags in one scope have stable distinct occurrence hints", () => {
  const root = mkdtempSync(join(tmpdir(), "jsx-sites-"));
  try {
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src/View.tsx"), "const Panel = () => <><Card /><Card /></>;");
    let n = 0;
    const sites = new LocalJsxSites(
      () => 1,
      () => String(++n).padStart(64, "0"),
      () => "a".repeat(40),
    );
    const found = sites.discover(
      { root, room: "r", member: "m", session: "s", order: "o", componentRevision: 0, roomRevision: 1 },
      "src/View.tsx",
    );
    assert.deepEqual(
      found.candidates.map((candidate) => [candidate.enclosing, candidate.occurrence]),
      [
        ["Panel", 1],
        ["Panel", 2],
      ],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("sensitive-looking local syntax names are not exposed as candidate hints", () => {
  const root = mkdtempSync(join(tmpdir(), "jsx-private-name-"));
  try {
    mkdirSync(join(root, "src"));
    const path = join(root, "src/View.tsx");
    writeFileSync(path, "const secretToken = () => <Card />;");
    const sites = new LocalJsxSites(
      () => 1,
      () => "a".repeat(64),
      () => "b".repeat(40),
    );
    const context = { root, room: "r", member: "m", session: "s", order: "o", componentRevision: 0, roomRevision: 1 };
    const found = sites.discover(context, "src/View.tsx");
    assert.equal(found.candidates[0]?.enclosing, undefined);
    writeFileSync(path, "const Public = () => <PasswordToken />;");
    assert.throws(() => sites.discover(context, "src/View.tsx"), /unsupported JSX name/i);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a FIFO at a source path is rejected without blocking", { skip: process.platform === "win32" }, async () => {
  const { spawnSync, execFileSync } = await import("node:child_process");
  const root = mkdtempSync(join(tmpdir(), "jsx-fifo-"));
  try {
    mkdirSync(join(root, "src"));
    execFileSync("mkfifo", [join(root, "src/Fifo.tsx")]);
    const script = `import { LocalJsxSites } from ${JSON.stringify(new URL("../src/jsx-sites.ts", import.meta.url).href)}; const x = new LocalJsxSites(() => 1, () => "a".repeat(64), () => "b".repeat(40)); try { x.discover({root: process.argv[1],room:"r",member:"m",session:"s",order:"o",componentRevision:0,roomRevision:1},"src/Fifo.tsx"); process.exit(2); } catch { process.exit(0); }`;
    const result = spawnSync(process.execPath, ["--input-type=module", "-e", script, root], {
      timeout: 5000,
      encoding: "utf8",
    });
    assert.equal(result.status, 0, `FIFO inspection must fail without blocking: ${String(result.error)}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test(
  "a FIFO swapped in immediately before open cannot block inspection",
  { skip: process.platform === "win32" },
  async () => {
    const { spawnSync } = await import("node:child_process");
    const root = mkdtempSync(join(tmpdir(), "jsx-fifo-race-"));
    try {
      mkdirSync(join(root, "src"));
      writeFileSync(join(root, "src/Fifo.tsx"), "const x = <Card />;");
      const script = `import { LocalJsxSites } from ${JSON.stringify(new URL("../src/jsx-sites.ts", import.meta.url).href)}; import { rmSync } from "node:fs"; import { execFileSync } from "node:child_process"; const target=process.argv[1]+"/src/Fifo.tsx"; const swap=()=>{rmSync(target);execFileSync("mkfifo",[target]);}; const x=new LocalJsxSites(()=>1,()=>"a".repeat(64),()=>"b".repeat(40),()=>{},swap); try{x.discover({root:process.argv[1],room:"r",member:"m",session:"s",order:"o",componentRevision:0,roomRevision:1},"src/Fifo.tsx");process.exit(2)}catch{process.exit(0)}`;
      const result = spawnSync(process.execPath, ["--input-type=module", "-e", script, root], {
        timeout: 5000,
        encoding: "utf8",
      });
      assert.equal(result.status, 0, `FIFO swap must not block: ${String(result.error)}`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test("opening a different regular file at the same path is rejected before inspecting its contents", () => {
  const root = mkdtempSync(join(tmpdir(), "jsx-replace-"));
  try {
    const path = join(root, "Card.tsx");
    writeFileSync(path, "const x = <Card />;");
    const sites = new LocalJsxSites(
      () => 1,
      () => "a".repeat(64),
      () => "b".repeat(40),
      () => assert.fail("Read a replacement file"),
      () => {
        renameSync(path, join(root, "previous.tsx"));
        writeFileSync(path, "const x = <Text />;");
      },
    );
    const context = { root, room: "r", member: "m", session: "s", order: "o", componentRevision: 0, roomRevision: 1 };
    assert.throws(() => sites.discover(context, "Card.tsx"), /path changed while opening/i);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an observed directory replacement during inspection fails before publishing candidates", () => {
  const root = mkdtempSync(join(tmpdir(), "jsx-swap-"));
  try {
    mkdirSync(join(root, "src"));
    mkdirSync(join(root, "replacement"));
    writeFileSync(join(root, "src/View.tsx"), "const A = () => <Original />;");
    writeFileSync(join(root, "replacement/View.tsx"), "const A = () => <Other />;");
    const replace = () => {
      renameSync(join(root, "src"), join(root, "previous"));
      renameSync(join(root, "replacement"), join(root, "src"));
    };
    const sites = new LocalJsxSites(
      () => 1,
      () => "a".repeat(64),
      () => "b".repeat(40),
      replace,
    );
    assert.throws(
      () =>
        sites.discover(
          { root, room: "r", member: "m", session: "s", order: "o", componentRevision: 0, roomRevision: 1 },
          "src/View.tsx",
        ),
      /path changed/i,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a symlink swapped into an ancestor during inspection is rejected", () => {
  const root = mkdtempSync(join(tmpdir(), "jsx-swap-"));
  const outside = mkdtempSync(join(tmpdir(), "jsx-outside-"));
  try {
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src/View.tsx"), "const A = () => <Original />;");
    writeFileSync(join(outside, "View.tsx"), "const A = () => <Private />;");
    const replace = () => {
      renameSync(join(root, "src"), join(root, "previous"));
      symlinkSync(outside, join(root, "src"), process.platform === "win32" ? "junction" : "dir");
    };
    const sites = new LocalJsxSites(
      () => 1,
      () => "a".repeat(64),
      () => "b".repeat(40),
      replace,
    );
    assert.throws(
      () =>
        sites.discover(
          { root, room: "r", member: "m", session: "s", order: "o", componentRevision: 0, roomRevision: 1 },
          "src/View.tsx",
        ),
      /path changed/i,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test("a same-length file edit after reading is rejected before candidates are published", () => {
  const root = mkdtempSync(join(tmpdir(), "jsx-edit-race-"));
  try {
    mkdirSync(join(root, "src"));
    const path = join(root, "src/View.tsx");
    writeFileSync(path, "const A = () => <Old />;");
    const edit = () => {
      writeFileSync(path, "const A = () => <New />;");
    };
    const sites = new LocalJsxSites(
      () => 1,
      () => "a".repeat(64),
      () => "b".repeat(40),
      edit,
    );
    assert.throws(
      () =>
        sites.discover(
          { root, room: "r", member: "m", session: "s", order: "o", componentRevision: 0, roomRevision: 1 },
          "src/View.tsx",
        ),
      /changed/i,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
