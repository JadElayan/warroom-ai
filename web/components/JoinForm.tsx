"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { normalizeCode } from "../../src/supabase.ts";

/** Open a room's dashboard by its code. */
export function JoinForm() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const open = () => {
    if (code.length === 6) router.push(`/r/${code}`);
  };
  return (
    <form action={open} className="flex max-w-xl flex-wrap items-end gap-3">
      <label className="flex min-w-[11rem] flex-1 flex-col gap-2 text-sm text-muted">
        Room code
        <input
          value={code}
          onChange={(e) => {
            // Keep only valid code characters and stop at 6, so pasting "K7Q-2XM" still works.
            setCode(normalizeCode(e.target.value).slice(0, 6));
          }}
          placeholder="K7Q2XM"
          autoComplete="off"
          spellCheck={false}
          inputMode="text"
          autoCapitalize="characters"
          className="h-11 rounded-lg border border-line bg-panel px-4 font-mono text-base tracking-[0.2em] text-fg uppercase placeholder:text-dim focus:border-line-2 focus:outline-none"
        />
      </label>
      <button
        type="submit"
        disabled={code.length !== 6}
        className="h-11 cursor-pointer rounded-lg bg-fg px-5 text-sm font-medium text-bg hover:bg-neutral-200 disabled:cursor-not-allowed disabled:opacity-40"
      >
        Open the room
      </button>
    </form>
  );
}
