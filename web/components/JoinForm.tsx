"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { normalizeCode } from "../../src/supabase.ts";

/** Open a room's dashboard by its code. */
export function JoinForm() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const clean = normalizeCode(code);
  const invite = /^[a-f0-9]{14}$/i.test(code.trim());
  const open = () => {
    if (invite) window.location.assign("/#join=" + code.trim().toUpperCase());
    else if (clean.length === 6) router.push(`/r/${clean}`);
  };
  return (
    <form action={open} className="flex max-w-xl flex-wrap items-end gap-3">
      <label className="flex min-w-0 flex-1 flex-col gap-2 text-sm text-muted">
        Room code
        <input
          value={code}
          onChange={(e) => {
            setCode(e.target.value);
          }}
          placeholder="K7Q2XM"
          autoComplete="off"
          spellCheck={false}
          maxLength={14}
          className="h-11 rounded-lg border border-line bg-panel px-4 font-mono text-base tracking-[0.2em] text-fg uppercase placeholder:text-dim focus:border-line-2 focus:outline-none"
        />
      </label>
      <button
        type="submit"
        disabled={!invite && clean.length !== 6}
        className="h-11 cursor-pointer rounded-lg bg-fg px-5 text-sm font-medium text-bg hover:bg-neutral-200 disabled:cursor-not-allowed disabled:opacity-40"
      >
        Open the room
      </button>
    </form>
  );
}
