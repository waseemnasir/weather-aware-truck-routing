import { useLasting } from "../hooks/useLasting";

const LONG_WAIT_MS = 4000;

/**
 * Holds the place of the sign and the three routes while a plan loads. `delay` says why it
 * takes longer than usual, when that is known.
 */
export function PlanSkeleton({ delay }: { delay: string | null }) {
  const slow = useLasting(delay === null, LONG_WAIT_MS);
  return (
    <div className="animate-rise">
      <p className="text-sm">
        {delay ??
          (slow
            ? "Comparing long truck routes takes a few more seconds…"
            : "Finding truck routes and the weather along them…")}
      </p>
      <div aria-hidden className="mt-3 space-y-2.5">
        <div className="skeleton h-48 rounded-2xl bg-sign/20" />
        {[0, 1, 2].map((card) => (
          <div
            key={card}
            className="skeleton h-27 rounded-2xl bg-ink/7"
            style={{ animationDelay: `${(card + 1) * 120}ms` }}
          />
        ))}
      </div>
    </div>
  );
}
