import { useEffect, useState } from "react";

const LONG_WAIT_MS = 4000;

/** Holds the place of the sign and the three routes while a plan loads. */
export function PlanSkeleton({ waiting }: { waiting: boolean }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), LONG_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="animate-rise">
      <p className="text-sm">
        {waiting
          ? "The weather service is busy. It answers again within a minute…"
          : slow
            ? "Comparing long truck routes takes a few more seconds…"
            : "Finding truck routes and the weather along them…"}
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
