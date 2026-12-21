import {
  closeSync,
  existsSync,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import * as z from "zod/v4";
import { imageLimit, imageType } from "../rooms/images.ts";
import { uploadImages } from "./attachments.ts";
import { localDir, change, type Connection } from "./connection.ts";
import { shareablePrompt } from "./privacy.ts";

const hook = z.object({
  session_id: z.uuid(),
  turn_id: z.uuid(),
  transcript_path: z.string().min(1).max(4096),
  cwd: z.string().min(1),
});
const cursor = z.object({
  turn: z.uuid(),
  joined: z.string(),
  offset: z.number().int().nonnegative(),
  inode: z.string(),
  prompts: z.boolean(),
});
const message = z.object({
  type: z.literal("response_item"),
  payload: z.object({
    type: z.literal("message"),
    role: z.literal("user"),
    content: z.array(z.object({ type: z.string(), image_url: z.string().optional() })),
    internal_chat_message_metadata_passthrough: z.object({
      turn_id: z.string(),
      content_item_kinds: z.array(z.string()),
      content_item_metadata: z.array(z.object({ provenance: z.object({ type: z.string() }) }).nullable()),
    }),
  }),
});
const submitted = z.object({
  type: z.literal("event_msg"),
  payload: z.object({
    type: z.literal("item_completed"),
    thread_id: z.string(),
    turn_id: z.string(),
    item: z.object({
      type: z.literal("UserMessage"),
      content: z.array(z.object({ type: z.string(), text: z.string().optional() })),
    }),
  }),
});

function decode(data: string) {
  const prefix = /^data:(image\/(?:jpeg|webp|png|gif));base64,/.exec(data);
  if (!prefix) return;
  const raw = data.slice(prefix[0].length);
  if (!raw || raw.length > 4 * Math.ceil(imageLimit / 3)) return;
  const bytes = Buffer.from(raw, "base64");
  if (bytes.toString("base64") !== raw || imageType(bytes) !== prefix[1]) return;
  return bytes;
}

// Require both a user-authored image and the corresponding submitted user item.
// Never dereference URLs, local_image paths, text, or image tags in the transcript.
function submittedImages(fd: number, offset: number, end: number, turn: string, session: string, describe: boolean) {
  let images: string[] = [];
  const chunk = Buffer.alloc(65536);
  let line = "";
  for (let pos = offset; pos < end;) {
    const n = readSync(fd, chunk, 0, Math.min(end - pos, chunk.length), pos);
    if (!n) break;
    pos += n;
    const lines = (line + chunk.toString("latin1", 0, n)).split("\n");
    line = lines.pop() ?? "";
    for (const part of lines) {
      if (!part.includes(turn) || (!part.includes('"input_image"') && !part.includes('"UserMessage"'))) continue;
      const data: unknown = JSON.parse(Buffer.from(part, "latin1").toString("utf8"));
      const item = submitted.safeParse(data);
      if (item.success) {
        const p = item.data.payload;
        if (p.thread_id !== session || p.turn_id !== turn) continue;
        const attached = p.item.content.filter((i) => i.type === "local_image" || i.type === "image");
        if (attached.length !== images.length) return { images: [], summary: "", skipped: attached.length > 0 };
        if (!describe || !images.length) return { images, summary: "", skipped: false };
        const text = p.item.content
          .filter((i) => i.type === "text")
          .map((i) => i.text ?? "")
          .join(" ");
        return { images, summary: shareablePrompt(text), skipped: false };
      }
      const entry = message.safeParse(data);
      if (!entry.success) continue;
      const { content, internal_chat_message_metadata_passthrough: meta } = entry.data.payload;
      if (meta.turn_id !== turn) continue;
      images = content.flatMap((i, index) =>
        i.type === "input_image" &&
        i.image_url &&
        meta.content_item_kinds[index] === "user.image" &&
        meta.content_item_metadata[index]?.provenance.type === "user"
          ? [i.image_url]
          : [],
      );
    }
  }
}

// At submit only record the end offset. Codex appends the submitted message after this hook returns.
export async function codexImages(
  root: string,
  c: Connection,
  input: unknown,
  event: "UserPromptSubmit" | "PostToolUse" | "Stop",
  send = change,
  home = process.env.CODEX_HOME || join(homedir(), ".codex"),
) {
  if (!c.share.attachments || !c.share.codexImages) return "";
  const parsed = hook.safeParse(input);
  if (!parsed.success) return "";
  const { session_id: session, turn_id: turn, transcript_path: path, cwd } = parsed.data;
  const mark = join(localDir(root), "codex-image-" + session + ".json");
  if (event !== "UserPromptSubmit" && !existsSync(mark)) return "";
  try {
    if (
      !isAbsolute(path) ||
      !isAbsolute(home) ||
      !isAbsolute(cwd) ||
      [path, home, cwd].some((p) => /^[/\\]{2}/.test(p))
    )
      return "";
    const dir = relative(realpathSync(root), realpathSync(cwd));
    if (dir === ".." || dir.startsWith(".." + sep) || isAbsolute(dir)) return "";
    const base = join(realpathSync(home), "sessions");
    const file = realpathSync(path);
    const name = relative(base, file).split(sep).join("/");
    if (
      relative(resolve(path), file) ||
      !lstatSync(path).isFile() ||
      !/^\d{4}\/\d\d\/\d\d\/rollout-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-[a-f0-9-]+\.jsonl$/.test(name) ||
      !name.endsWith("-" + session + ".jsonl")
    )
      return "";
    const fd = openSync(file, "r");
    try {
      const st = fstatSync(fd, { bigint: true });
      const size = Number(st.size),
        inode = String(st.ino);
      if (!st.isFile() || !Number.isSafeInteger(size)) return "";
      if (event === "UserPromptSubmit") {
        writeFileSync(mark, JSON.stringify({ turn, joined: c.joined, offset: size, inode, prompts: c.share.prompts }), {
          mode: 0o600,
        });
        return "";
      }
      const start = cursor.parse(JSON.parse(readFileSync(mark, "utf8")));
      if (start.turn !== turn || start.joined !== c.joined || start.inode !== inode || start.offset > size) return "";
      const found = submittedImages(
        fd,
        start.offset,
        Math.min(size, start.offset + 16 * 1024 * 1024),
        turn,
        session,
        start.prompts && c.share.prompts,
      );
      if (!found && event !== "Stop") return "";
      unlinkSync(mark);
      if (!found) return "";
      if (found.skipped) return "Codex could not confirm the attached image. Upload it in Resources.";
      return await uploadImages(
        c,
        found.images.map((data) => () => decode(data)),
        found.summary,
        send,
      );
    } finally {
      closeSync(fd);
    }
  } catch {
    return "Codex image sharing unavailable. Use Resources for any missing images.";
  }
}
