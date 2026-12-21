"use client";
import { useState } from "react";
import { DesktopLink } from "./DesktopLink";
import { InstallBox } from "./CopyLine";
import { joinCommands } from "../lib/joinCommands";
import { chapters } from "../lib/tour";

const options = [
  {
    name: "Claude Code",
    lines: joinCommands("claude", "", "").install,
    help: (
      <>
        Run both commands in Claude Code, one at a time. Restart it and choose <strong>Connect agent</strong> in your
        room.
      </>
    ),
  },
  {
    name: "Codex",
    lines: joinCommands("codex", "", "").install,
    help: (
      <>
        Run this in your terminal. Restart Codex, review <code>/hooks</code> and choose <strong>Connect agent</strong>{" "}
        in your room.
      </>
    ),
  },
  {
    name: "Other MCP",
    lines: ["npx -y github:JadElayan/warroom-ai serve"],
    help: (
      <>
        Add a stdio server named <code>warroom</code> using this command. Ask your agent to call{" "}
        <code>room_connect</code> with your private pairing link from Connect agent.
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
      <div className="install-head">
        <h2>Install War Room</h2>
        <DesktopLink />
      </div>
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
            {i === 0 && <a href="#install">↑ Install War Room</a>}
            {i === 4 && <a href="/demo">Explore the sample room →</a>}
          </div>
        </section>
      ))}
    </div>
  );
}
