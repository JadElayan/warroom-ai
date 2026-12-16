"use client";
import { useState } from "react";
import { InstallBox } from "./CopyLine";
import { joinCommands } from "../lib/joinCommands";
import { chapters } from "../lib/tour";

const options = [
  {
    name: "Claude Code",
    lines: joinCommands("claude", "", "").install,
    help: (
      <>
        Run each line in Claude Code. Then type <code>/warroom:create</code> and share the invite.
      </>
    ),
  },
  {
    name: "Codex",
    lines: joinCommands("codex", "", "").install,
    help: (
      <>
        Run in your terminal, restart Codex and type <code>$war-room create</code> with your goal.
      </>
    ),
  },
  {
    name: "Other MCP",
    lines: ["npx -y github:JadElayan/warroom-ai serve"],
    help: (
      <>
        Use this as the stdio command for a server named <code>warroom</code>. Ask your agent to call{" "}
        <code>room_connect</code> with your goal.
      </>
    ),
  },
];
export function Installer() {
  const [selected, pick] = useState(0);
  const choice = options[selected] ?? options[0];
  if (!choice) return null;
  return (
    <div className="installer">
      <div role="group" aria-label="Choose your agent">
        {options.map(({ name }, i) => (
          <button
            key={name}
            aria-pressed={i === selected}
            onClick={() => {
              pick(i);
            }}
          >
            {name}
          </button>
        ))}
      </div>
      <InstallBox lines={choice.lines.map((text, i) => ({ text, prefix: String(i + 1).padStart(2, "0") }))} />
      <p>{choice.help}</p>
    </div>
  );
}
export function HowItWorks() {
  return (
    <div id="how">
      {chapters.map(([title, heading, body, example], i) => (
        <section data-chapter="" className="chapter" key={title} id={title.toLowerCase().replace(" ", "-")}>
          <div>
            <small>
              0{i + 1} / 05 — {title}
            </small>
            <h2>{heading}</h2>
            <p>{body}</p>
            <div className="example">{example}</div>
            {i === 4 && <a href="/demo">Explore the sample room →</a>}
          </div>
        </section>
      ))}
    </div>
  );
}
