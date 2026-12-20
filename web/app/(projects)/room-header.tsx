import type { ReactNode } from "react";
import type { Board } from "../../../rooms/types.ts";
import { presence } from "../../../rooms/workflow.ts";

export function RoomHeader({
  room,
  now,
  actions,
  tabs,
  tab,
  select,
  tools,
  sample = false,
}: {
  room: Board;
  now: number;
  actions: ReactNode;
  tabs: string[];
  tab: string;
  select: (name: string) => void;
  tools?: ReactNode;
  sample?: boolean;
}) {
  const connected = room.members.filter((m) => presence(room, m, now).online).length;
  return (
    <>
      <header className="room-head">
        <div>
          <h1>{room.name}</h1>
          <p>
            {[
              sample ? "Sample room" : "",
              room.goal,
              room.deadline,
              `${connected} of ${room.members.length} agents connected`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <div className="row">{actions}</div>
      </header>
      <nav className="room-tabs" aria-label="Room">
        {tabs.map((n) => (
          <button
            aria-current={tab === n ? "page" : undefined}
            key={n}
            onClick={() => {
              select(n);
            }}
          >
            {n}
            {n === "Team" ? " · " + String(room.members.length) : ""}
          </button>
        ))}
        {tools}
      </nav>
    </>
  );
}
