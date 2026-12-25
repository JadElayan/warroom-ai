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
