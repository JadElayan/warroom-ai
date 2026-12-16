"use client";
import { useState } from "react";

/** One command with a copy button, as in an install box. */
function CopyLine({ prefix, text }: { prefix: string; text: string }) {
  const [label, setLabel] = useState("Copy");
  const copy = () => {
    if (!("clipboard" in navigator)) {
      setLabel("Select it");
      return;
    }
    navigator.clipboard.writeText(text).then(
      () => {
        setLabel("Copied");
        setTimeout(() => {
          setLabel("Copy");
        }, 1600);
      },
      () => {
        setLabel("Select it");
      },
    );
  };
  return (
    <div className="flex items-center gap-2 py-1.5 pr-1.5 pl-4 [&+&]:border-t [&+&]:border-line">
      <code className="min-w-0 flex-1 overflow-x-auto py-2.5 font-mono text-sm whitespace-nowrap max-sm:text-xs max-sm:whitespace-normal max-sm:break-all">
        <span className="text-muted select-none">{prefix} </span>
        {text}
      </code>
      <button
        type="button"
        onClick={copy}
        aria-label={label === "Copy" ? `Copy: ${text}` : label}
        className="h-9 flex-none cursor-pointer rounded-md border border-line bg-bg px-3.5 text-[13px] font-medium hover:border-line-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg"
      >
        {label}
      </button>
    </div>
  );
}

export function InstallBox({
  lines,
  className = "",
}: {
  lines: { prefix: string; text: string }[];
  className?: string;
}) {
  return (
    <div className={`max-w-xl rounded-[10px] border border-line bg-panel ${className}`}>
      {lines.map((l) => (
        <CopyLine key={l.text} {...l} />
      ))}
    </div>
  );
}
