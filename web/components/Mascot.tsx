/**
 * An original War Room mascot: a round-shouldered field operator with a visor. Members running an agent get an
 * antenna with a signal light; people without one get a headset. `seed` varies the eyes so two never match.
 */
export function Mascot({
  color,
  agent,
  seed,
  className,
}: {
  color: string;
  agent: boolean;
  seed: number;
  className?: string;
}) {
  const eyes = seed % 3;
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" className={className}>
      <path d="M12 62c0-10 8.9-15 20-15s20 5 20 15" fill={color} opacity=".9" />
      <path d="M26 50l6 5 6-5" stroke="#0A0A0A" strokeWidth="2" fill="none" opacity=".55" />
      {agent ? (
        <>
          <path d="M32 13V6" stroke={color} strokeWidth="2.4" strokeLinecap="round" />
          <circle cx="32" cy="5" r="3.2" fill={color} className="animate-pulse" />
        </>
      ) : (
        <>
          <path
            d="M14 29a18 18 0 0 1 36 0"
            stroke={color}
            strokeWidth="2.4"
            fill="none"
            strokeLinecap="round"
            opacity=".9"
          />
          <rect x="11" y="27" width="5" height="9" rx="2" fill={color} />
          <rect x="48" y="27" width="5" height="9" rx="2" fill={color} />
        </>
      )}
      <rect x="15" y="13" width="34" height="32" rx="12" fill="#141414" stroke={color} strokeWidth="2.4" />
      <rect x="19" y="22" width="26" height="15" rx="7.5" fill={color} />
      {eyes === 0 && (
        <>
          <rect x="23" y="27" width="5" height="7" rx="2.5" fill="#0A0A0A" />
          <rect x="36" y="27" width="5" height="7" rx="2.5" fill="#0A0A0A" />
        </>
      )}
      {eyes === 1 && (
        <>
          <circle cx="25.5" cy="30.5" r="3.2" fill="#0A0A0A" />
          <circle cx="38.5" cy="30.5" r="3.2" fill="#0A0A0A" />
        </>
      )}
      {eyes === 2 && (
        <path
          d="M22.5 31.5q3-4 6 0M35.5 31.5q3-4 6 0"
          stroke="#0A0A0A"
          strokeWidth="2.6"
          fill="none"
          strokeLinecap="round"
        />
      )}
      <rect x="21" y="23.5" width="8" height="2.2" rx="1.1" fill="#fff" opacity=".35" />
    </svg>
  );
}
