import { useEffect, useState } from "react";

const LONG_WAIT_MS = 4000;

/** Shown over the map while a plan loads; explains itself when a long trip takes a while. */
export function PlanningNotice() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), LONG_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div
      role="status"
      className="absolute top-3 left-1/2 flex w-max max-w-[90%] -translate-x-1/2 items-center gap-2.5 rounded-full bg-slate-900/90 px-4 py-1.5 text-sm text-white shadow-lg"
    >
      <span
        aria-hidden
        className="size-3.5 shrink-0 animate-spin rounded-full border-2 border-white/30 border-t-white"
      />
      {slow
        ? "Comparing long truck routes takes a few more seconds…"
        : "Finding truck routes and the weather along them…"}
    </div>
  );
}
