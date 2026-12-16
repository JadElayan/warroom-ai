import { HowItWorks, Installer } from "../../../components/HowItWorks";
import { JoinForm } from "../../../components/JoinForm";
import { TableScene } from "../../../components/TableScene";
import "./landing.css";

const repo = "https://github.com/JadElayan/warroom-ai";
export default function Home() {
  return (
    <div className="landing">
      <header>
        <a href="#install" aria-label="War Room home">
          <img src="/media/warroom-logo-dark.svg" alt="War Room" width="134" height="30" />
        </a>
        <nav>
          <a href="#how">How it works</a>
          <a href={repo}>GitHub ↗</a>
          <a href="/#projects">Projects ↗</a>
        </nav>
      </header>
      <main>
        <div className="journey">
          <TableScene />
          <section className="introduction" id="install" data-chapter="">
            <div className="pitch">
              <h1>
                One room for your
                <br /> team’s AI agents.
              </h1>
              <p>
                Share decisions, catch overlapping edits and see who can start next. Everyone keeps their own coding
                agent.
              </p>
              <Installer />
              <div className="start-links">
                <a href="/#create">
                  Create a room <span>↗</span>
                </a>
                <a href="/demo">
                  Explore the demo <span>→</span>
                </a>
              </div>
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
        <a href={repo + "/blob/main/docs/HOW-IT-WORKS.md"}>Documentation ↗</a>
        <a href={repo + "/issues"}>Report an issue ↗</a>
      </footer>
    </div>
  );
}
