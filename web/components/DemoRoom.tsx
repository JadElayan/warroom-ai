"use client";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { demoRoom } from "../lib/demo";
import { RoomScreen } from "./RoomView";

const pill =
  "inline-flex h-8 cursor-pointer items-center rounded-lg border px-3 text-[13px] font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg";

const noSubscribe = () => () => undefined;

/** /demo: a sample room, with a button to play the Workflow's opening again. */
export function DemoRoom() {
  // The sample's times are relative to the visitor's clock, so it renders in the browser only.
  const inBrowser = useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );
  return inBrowser ? <Demo /> : null;
}

function Demo() {
  const [now] = useState(() => Date.now());
  const [demo] = useState(() => demoRoom(now));
  const [plays, setPlays] = useState(0);
  return (
    <>
      <p className="border-b border-line bg-panel px-5 py-2 text-center text-[13px] text-muted">
        A sample room with made-up people.{" "}
        <Link href="/about#watch" className="text-fg underline underline-offset-4">
          Open your own
        </Link>
      </p>
      <RoomScreen
        room={demo.room}
        events={demo.events}
        online
        now={now}
        replayKey={plays}
        actions={
          <button
            type="button"
            onClick={() => {
              setPlays(plays + 1);
            }}
            className={`${pill} border-line hover:border-line-2`}
          >
            Play again
          </button>
        }
      />
    </>
  );
}
