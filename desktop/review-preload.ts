// Fills in review.html. The page has no scripts of its own.
import { ipcRenderer } from "electron";
import type { Edit } from "./connection.ts";

window.addEventListener("DOMContentLoaded", () => {
  const set = (id: string, text: string) => {
    const element = document.getElementById(id);
    if (element) element.textContent = text;
  };
  void (ipcRenderer.invoke("review:edit") as Promise<Edit>).then((edit) => {
    set("path", edit.path);
    set("before", edit.before);
    set("after", edit.after);
  });
  for (const [id, yes] of [
    ["apply", true],
    ["decline", false],
  ] as const)
    document.getElementById(id)?.addEventListener("click", () => {
      ipcRenderer.send("review:answer", yes);
    });
});
