import { AppMode } from "../../components/AppMode";
import { Navigation } from "../../components/Navigation";
import "@fontsource-variable/inter/index.css";
import "@fontsource-variable/space-grotesk/index.css";
import "@fontsource-variable/jetbrains-mono/index.css";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

const description =
  "Connect your team’s coding agents, share decisions, spot overlapping edits and pass along deployment previews.";

export const metadata: Metadata = {
  metadataBase: new URL("https://warroom-ai-flax.vercel.app"),
  title: { default: "War Room · Cross-platform AI communication", template: "%s · War Room" },
  description,
  icons: { icon: "/media/favicon.svg" },
  openGraph: {
    type: "website",
    title: "War Room · Cross-platform AI communication",
    description,
    images: [{ url: "/media/social-preview.png", width: 1280, height: 640 }],
  },
  twitter: { card: "summary_large_image", images: ["/media/social-preview.png"] },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <AppMode />
        <Navigation />
        {children}
      </body>
    </html>
  );
}
