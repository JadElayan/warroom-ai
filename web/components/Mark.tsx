/** The War Room mark. The center dot turns red while a conflict is open. */
export function Mark({ className, alert = false }: { className?: string; alert?: boolean }) {
  const holes = [
    [17.9, 17.9],
    [46.1, 17.9],
    [17.9, 46.1],
    [46.1, 46.1],
  ] as const;
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" className={className}>
      <mask id="wr-mark" maskUnits="userSpaceOnUse" x="0" y="0" width="64" height="64">
        <rect width="64" height="64" fill="#fff" />
        {holes.map(([x, y]) => (
          <circle key={`${x}-${y}`} cx={x} cy={y} r="8.5" />
        ))}
      </mask>
      <g mask="url(#wr-mark)" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round">
        <circle cx="32" cy="32" r="20" />
        <path d="M32 3v6M32 55v6M3 32h6M55 32h6" />
      </g>
      <g fill="currentColor">
        {holes.map(([x, y]) => (
          <circle key={`${x}-${y}`} cx={x} cy={y} r="5.5" />
        ))}
      </g>
      <circle cx="32" cy="32" r="6.5" className={alert ? "fill-alert" : "fill-current"} />
    </svg>
  );
}
