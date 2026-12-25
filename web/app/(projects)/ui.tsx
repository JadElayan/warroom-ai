import { useEffect, useRef, useState } from "react";
export type Submit = (values: Record<string, string>) => Promise<void> | void;
export async function api<T>(path: string, body?: object, token?: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch("/api/rooms" + path, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
    signal,
  });
  const value: unknown = await res.json();
  if (!res.ok) throw Error((value as { error?: string }).error || "Please retry.");
  return value as T;
}
export function Form({
  children,
  submit,
  label,
  busyLabel = "Working…",
}: {
  children?: React.ReactNode;
  submit: Submit;
  label: string;
  busyLabel?: string;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        const f = e.currentTarget;
        void (async () => {
          setBusy(true);
          setError("");
          try {
            await submit(Object.fromEntries(new FormData(f)) as Record<string, string>);
            f.reset();
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        })();
      }}
    >
      {children}
      {error && (
        <p role="alert" className="text-ember">
          {error}
        </p>
      )}
      <button disabled={busy} className="primary">
        {busy ? busyLabel : label}
      </button>
    </form>
  );
}
export function Modal({ title, close, children }: { title: string; close: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const trigger = document.activeElement;
    el.showModal();
    return () => {
      el.close();
      if (trigger instanceof HTMLElement) trigger.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog ref={ref} onCancel={close}>
      <div className="row justify-between mb-6">
        <h2>{title}</h2>
        <button onClick={close} aria-label="Close">
          ×
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function Copy({ value }: { value: string }) {
  const [info, set] = useState("Copy");
  return (
    <div className="row rounded-lg border border-edge bg-black/50 p-3">
      <code className="text-sm flex-1 min-w-0 select-all">{value}</code>
      <button
        onClick={() => {
          void navigator.clipboard
            .writeText(value)
            .then(() => {
              set("Copied");
            })
            .catch(() => {
              set("Select to copy");
            });
        }}
      >
        {info}
      </button>
    </div>
  );
}

import type { Board } from "../../../rooms/types.ts";
export function Details({ room, children }: { room?: Board; children?: React.ReactNode }) {
  return (
    <>
      <label>
        Project name (optional)
        <input name="name" maxLength={80} defaultValue={room?.name} placeholder={room?.name || "Untitled project"} />
      </label>
      <label>
        What are you shipping? (optional)
        <textarea name="goal" maxLength={600} defaultValue={room?.goal} placeholder="You can add a goal later" />
      </label>
      <details open={!!room}>
        <summary className="cursor-pointer text-sm text-muted">More options</summary>
        <div className="stack mt-4">
          <label>
            Class or organization (optional)
            <input name="group" maxLength={80} defaultValue={room?.group} />
          </label>
          <label>
            Deadline (optional)
            <input name="deadline" placeholder="2026-12-20T16:00-08:00" defaultValue={room?.deadline} />
          </label>
          <label>
            Repository (optional)
            <input name="repo" type="url" placeholder="https://github.com/…" defaultValue={room?.repo} />
          </label>
          {children}
        </div>
      </details>
    </>
  );
}
