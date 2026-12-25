import type { Metadata } from "next";

const download = "https://github.com/JadElayan/warroom-ai/releases/download/v2.22.0/War-Room-Mac.dmg";

export const metadata: Metadata = {
  title: "Download for Mac",
  description: "Install War Room on a Mac and open it for the first time.",
};

const steps = [
  ["Install it", "Open War-Room-Mac.dmg and drag War Room onto Applications."],
  [
    "Open it once",
    "Open War Room from Applications. Your Mac says Apple could not check it. Choose Done, not Move to Trash.",
  ],
  [
    "Allow it",
    "Open System Settings → Privacy & Security, scroll down to War Room and choose Open Anyway. Enter your Mac password if asked.",
  ],
] as const;

export default function Mac() {
  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-8 px-6 py-16">
      {/* Starts the download, so the steps are on screen when it finishes. */}
      <meta httpEquiv="refresh" content={"1;url=" + download} />
      <header className="flex flex-col gap-3">
        <h1 className="font-head text-4xl font-semibold">War Room for Mac is downloading</h1>
        <p className="text-muted">
          Nothing happening?{" "}
          <a className="text-fg underline underline-offset-4" href={download}>
            Download it again
          </a>
          . It works on Apple silicon and Intel Macs.
        </p>
      </header>
      <ol className="flex flex-col gap-3">
        {steps.map(([title, detail], i) => (
          <li key={title} className="flex gap-4 rounded-panel border border-line bg-panel p-5">
            <span className="font-mono text-alert">{i + 1}</span>
            <div className="flex flex-col gap-1">
              <h2 className="font-semibold">{title}</h2>
              <p className="text-muted">{detail}</p>
            </div>
          </li>
        ))}
      </ol>
      <p className="text-sm text-muted">
        You do this once per download. Your Mac asks because War Room is free and not registered with Apple’s paid
        developer program. The{" "}
        <a className="text-fg underline underline-offset-4" href="https://github.com/JadElayan/warroom-ai">
          code is public
        </a>
        , and{" "}
        <a
          className="text-fg underline underline-offset-4"
          href="https://support.apple.com/guide/mac-help/open-a-mac-app-from-an-unknown-developer-mh40616/mac"
        >
          Apple explains these steps
        </a>
        .
      </p>
    </main>
  );
}
