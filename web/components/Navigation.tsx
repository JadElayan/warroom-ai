"use client";
import { useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { currentSection, destinations } from "../lib/navigation";
import "./navigation.css";

function subscribe(change: () => void) {
  window.addEventListener("hashchange", change);
  return () => {
    window.removeEventListener("hashchange", change);
  };
}

export function Navigation() {
  const hash = useSyncExternalStore(
    subscribe,
    () => window.location.hash,
    () => "",
  );
  const current = currentSection(usePathname(), hash);
  return (
    <header className="wr-header">
      <nav aria-label="Main">
        <a href="/about#install" className="wr-home" aria-label="War Room home">
          <img src="/mark.svg" width="30" height="30" alt="" />
          <span>War Room</span>
        </a>
        {destinations.map(([name, href]) => (
          <a key={name} href={href} aria-current={current === name ? "page" : undefined}>
            {name}
          </a>
        ))}
        <a className="wr-source" href="https://github.com/JadElayan/warroom-ai">
          GitHub ↗
        </a>
      </nav>
    </header>
  );
}
