import { AppMode } from "../../components/AppMode";
import { Navigation } from "../../components/Navigation";
import "@fontsource-variable/inter/index.css";
import "@fontsource-variable/space-grotesk/index.css";
import "@fontsource-variable/jetbrains-mono/index.css";
import "./globals.css";
import "./memory.css";
export const metadata = {
  title: "War Room · Projects",
  description: "Plan work, coordinate coding agents and hand off previews.",
  icons: { icon: "/mark.svg" },
};
export default function Layout({ children }: { children: React.ReactNode }) {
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
