import type { Member } from "../../../rooms/types.ts";
const labels = ["owner", "blocker", "conflict", "brief", "goal", "decision"];
export function Orbit({ members }: { members?: Member[] }) {
  const people = members?.slice(0, 10);
  const names = people?.map((m) => m.name) ?? labels;
  return (
    <svg
      viewBox="-310 -290 620 580"
      role="img"
      aria-label={members ? "Room members · " + names.join(", ") : "War Room information flow"}
      className={"orb mx-auto w-full " + (members ? "max-w-[590px]" : "max-w-[525px]")}
    >
      {[270, 164, 78].map((r) => (
        <circle key={r} r={r} stroke="#2c2c2c" strokeWidth="1.5" fill="none" />
      ))}
      {members && <path d="M0 78 V290" stroke="#ff4d4d" strokeOpacity=".7" />}
      {names.map((name, i) => {
        const angle =
          (2 * Math.PI * i) / names.length + (members && names.length % 2 === 0 ? Math.PI / names.length : 0);
        const x = Math.round(228 * Math.sin(angle)),
          y = Math.round(-228 * Math.cos(angle));
        const hot = members ? !!people?.[i]?.synced : name === "conflict";
        const color = hot ? "#ff4d4d" : "#fafafa";
        const label = name.length > 13 ? name.slice(0, 12) + "…" : name;
        const w = label.length * 10 + 30;
        const path = `M${x} ${y} Q${x * 0.78 - y * 0.25} ${y * 0.78 + x * 0.25} ${Math.round(x * 0.35)} ${Math.round(y * 0.35)}`;
        return (
          <g key={i}>
            <title>{name}</title>
            <path d={path} fill="none" stroke={color} opacity=".28" strokeWidth="1.6" strokeDasharray="3 6" />
            {[0, 1, 2, 3].map((j) => (
              <circle className="moving" key={j} r="4" fill={color}>
                <animateMotion
                  path={path}
                  begin={String(-j * 0.85 - i * 0.17) + "s"}
                  dur="3.4s"
                  repeatCount="indefinite"
                />
                <animate
                  attributeName="opacity"
                  values="0;.4;1;0"
                  keyTimes="0;.5;.92;1"
                  dur="3.4s"
                  begin={String(-j * 0.85 - i * 0.17) + "s"}
                  repeatCount="indefinite"
                />
              </circle>
            ))}
            <rect
              x={x - w / 2}
              y={y - 17}
              width={w}
              height={34}
              rx="17"
              stroke={hot ? "#662929" : "#383838"}
              fill="#121212"
            />
            <text x={x} y={y + 5.5} fill={color} textAnchor="middle" fontFamily="monospace" fontSize="16">
              {label}
            </text>
          </g>
        );
      })}
      <image href="/mark.svg" x="-61" y="-61" width="122" height="122" />
    </svg>
  );
}
