import "@fontsource-variable/inter/index.css";
import "@fontsource-variable/space-grotesk/index.css";
import "@fontsource-variable/jetbrains-mono/index.css";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

const description =
  "One room code for your team's AI coding agents. Claude Code, Codex and any MCP agent share the goal, decisions, owners, blockers, tasks and a live feed, and clashing decisions are stopped before any code changes.";

export const metadata: Metadata = {
  metadataBase: new URL("https://warroom-ai-flax.vercel.app"),
  title: { default: "War Room: one room for your team's AI agents", template: "%s · War Room" },
  description,
  icons: { icon: "/media/favicon.svg" },
  openGraph: {
    type: "website",
    title: "War Room: one room for your team's AI agents",
    description,
    images: [{ url: "/media/social-preview.png", width: 1280, height: 640 }],
  },
  twitter: { card: "summary_large_image", images: ["/media/social-preview.png"] },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
