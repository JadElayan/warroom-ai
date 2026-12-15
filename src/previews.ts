// Finds the preview deployment for a GitHub pull request, so a task can be handed off with a link anyone
// can open. Reads GitHub's public API: the PR's head commit, then that commit's preview deployment
// (Vercel, Netlify and others record one) and its latest status. No token, so public repositories only.
import * as z from "zod/v4";

export type Preview = { state: string; sha?: string; url?: string };
type Get = (url: string, init: RequestInit) => Promise<Response>;

const PR = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/([1-9]\d*)\/?$/;
export const isPullRequest = (url: string) => PR.test(url.trim());

export async function resolvePreview(pr: string, get: Get = fetch): Promise<Preview> {
  const match = PR.exec(pr.trim());
  if (!match) throw new Error("Not a GitHub pull request link.");
  const [, owner, repo, number] = match;
  const json = async (path: string): Promise<unknown> => {
    const res = await get(`https://api.github.com/repos/${owner ?? ""}/${repo ?? ""}${path}`, {
      headers: { accept: "application/vnd.github+json", "user-agent": "warroom-ai" },
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`GitHub answered ${String(res.status)}.`);
    return res.json();
  };
  const { head } = z
    .object({ head: z.object({ sha: z.string().regex(/^[a-f0-9]{40}$/) }) })
    .parse(await json(`/pulls/${number ?? ""}`));
  const deployments = z
    .array(z.object({ id: z.number(), sha: z.string(), environment: z.string() }))
    .parse(await json(`/deployments?sha=${head.sha}&per_page=20`));
  const deployment = deployments.find((d) => d.sha === head.sha && /preview/i.test(d.environment));
  if (!deployment) return { state: "no preview deployment yet", sha: head.sha };
  const [status] = z
    .array(z.object({ state: z.string(), environment_url: z.string().nullish() }))
    .parse(await json(`/deployments/${String(deployment.id)}/statuses?per_page=1`));
  if (status?.state === "success" && status.environment_url?.startsWith("https://"))
    return { state: "ready", sha: head.sha, url: new URL(status.environment_url).href };
  return { state: `preview ${status?.state ?? "pending"}`, sha: head.sha };
}
