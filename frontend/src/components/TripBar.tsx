import { Pencil } from "lucide-react";
import type { Ref } from "react";

interface TripBarProps {
  origin: string;
  destination: string;
  details: string;
  /** Moves the lane markings, like a road under a truck, while a plan is on its way. */
  busy: boolean;
  onEdit: () => void;
  editButton: Ref<HTMLButtonElement>;
}

/** The planned trip in short, in place of the form. */
export function TripBar({ origin, destination, details, busy, onEdit, editButton }: TripBarProps) {
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-ink py-3 pr-3 pl-4 text-white">
      <div className="min-w-0 flex-1">
        {/* Long names take a line each, and very long ones two. */}
        <div className="flex flex-wrap items-center gap-x-2.5 text-[15px] font-bold">
          <span className="line-clamp-2 max-w-full text-balance">{origin}</span>
          <span aria-hidden className="lane my-1.5 min-w-4 flex-1" data-moving={busy} />
          <span className="sr-only">to</span>
          <span className="line-clamp-2 max-w-full text-balance">{destination}</span>
        </div>
        <p className="mt-0.5 text-[13px] leading-snug text-white/75">{details}</p>
      </div>
      <button
        ref={editButton}
        type="button"
        onClick={onEdit}
        aria-label="Edit trip"
        className="grid size-9 shrink-0 place-items-center rounded-full bg-white/12 transition hover:bg-white/22 active:scale-92"
      >
        <Pencil aria-hidden className="size-4" />
      </button>
    </div>
  );
}
