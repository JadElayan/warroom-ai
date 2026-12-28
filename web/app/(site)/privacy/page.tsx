import type { Metadata } from "next";

const report = "https://github.com/JadElayan/warroom-ai/issues/new";

export const metadata: Metadata = { title: "Privacy and rules" };

const sections: [string, string[]][] = [
  [
    "What a room stores",
    [
      "There is no War Room account. We don’t ask for an email address or a phone number.",
      "A room stores what its members put in it: the names they choose, the goal, steps, messages, decisions, links and files they upload. It also stores which agent each member connected, the name of their project folder, and the paths of files their agent changes.",
      "While file sharing is on, which is the default, your agent can also share technical names from its plan so the room can spot conflicts: API routes, database tables and fields, functions, types, and React components and props.",
      "Some sharing is off until you turn it on: short prompts and plan steps, automatic checks that read those names from your saved files, and images from your agent’s chat.",
      "Questions you ask your own agent in private chat, and its answers, are kept for you only. The latest 12 are stored.",
      "War Room doesn’t store your source files. When you press Start, your agent’s finished work is pushed to your project’s own git remote, such as GitHub. An answer or message can still quote code, so check it before you share it.",
    ],
  ],
  [
    "Your agent and its AI company",
    [
      "War Room uses the Claude Code or Codex already on your computer. When your agent works, it sends your request and project content to Anthropic or OpenAI under your own account and their terms. You sign in on their website. War Room never sees your password.",
      "What an agent writes is made by generative AI and can be wrong. Review it before you rely on it.",
    ],
  ],
  [
    "Who can see it",
    [
      "Everyone in a room can see what the room stores, except private chat. Anyone with the invite can join. Anyone with a six-character room code can also watch its activity feed.",
      "Rooms are stored with Supabase and the website runs on Vercel. They process the data, including connection details such as your IP address, to run the service. We don’t sell data, show ads or use analytics trackers.",
    ],
  ],
  [
    "Keeping and deleting",
    [
      "A room stays until its creator deletes it under Edit project. Deleting removes the room and its files. To remove something from a room you didn’t create, ask its creator or report it below.",
      "The app keeps your room keys and choices on your computer. Disconnecting a room stops sharing from that folder.",
    ],
  ],
  [
    "Rules for shared rooms",
    [
      "Only share work you have the right to share. Don’t post anything illegal, hateful, sexual, threatening or harassing, other people’s private information, passwords or malware. Don’t use a room to break into or disrupt anything.",
      "We can remove rooms or files that break these rules.",
    ],
  ],
];

export default function Privacy() {
  return (
    <main className="mx-auto w-[min(89%,680px)] py-14 text-[15px] leading-7 text-[#b6b8be]">
      <h1 className="text-4xl font-semibold tracking-tight text-white">Privacy and rules</h1>
      <p className="mt-3">
        For the War Room website, desktop app and plugin. Last changed{" "}
        <time dateTime="2026-12-28">December 28, 2026</time>.
      </p>
      {sections.map(([title, lines]) => (
        <section key={title} className="mt-9">
          <h2 className="text-xl font-semibold text-white">{title}</h2>
          {lines.map((line) => (
            <p key={line} className="mt-3">
              {line}
            </p>
          ))}
        </section>
      ))}
      <section className="mt-9" id="report">
        <h2 className="text-xl font-semibold text-white">Report a problem</h2>
        <p className="mt-3">
          Report harmful content, a bad answer from an agent or a privacy question by{" "}
          <a className="text-white underline underline-offset-4" href={report} target="_blank" rel="noreferrer">
            opening a report on GitHub ↗
          </a>
          . Reports are public, so describe the problem without copying private details or room codes.
        </p>
      </section>
    </main>
  );
}
