"use client";
// Keeps a room's members and events fresh in the browser by polling Supabase (the same RPCs the plugin uses).
import { useEffect, useState } from "react";
import type { Stored } from "../../src/events.ts";
import { getRoom, HOSTED, pullEvents, RoomError, type Backend, type RoomInfo } from "../../src/supabase.ts";

// The hosted project unless this deployment points at its own (self-hosting).
const url = process.env.NEXT_PUBLIC_WARROOM_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_WARROOM_SUPABASE_KEY;
const backend: Backend = url && key ? { url, key } : HOSTED;

export type RoomFeed =
  | { state: "loading" }
  | { state: "missing" }
  | { state: "unreachable" }
  | { state: "ready"; room: RoomInfo; events: Stored[]; online: boolean; at: number };

const POLL_MS = 3000;

export function useRoom(code: string): RoomFeed {
  const [feed, setFeed] = useState<RoomFeed>({ state: "loading" });

  useEffect(() => {
    let stopped = false;
    let cursor = 0;
    let events: Stored[] = [];
    let room: RoomInfo | undefined;
    let ticks = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function tick() {
      try {
        // Members change rarely: refresh them every tenth poll.
        if (!room || ticks % 10 === 0) room = await getRoom(backend, code);
        for (;;) {
          const rows = await pullEvents(backend, code, cursor, 500);
          events = [...events, ...rows.map((r) => ({ ...r.event, seq: r.seq }))];
          cursor = rows.at(-1)?.seq ?? cursor;
          if (rows.length < 500) break;
        }
        if (!stopped) setFeed({ state: "ready", room, events, online: true, at: Date.now() });
      } catch (err) {
        if (stopped) return;
        if (err instanceof RoomError && err.notFound) {
          setFeed({ state: "missing" });
          return;
        }
        setFeed((prev) => (prev.state === "ready" ? { ...prev, online: false } : { state: "unreachable" }));
      }
      ticks++;
      if (!stopped) timer = setTimeout(() => void tick(), POLL_MS);
    }

    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [code]);

  return feed;
}
