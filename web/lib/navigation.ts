/** Pages for people who don't have War Room yet. The desktop app leaves them out. */
export const websiteOnly = ["Guide", "Demo"];
export const destinations = [
  ["Guide", "/about#install"],
  ["Demo", "/demo"],
  ["Projects", "/#projects"],
  ["Settings", "/#settings"],
] as const;

export function currentSection(path: string, hash: string) {
  if (path === "/about" || path === "/mac") return "Guide";
  if (path === "/demo") return "Demo";
  if (path === "/" && hash === "#settings") return "Settings";
  return "Projects";
}

/** In the desktop app, marks the page for the web-only and app-only styles and leaves the website's own pages. */
export const appMode = `if (window.warroomDesktop) {
  document.documentElement.dataset.app = "";
  if (location.pathname !== "/" && location.pathname !== "/privacy") {
    const code = /^\\/r\\/([a-z0-9]{6})(?:\\/|$)/i.exec(location.pathname);
    location.replace(code ? "/#join=" + code[1] : "/");
  }
}`;
