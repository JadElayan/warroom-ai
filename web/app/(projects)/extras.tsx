import { useEffect, useState } from "react";
import Image from "next/image";
import { imageLimit, imageType } from "../../../rooms/images.ts";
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
      <details className="panel">
        <summary className="cursor-pointer text-sm">＋ Share an attachment with the room</summary>
        <p className="my-3">Files go to Resources for your whole team. Your question stays private.</p>
        <Files room={room} session={session} refresh={refresh} compact />
      </details>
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
export function Files({ room, session, refresh, compact = false }: Props & { compact?: boolean }) {
  const [description, describe] = useState("");
  const [status, set] = useState(""),
    [busy, toggle] = useState(false);
  const path = "/" + room.id + "/file";
  async function upload(files: File[]) {
    if (busy) return;
    toggle(true);
    try {
      for (const file of files) {
        set("Uploading " + file.name + "…");
        if (!file.size || file.size > imageLimit) throw Error("Choose a non-empty file up to 2 MiB.");
        const bytes = new Uint8Array(await file.arrayBuffer());
        let raw = "";
        for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
        const saved = await api<{ duplicate?: boolean }>(
          path,
          { name: file.name, data: btoa(raw), description, readableText: true },
          session.token,
        );
        await refresh();
        set(saved.duplicate ? "This image is already in Resources." : "Added " + file.name + " to room memory.");
      }
      describe("");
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
      {!compact && <h2>Room files</h2>}
      <label>
        What’s this for? (optional)
        <input
          value={description}
          onChange={(e) => {
            describe(e.target.value);
          }}
          maxLength={180}
          placeholder="Team photo for the About page"
        />
      </label>
      <label className="file-drop">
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
      <small>
        Shared with everyone until project deletion. Connected agents can open images up to 2 MiB and .txt or .md files
        up to 32 KiB. Keep secrets out.
      </small>
      {status && <p role="status">{status}</p>}
      {!compact && !!room.files?.length && (
        <div className="rows">
          {room.files.map((f) => (
            <article key={f.id} className="file-row">
              {f.image ? (
                <Thumbnail id={f.id} session={session} alt={f.description || f.name} />
              ) : (
                <small className="file-type">
                  {f.name.includes(".") ? f.name.split(".").at(-1)?.slice(0, 6) : "File"}
                </small>
              )}
              <div>
                <strong className="break-all">{f.name}</strong>
                <p>{f.description}</p>
                <small>
                  {room.members.find((m) => m.id === f.member)?.name || "Teammate"} · {Math.ceil(f.size / 1024)} KB
                </small>
              </div>
              <button onClick={() => void download(f.id, f.name)}>Download</button>
              {(session.member === f.member || session.member === room.members[0]?.id) && (
                <details>
                  <summary className="cursor-pointer text-sm text-muted">Edit description</summary>
                  <Form
                    label="Save description"
                    submit={async (data) => {
                      await api(
                        "/" + room.id + "/act",
                        { action: "describeFile", id: f.id, description: data.description },
                        session.token,
                      );
                      await refresh();
                    }}
                  >
                    <label>
                      Description
                      <input key={f.description} name="description" maxLength={180} defaultValue={f.description} />
                    </label>
                  </Form>
                </details>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function Thumbnail({ id, session, alt }: { id: string; session: Session; alt: string }) {
  const [src, show] = useState("");
  const [error, fail] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    let url = "";
    void (async () => {
      const r = await fetch("/api/rooms/" + session.room + "/file?id=" + encodeURIComponent(id), {
        headers: { Authorization: "Bearer " + session.token },
        signal: abort.signal,
      });
      if (!r.ok) throw Error();
      const data = await r.arrayBuffer(),
        type = imageType(new Uint8Array(data));
      if (!type) throw Error();
      if (abort.signal.aborted) return;
      url = URL.createObjectURL(new Blob([data], { type }));
      show(url);
    })().catch(() => {
      if (!abort.signal.aborted) fail(true);
    });
    return () => {
      abort.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, session.room, session.token]);
  return src ? (
    <Image src={src} width={360} height={192} unoptimized alt={alt} />
  ) : (
    <small>{error ? "Preview unavailable" : "Loading preview…"}</small>
  );
}
