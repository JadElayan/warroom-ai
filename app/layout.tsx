import "./globals.css";
export const metadata = {
  title: "War Room · Projects",
  description: "Plan work, coordinate coding agents and hand off previews.",
  icons: { icon: "/mark.svg" },
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
