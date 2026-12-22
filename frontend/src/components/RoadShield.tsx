/** Road numbers on the shields drivers know them by. */

const INTERSTATE =
  "M20 2.4c-2.9 1.8-6.4 2.4-9.6 1.9-1.6-.2-2.9-.9-3.9-1.9L3 6.7c1.1 2.2 1.1 4.5.2 7-1.6 4-1.6 8.5.7 12.8 2.9 5.3 8.5 8.4 16.1 11.9 7.6-3.5 13.2-6.6 16.1-11.9 2.3-4.3 2.3-8.8.7-12.8-.9-2.5-.9-4.8.2-7l-3.5-4.3c-1 1-2.3 1.7-3.9 1.9-3.2.5-6.7-.1-9.6-1.9Z";
const US_ROUTE =
  "M20 3.2c-3 2.1-7 2.5-10.4.6L4.8 8.6c1.6 3 1 5.4-.3 8.1-1.8 3.6-1.6 8 1 11 2.8 3.2 9.2 4 14.5 9.1 5.3-5.1 11.7-5.9 14.5-9.1 2.6-3 2.8-7.4 1-11-1.3-2.7-1.9-5.1-.3-8.1l-4.8-4.8c-3.4 1.9-7.4 1.5-10.4-.6Z";

/** Three digits have to be smaller than two to fit the shield. */
const digitSize = (number: string) => (number.length > 2 ? 14 : 18);

export function RoadShield({ road }: { road: string }) {
  const [, system, number = ""] = /^([A-Z]{1,2})-(\d+[A-Z]?)$/.exec(road) ?? [];
  if (system === "I") {
    return (
      <svg viewBox="0 0 40 40" role="img" aria-label={road} className="size-[1.9em] shrink-0">
        <path d={INTERSTATE} fill="#1d4b8f" stroke="#fff" strokeWidth="2" />
        <path
          d="M4.6 12h30.8c-.8-2-.7-3.9 0-5.6l-2.4-2.9C28 6.3 23.5 5.7 20 3.9 16.5 5.7 12 6.3 7 3.5L4.6 6.4c.7 1.7.8 3.6 0 5.6Z"
          fill="#b01c2e"
        />
        <text
          x="20"
          y="28.5"
          textAnchor="middle"
          fontSize={digitSize(number)}
          fontWeight="750"
          fill="#fff"
        >
          {number}
        </text>
      </svg>
    );
  }
  if (system === "US") {
    return (
      <svg viewBox="0 0 40 40" role="img" aria-label={road} className="size-[1.9em] shrink-0">
        <path d={US_ROUTE} fill="#fff" stroke="#12201b" strokeWidth="2.2" />
        <text
          x="20"
          y="25"
          textAnchor="middle"
          fontSize={digitSize(number)}
          fontWeight="750"
          fill="#12201b"
        >
          {number}
        </text>
      </svg>
    );
  }
  return (
    <span className="shrink-0 rounded-[0.45em] border-[1.5px] border-ink bg-white px-[0.45em] text-[0.85em] leading-[1.6] font-bold whitespace-nowrap text-ink">
      {system ? `${system} ${number}` : road}
    </span>
  );
}

/** The main roads of a route, in driving order. */
export function RoadShields({ roads }: { roads: string[] }) {
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1">
      {roads.map((road) => (
        <RoadShield key={road} road={road} />
      ))}
    </span>
  );
}
