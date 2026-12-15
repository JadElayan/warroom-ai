"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { viewerCode } from "../lib/joinCommands";

/** Open a room's dashboard by its code. */
export function JoinForm() {
  const router = useRouter();
  const [input, setInput] = useState("");
  const code = viewerCode(input);
  const open = () => {
    if (code.length === 6) router.push(`/r/${code}`);
  };
  return (
    <form action={open} className="flex max-w-xl flex-wrap items-end gap-3">
      <label className="flex min-w-[11rem] flex-1 flex-col gap-2 text-sm text-muted">
        Public room code
        <input
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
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
