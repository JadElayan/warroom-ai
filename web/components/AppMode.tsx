import { appMode } from "../lib/navigation";

/** Runs before the first paint, so the desktop app never flashes the website's pages or links. */
export function AppMode() {
  return <script dangerouslySetInnerHTML={{ __html: appMode }} />;
}
