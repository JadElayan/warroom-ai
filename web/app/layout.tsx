import type { Metadata } from "next";
import { Inter, JetBrains_Mono, Space_Grotesk } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono-face" });
const grotesk = Space_Grotesk({ subsets: ["latin"], weight: ["500", "700"], variable: "--font-grotesk" });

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
    <html lang="en" className={`${inter.variable} ${mono.variable} ${grotesk.variable}`}>
      <body>{children}</body>
    </html>
  );
}
