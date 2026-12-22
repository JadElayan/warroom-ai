import { readFileSync, realpathSync, lstatSync, writeFileSync } from "node:fs";
import { isAbsolute, resolve, relative } from "node:path";
import * as z from "zod/v4";
import { scrub } from "./privacy.ts";
import { importsFor } from "./discovery.ts";

type Review = {
  choose: (request: string) => Promise<string>;
  propose: (input: string) => Promise<string>;
  approve: (path: string, before: string, after: string) => Promise<boolean>;
  check: (file: string, imports: string[]) => Promise<boolean>;
  verify: () => void;
  changed: (file: string) => Promise<void>;
};
const replacement = z.strictObject({ find: z.string().min(1).max(12000), replace: z.string().max(12000) });
function readSource(root: string, input: string) {
  const file = resolve(root, input);
  const path = relative(realpathSync(root), file).replaceAll("\\", "/");
  if (
    !path ||
    isAbsolute(path) ||
    path.includes(":") ||
    path.split("/").some((x) => x.startsWith(".") || x === "node_modules" || x === "vendor") ||
    !/\.(?:[cm]?[jt]sx?|html|css|scss|md|py|vue|svelte|go|rs|java)$/i.test(path) ||
    realpathSync(file) !== file
  )
    throw Error("Choose an existing source file inside this project.");
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 32768) throw Error("Choose one small, unlinked source file.");
  const data = readFileSync(file);
  const text = data.toString("utf8");
  if (!Buffer.from(text).equals(data) || text.includes("\0") || scrub(text) !== text)
    throw Error("Unsupported or sensitive source.");
  return { text, path, file };
}
export async function reviewEdit(root: string, request: string, review: Review) {
  const choice = await review.choose(request);
  if (!choice) return "Edit declined on the desktop.";
  review.verify();
  const { text, path, file } = readSource(root, choice);
  const input = JSON.stringify({ request, file: path, source: text.replaceAll("\r\n", "\n") });
  const answer = await review.propose(input);
  const parsed = replacement.parse(
    JSON.parse(answer.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/gi, "")),
  );
  const lineEnd = text.includes("\r\n") ? "\r\n" : "\n";
  const normalize = (value: string) => value.replace(/\r?\n/g, lineEnd);
  const find = normalize(parsed.find),
    replace = normalize(parsed.replace);
  if (
    text.indexOf(find) < 0 ||
    text.indexOf(find) !== text.lastIndexOf(find) ||
    find === replace ||
    scrub(replace) !== replace ||
    replace.includes("\0")
  )
    return "No unique safe change found. Nothing was written.";
  const next = text.replace(find, () => replace);
  if (!(await review.approve(path, text, next))) return "Edit declined on the desktop.";
  review.verify();
  if (!(await review.check(path, importsFor(root, [path]))))
    return "Your room has a hold or the connection changed. Nothing was written.";
  review.verify();
  if (readSource(root, file).text !== text) return "The file changed during review. Request a fresh edit.";
  writeFileSync(file, next, "utf8");
  await review.changed(path).catch(() => undefined);
  return "Applied the approved change to " + path + ". Review and test locally before committing.";
}
