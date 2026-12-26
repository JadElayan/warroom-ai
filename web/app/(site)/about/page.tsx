import { HowItWorks, Installer } from "../../../components/HowItWorks";
import { DesktopLink } from "../../../components/DesktopLink";
import { JoinForm } from "../../../components/JoinForm";
import { TableScene } from "../../../components/TableScene";
import "./landing.css";

const repo = "https://github.com/JadElayan/warroom-ai";
export default function Home() {
  return (
    <div className="landing">
      <main>
        <div className="journey">
          <TableScene />
          <section className="introduction" id="install" data-chapter="">
            <div className="pitch">
              <a className="source-line" href={repo}>
                Free &amp; open source <span>↗</span>
              </a>
              <h1>
                Cross-platform
                <br /> AI communication
              </h1>
              <p>
                Keep Claude Code and Codex in sync. Catch overlapping edits and hand off work with your existing
                accounts.
              </p>
              <div className="start-links">
                <a href="/#create">
                  Create a room <span>↗</span>
                </a>
                <a href="/demo">
                  Explore the demo <span>→</span>
                </a>
                <DesktopLink />
              </div>
              <Installer />
            </div>
          </section>
          <HowItWorks />
        </div>
        <section className="landing-end" id="watch">
          <div>
            <h2>Already have a room?</h2>
            <p>
              Open a private invite in <a href="/#projects">Projects</a> or watch a public room with its six-character
              code.
            </p>
          </div>
          <JoinForm />
        </section>
      </main>
      <footer>
        <a href="#install">↑ Install War Room</a>
        <a href="#how">How it works</a>
        <a href={repo + "/blob/main/docs/HOW-IT-WORKS.md"}>Documentation ↗</a>
        <a href="/privacy">Privacy and rules</a>
        <a href={repo + "/issues"}>Report an issue ↗</a>
      </footer>
    </div>
  );
}
