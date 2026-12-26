// Privacy: what may leave this machine. Every prompt gist, status line and reply gist passes through here.
import { isAbsolute, relative } from "node:path";

const SECRETS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(sk|pk|rk)[-_](live|test|proj|ant)?[-_]?[A-Za-z0-9_-]{12,}/g,
  /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\bsb_(secret|publishable)_[A-Za-z0-9_-]{10,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/]+:[^\s@/]+@/gi, // credentials in URLs
  /\b(password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|auth)\b(\s*[:=]\s*|\s+is\s+)("[^"]*"|'[^']*'|\S+)/gi,
  /\b[A-Fa-f0-9]{32,}\b/g,
  /\b[A-Za-z0-9+_-]{40,}={0,2}/g,
];

const KEYS =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(sk|rk)[-_](?=[\w-]*\d)[\w-]{20,}|\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_\w{20,}|\bxox[abposr]-[A-Za-z0-9-]{10,}|\bAKIA[0-9A-Z]{16}\b|\bsb_secret_[\w-]{10,}/;

/** True for text with a private key in a well-known format. Narrower than `scrub`, so ordinary code passes. */
export const holdsKey = (text: string) => KEYS.test(text);

/** Strip anything that looks like a secret. Applied to every line before it leaves this machine. */
export function scrub(text: string): string {
  let out = text;
  for (const re of SECRETS) {
    out = out.replace(re, (m, ...groups) => {
      if (/^(password|passwd|pwd|secret|token|api|access|auth)/i.test(m) && typeof groups[1] === "string") {
        return `${groups[0]}${groups[1]}[redacted]`;
      }
      return "[redacted]";
    });
  }
  return out;
}

/** The short, shareable gist of a prompt or reply: code blocks dropped, first sentences only, secrets removed. */
export function gist(text: string, max = 180): string {
  const cleaned = text
    .replace(/```[\s\S]*?(```|$)/g, " [code] ")
    .replace(/<[^>\n]{1,40}>[\s\S]*?<\/[^>\n]{1,40}>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const safe = scrub(cleaned);
  if (safe.length <= max) return safe;
  const cut = safe.slice(0, max);
  const stop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "));
  return (stop > max * 0.5 ? cut.slice(0, stop + 1) : cut.replace(/\s+\S*$/, "")) + (stop > max * 0.5 ? "" : "…");
}

/** A path inside the project, shown relative to it; outside paths are reduced to their file name. */
export function projectPath(root: string, file: string): string {
  const rel = isAbsolute(file) ? relative(root, file) : file;
  const clean = rel.replace(/\\/g, "/");
  return clean.split("/").includes("..") || isAbsolute(clean) || clean.includes(":") ? "" : clean.replace(/^\.\//, "");
}

export function shareablePrompt(prompt: string) {
  const text = prompt.trim();
  return text &&
    !/^[\s\d-]+$/.test(text) &&
    !text.startsWith("/") &&
    !/room_connect|share_(prompts|attachments|steps|codex_images|integration|react)|[#&](pair|join|invite)=/i.test(text)
    ? safeSummary(text)
    : "";
}

/** Keep only complete clauses before a credential, including multi-word values. */
export function safeSummary(input: string) {
  const filtered = scrub(input);
  const marker = filtered.search(
    /(?:password|passphrase|secret|passwd|\bpwd\b|token|bearer|api[ _-]?key|private[ _-]?key|credentials?|authorization|redacted|recovery[ _-]?code|\bpin\b|\b\w+\s*=\s*\S|https?:\/\/)/i,
  );
  if (marker < 0) return gist(filtered);
  const prefix = filtered.slice(0, marker);
  return gist(
    prefix.slice(0, Math.max(0, prefix.lastIndexOf(","), prefix.lastIndexOf(". "), prefix.lastIndexOf("\n"))),
  );
}
