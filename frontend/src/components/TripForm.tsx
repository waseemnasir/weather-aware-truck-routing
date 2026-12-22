import { ArrowRight, ArrowUpDown } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { MAX_LOAD_LB, type TripFormState } from "../hooks/useTripForm";
import { EXAMPLES } from "../lib/examples";
import { formatClock, formatPounds, townOf } from "../lib/format";
import { DAYS_AHEAD, wallClock, zoneAbbreviation } from "../lib/time";
import { PlaceInput } from "./PlaceInput";
import { SamplingControl } from "./SamplingControl";

const LOAD_PRESETS = [20_000, 35_000, 45_000];

const FIELD_BOX =
  "rounded-2xl bg-white ring-1 ring-line transition-shadow duration-200 focus-within:ring-2 focus-within:ring-sign";

export function TripForm({ form, busy }: { form: TripFormState; busy: boolean }) {
  const [turns, setTurns] = useState(0); // of the swap button, which flips over every time
  const { origin, destination, load, loadValid, showErrors } = form;

  return (
    <form
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        form.submit();
      }}
      className="@container space-y-3"
      noValidate
    >
      <div className={`relative pr-14 pl-11 ${FIELD_BOX}`}>
        <TripRail />
        <PlaceInput
          label="From"
          value={origin}
          onChange={form.setOrigin}
          placeholder="City or address"
          invalid={showErrors && !origin}
        />
        <div className="border-t border-line" />
        <PlaceInput
          label="To"
          value={destination}
          onChange={form.setDestination}
          placeholder="City or address"
          invalid={showErrors && !destination}
        />
        <button
          type="button"
          onClick={() => {
            form.swapPlaces();
            setTurns(turns + 1);
          }}
          aria-label="Swap origin and destination"
          className="absolute top-1/2 right-3 grid size-9 -translate-y-1/2 place-items-center rounded-full bg-white shadow-card ring-1 ring-line transition hover:bg-paper active:scale-90"
        >
          <ArrowUpDown
            aria-hidden
            className="size-4 transition-transform duration-500 ease-spring"
            style={{ transform: `rotate(${turns * 180}deg)` }}
          />
        </button>
      </div>

      {/* Where the two fields stack, each one keeps what belongs to it right below. */}
      <div className="flex flex-col gap-2">
        <div className="contents grid-cols-[minmax(min-content,1.45fr)_minmax(5.5rem,1fr)] gap-3 @min-[22rem]:grid">
          <Field
            id="departure"
            label="Departure"
            action={
              <button
                type="button"
                onClick={form.leaveNow}
                className="text-xs font-semibold text-sign underline-offset-2 hover:underline"
              >
                Now
              </button>
            }
          >
            <input
              id="departure"
              type="datetime-local"
              value={form.departure}
              min={wallClock(form.zone)}
              max={wallClock(form.zone, DAYS_AHEAD)}
              onChange={(event) => form.setDeparture(event.target.value)}
              aria-invalid={form.departureProblem !== null || undefined}
              aria-describedby="departure-zone"
              className="w-full appearance-none bg-transparent px-3 pt-0.5 pb-2 text-[15px] font-semibold tabular-nums outline-none"
            />
          </Field>
          <Field id="load" label="Load (lb)" className="order-2 @max-[22rem]:mt-1">
            <input
              id="load"
              type="number"
              inputMode="numeric"
              min={0}
              max={MAX_LOAD_LB}
              step={1000}
              value={form.loadText}
              onChange={(event) => form.setLoadText(event.target.value)}
              aria-invalid={!loadValid || undefined}
              aria-describedby="load-rule"
              className="w-full bg-transparent px-3 pt-0.5 pb-2 text-[15px] font-semibold tabular-nums outline-none"
            />
          </Field>
        </div>
        <div className="contents items-start justify-between gap-3 @min-[22rem]:flex">
          <p
            id="departure-zone"
            className={`order-1 px-1 pt-0.5 text-xs ${form.departureProblem ? "text-red-800" : "text-muted"}`}
          >
            {departureNote(form)}
          </p>
          <div className="order-3 flex shrink-0 gap-1.5">
            {LOAD_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => form.setLoadText(String(preset))}
                aria-pressed={load === preset}
                aria-label={formatPounds(preset)}
                className="rounded-full bg-ink/6 px-2.5 py-1 text-xs font-semibold transition hover:bg-ink/12 active:scale-95 aria-pressed:bg-ink aria-pressed:text-white"
              >
                {preset / 1000}k
              </button>
            ))}
          </div>
        </div>
      </div>
      <p id="load-rule" className={`px-1 text-xs ${loadValid ? "text-muted" : "text-red-800"}`}>
        {loadValid ? loadRule(load) : `Enter a load between 0 and ${formatPounds(MAX_LOAD_LB)}.`}
      </p>

      <div className="flex items-center justify-between gap-3">
        <span className="px-1 text-[13px]">Check the weather every</span>
        <SamplingControl value={form.interval} onChange={form.setIntervalMiles} />
      </div>

      <button
        type="submit"
        disabled={busy || !form.ready}
        className="group flex w-full items-center justify-center gap-2 rounded-2xl bg-sign px-4 py-3.5 text-base font-bold text-white shadow-card transition duration-200 hover:brightness-115 active:scale-[0.985] disabled:cursor-wait disabled:opacity-60"
      >
        Find the safest route
        <ArrowRight
          aria-hidden
          className="size-5 transition-transform duration-300 ease-glide group-hover:translate-x-1"
        />
      </button>

      <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
        <span className="px-1 text-muted">Or try</span>
        {EXAMPLES.map((example) => (
          <button
            key={example.name}
            type="button"
            disabled={busy}
            onClick={() => form.tryExample(example)}
            className="rounded-full bg-white px-3 py-1 font-medium ring-1 ring-line transition hover:ring-ink/40 active:scale-95 disabled:opacity-60"
          >
            {example.name}
          </button>
        ))}
      </div>
    </form>
  );
}

/** The dotted road from the origin's ring to the destination's dot. */
function TripRail() {
  return (
    <span
      aria-hidden
      className="absolute inset-y-7 left-4 flex w-3 flex-col items-center justify-between"
    >
      <span className="size-3 rounded-full border-[3px] border-ink bg-white" />
      <span className="my-1 w-0 flex-1 border-l-[3px] border-dotted border-ink/35" />
      <span className="size-3 rounded-full bg-sign" />
    </span>
  );
}

interface FieldProps {
  id: string;
  label: string;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}

function Field({ id, label, action, className = "", children }: FieldProps) {
  return (
    <div className={`${FIELD_BOX} ${className}`}>
      <div className="flex items-baseline justify-between px-3 pt-2">
        <label htmlFor={id} className="text-xs text-muted">
          {label}
        </label>
        {action}
      </div>
      {children}
    </div>
  );
}

/** Whose clock the departure is read from, or what is wrong with it. */
function departureNote({ origin, zone, zoneState, departureProblem }: TripFormState): string {
  const zoneName = zoneAbbreviation(zone);
  const city = origin && townOf(origin.label);
  if (departureProblem === "empty") return "Enter a date and a time.";
  if (departureProblem === "far") return `Choose a time within the next ${DAYS_AHEAD} days.`;
  if (departureProblem === "past") {
    const now = formatClock(new Date().toISOString(), zone);
    return city ? `It is already ${now} in ${city}.` : `It is already ${now}.`;
  }
  if (!city) return `Your time zone (${zoneName})`;
  if (zoneState === "success") return `Local time in ${city} (${zoneName})`;
  if (zoneState === "error") return `Your time zone (${zoneName}); ${city}'s is unknown`;
  return `Looking up the time in ${city}…`;
}

/** The server applies these rules; the form only says what a heavy load means. */
function loadRule(load: number): string {
  if (load > 40_000) return "Over 40,000 lb, wind counts one level worse from 35 mph.";
  if (load > 30_000) return "Over 30,000 lb, wind counts one level worse from 45 mph.";
  return "Over 30,000 lb, strong wind counts as more dangerous.";
}
