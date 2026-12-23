// Moves finished steps between teammates' computers through one branch per room. Never touches other branches.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import * as z from "zod/v4";
import { holdsKey } from "./privacy.ts";

const run = promisify(execFile);

export type Sharing = {
  /** Brings in teammates' finished steps. Throws with a message for the person when it can't. */
  update: () => Promise<void>;
  /** Remembers what is unsaved before the step's first attempt, so its commit leaves those edits out. */
  begin: (step: string) => Promise<void>;
  /** Commits and pushes what changed since the step began. */
  save: (step: string, title: string) => Promise<Saved>;
};
type Saved = { commit?: string; files: string[]; withheld: string[] };

/** The same for everyone in the room, without putting the room's ID in a public repository. */
const roomBranch = (room: string) => "warroom/" + createHash("sha256").update(room).digest("hex").slice(0, 8);

const unsavedFiles = z.record(z.string(), z.string());
type Unsaved = z.infer<typeof unsavedFiles>;
const secretName = /(^|\/)(\.env(?!\.(example|sample|template)$)[^/]*|id_(rsa|ed25519)|[^/]+\.(pem|key|p12|pfx))$/i;

function gitIn(cwd: string) {
  return async (args: string[], { input = "", env = {} }: { input?: string; env?: Record<string, string> } = {}) => {
    const call = run("git", args, {
      cwd,
      timeout: 120000,
      maxBuffer: 32 * 1024 * 1024,
      windowsHide: true,
      // Nobody can answer a password prompt or an editor here.
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_EDITOR: "true", ...env },
    });
    // Git can exit before reading its input.
    call.child.stdin?.on("error", () => undefined).end(input);
    return (await call).stdout;
  };
}

/** The branch Start would use. Undefined when the folder has no git remote: work then stays on this computer. */
export async function sharedBranch(folder: string, room: string) {
  try {
    await gitIn(folder)(["remote", "get-url", "origin"]);
    return roomBranch(room);
  } catch {
    return undefined;
  }
}

export async function shareWork(folder: string, room: string): Promise<Sharing | undefined> {
  if (!(await sharedBranch(folder, room))) return undefined;
  const branch = roomBranch(room);
  const root = (await gitIn(folder)(["rev-parse", "--show-toplevel"])).trim();
  const git = gitIn(root);
  const works = (args: string[]) =>
    git(args).then(
      () => true,
      () => false,
    );
  const remote = "refs/remotes/origin/" + branch;

  const fetchRoom = async () => {
    try {
      // Naming the branch would fail before the first push, so ask for every match instead.
      await git(["fetch", "--quiet", "origin", "+refs/heads/warroom/*:refs/remotes/origin/warroom/*"]);
    } catch {
      throw Error("Could not reach this folder's git remote. Check that git pull works there, then press Start.");
    }
    return works(["rev-parse", "--verify", "--quiet", remote]);
  };

  const onBranch = async () => (await git(["branch", "--show-current"])).trim() === branch;
  async function stayed() {
    if (!(await onBranch()))
      throw Error("This folder moved to another branch. Press Start to go back to " + branch + ".");
  }

  async function merge() {
    // Only our own merge may be undone below, never one the person is in the middle of.
    if (await works(["rev-parse", "--verify", "--quiet", "MERGE_HEAD"]))
      throw Error("A merge is unfinished in this folder. Finish it, then press Start.");
    if (!(await works(["merge-base", "HEAD", remote])))
      throw Error("This folder and your teammates' started as different projects. Clone the same repository.");
    try {
      await git(["merge", "--no-edit", "--quiet", remote]);
    } catch {
      const clashing = (await git(["diff", "--name-only", "--diff-filter=U", "-z"])).split("\0").filter(Boolean);
      if (clashing.length) await git(["merge", "--abort"]);
      throw Error(
        clashing.length
          ? "Your work and a teammate's both changed " +
              clashing.slice(0, 3).join(", ") +
              ". Merge origin/" +
              branch +
              " in this folder, then press Start."
          : "Unsaved changes in this folder are in the way of a teammate's work. Commit them, then press Start.",
      );
    }
  }

  async function enter() {
    if (!(await works(["var", "GIT_COMMITTER_IDENT"])))
      throw Error("Git doesn't know your name yet. Set user.name and user.email in git, then press Start.");
    const shared = await fetchRoom();
    if (await onBranch()) return;
    if (!(await works(["rev-parse", "--verify", "--quiet", "HEAD"])) && !shared) {
      // In a new repository, two people would start two unrelated histories. A fixed first commit is
      // identical on every computer, so their work can be merged.
      const at = "2020-01-01T00:00:00Z";
      const who = { NAME: "War Room", EMAIL: "warroom@localhost", DATE: at };
      const identity = Object.fromEntries(
        Object.entries(who).flatMap(([key, value]) => [
          ["GIT_AUTHOR_" + key, value],
          ["GIT_COMMITTER_" + key, value],
        ]),
      );
      const tree = (await git(["mktree", "--missing"])).trim();
      const first = (
        await git(["-c", "commit.gpgsign=false", "commit-tree", tree, "-m", "Start the project"], { env: identity })
      ).trim();
      await git(["update-ref", "refs/heads/" + branch, first]);
    }
    const local = await works(["rev-parse", "--verify", "--quiet", "refs/heads/" + branch]);
    try {
      await git(
        local
          ? ["switch", "--quiet", branch]
          : shared
            ? ["switch", "--quiet", "--create", branch, "--track", "origin/" + branch]
            : ["switch", "--quiet", "--create", branch],
      );
    } catch {
      throw Error(
        "This folder has unsaved changes that stop it from switching to the room's branch. Commit them, then press Start.",
      );
    }
  }

  /** Files with unsaved changes, each with a fingerprint of its content. */
  async function unsaved(): Promise<Unsaved> {
    const list = ["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"];
    const lines = (await git([...list, "--", ".", ":(exclude,glob)**/node_modules/**"])).split("\0");
    // A trailing slash is another repository inside this one.
    const files = lines.filter((line) => line && !line.endsWith("/")).map((line) => line.slice(3));
    return Object.fromEntries(files.map((file) => [file, fingerprint(file)]));
  }
  function content(file: string) {
    try {
      return readFileSync(join(root, file));
    } catch {
      return undefined;
    }
  }
  function fingerprint(file: string) {
    const data = content(file);
    return data ? createHash("sha256").update(data).digest("hex") : "gone";
  }

  await enter();
  // Kept inside .git, so a step that was stopped halfway is still shared whole after the next Start.
  const file = resolve(root, (await git(["rev-parse", "--git-path", "warroom-steps.json"])).trim());
  function begun(): Record<string, Unsaved> {
    try {
      return z.record(z.string(), unsavedFiles).parse(JSON.parse(readFileSync(file, "utf8")));
    } catch {
      return {};
    }
  }

  return {
    async update() {
      await stayed();
      if (await fetchRoom()) await merge();
    },
    async begin(step) {
      const steps = begun();
      if (!steps[step]) writeFileSync(file, JSON.stringify({ ...steps, [step]: await unsaved() }));
    },
    async save(step, title) {
      await stayed();
      const { [step]: before = {}, ...others } = begun();
      const changed = Object.entries(await unsaved()).flatMap(([path, print]) =>
        before[path] === print ? [] : [path],
      );
      const withheld = changed.filter(
        (path) => secretName.test(path) || holdsKey(content(path)?.toString("utf8") ?? ""),
      );
      const files = changed.filter((path) => !withheld.includes(path));
      if (files.length)
        try {
          const paths = ["--pathspec-from-file=-", "--pathspec-file-nul"];
          const input = files.join("\0");
          await git(["--literal-pathspecs", "add", "--all", ...paths], { input });
          await git(["--literal-pathspecs", "commit", "--quiet", "-m", title, "--only", ...paths], { input });
        } catch {
          throw Error("Git could not save this step. Check the commit hooks in this folder, then press Start.");
        }
      const commit = files.length ? (await git(["rev-parse", "HEAD"])).trim() : undefined;
      writeFileSync(file, JSON.stringify(others));
      // A teammate can push between our merge and our push.
      for (let attempt = 1; ; attempt++) {
        if (await fetchRoom()) await merge();
        if (await works(["push", "--quiet", "--set-upstream", "origin", "HEAD:refs/heads/" + branch])) break;
        if (attempt === 4)
          throw Error("This step is saved here but could not be pushed. Check that git push works in this folder.");
      }
      return { commit, files, withheld };
    },
  };
}
