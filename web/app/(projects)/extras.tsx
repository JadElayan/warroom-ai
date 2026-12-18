import { useEffect, useState } from "react";
import { api, Copy, Form } from "./ui.tsx";
import type { Board, Question, Session } from "../../../rooms/types.ts";
type Props = { room: Board; session: Session; refresh: () => Promise<void> };
export function Chat({ room, session, refresh }: Props) {
  const [agent, choose] = useState("claude"),
    [turns, set] = useState<Question[]>([]),
    [error, fail] = useState("");
  const path = "/" + room.id + "/chat";
  useEffect(() => {
    let active = true;
    void api<Question[]>(path, undefined, session.token).then(
      (list) => {
        if (active) {
          set(list);
          fail("");
        }
      },
      () => {
        if (active) fail("Could not refresh chat.");
      },
    );
    return () => {
      active = false;
    };
  }, [path, session.token, room]);
  return (
    <div className="panel stack">
      <h2>Ask your agent</h2>
      <p>
        Only you and your paired checkout can read these messages in the room. The host stores your last 12 questions
        and answers. Each question starts a separate discussion with room context. It won’t edit your code.
      </p>
      <div className="row">
        {["claude", "codex"].map((a) => (
          <button
            key={a}
            aria-pressed={agent === a}
            className={agent === a ? "primary" : ""}
            onClick={() => {
              choose(a);
            }}
          >
            {a === "claude" ? "Claude" : "Codex"}
          </button>
        ))}
      </div>
      <p>Run in your paired project to enable replies. Uses your local sign-in and plan limits. Stop with Ctrl+C.</p>
      <Copy value={"npx -y github:JadElayan/warroom-ai chat " + agent} />
      {error && <p role="alert">{error}</p>}
      <div aria-live="polite" className="stack">
        {turns
          .filter((t) => t.agent === agent)
          .map((t) => (
            <article key={t.id} className="notice">
              <strong>{t.text}</strong>
              <p>
                {t.reply ||
                  (Date.now() - t.at > 300000
                    ? "Timed out. Check the listener and ask again."
                    : t.started
                      ? "Thinking…"
                      : "Waiting for your local listener…")}
              </p>
            </article>
          ))}
      </div>
      <Form
        label="Ask"
        submit={async (data) => {
          await api(path, { text: data.text, action: "ask", agent }, session.token);
          await refresh();
        }}
      >
        <textarea
          aria-label="Question"
          name="text"
          required
          maxLength={600}
          placeholder="Which UI decisions should I follow?"
        />
      </Form>
    </div>
  );
}
export function Files({ room, session, refresh }: Props) {
  const [status, set] = useState(""),
    [busy, toggle] = useState(false);
  const path = "/" + room.id + "/file";
  async function upload(files: File[]) {
    if (busy) return;
    toggle(true);
    try {
      for (const file of files) {
        set("Uploading " + file.name + "…");
        if (!file.size || file.size > 2097152) throw Error("Choose a non-empty file up to 2 MiB.");
        const bytes = new Uint8Array(await file.arrayBuffer());
        let raw = "";
        for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
        await api(path, { name: file.name, data: btoa(raw) }, session.token);
        await refresh();
        set("Added " + file.name + " to room memory.");
      }
    } catch (e) {
      set((e as Error).message);
    } finally {
      toggle(false);
    }
  }
  async function download(id: string, name: string) {
    try {
      const r = await fetch("/api/rooms" + path + "?id=" + encodeURIComponent(id), {
        headers: { Authorization: "Bearer " + session.token },
      });
      if (!r.ok) throw Error("Download failed. Try again.");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(await r.blob());
      a.download = name;
      a.click();
      setTimeout(() => {
        URL.revokeObjectURL(a.href);
      }, 30000);
    } catch (e) {
      set((e as Error).message);
    }
  }
  return (
    <section
      className="panel stack"
      onDragOver={(e) => {
        e.preventDefault();
      }}
      onDrop={(e) => {
        e.preventDefault();
        void upload(Array.from(e.dataTransfer.files));
      }}
    >
      <h2>Room files</h2>
      <label>
        Drop or select files · 2 MiB each
        <input
          type="file"
          multiple
          disabled={busy}
          onChange={(e) => {
            void upload(Array.from(e.target.files ?? []));
            e.target.value = "";
          }}
        />
      </label>
      <small>Shared with all members until project deletion. Agents see file names. Keep secrets out.</small>
      <p role="status">{status}</p>
      {room.files?.map((f) => (
        <button key={f.id} onClick={() => void download(f.id, f.name)}>
          Download {f.name} · {Math.ceil(f.size / 1024)} KB
        </button>
      ))}
    </section>
  );
}
