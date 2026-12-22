import { Building2, LoaderCircle, MapPin, Signpost, type LucideIcon } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { usePlaceSuggestions } from "../api/queries";
import type { Place } from "../api/types";

interface PlaceInputProps {
  label: string;
  value: Place | null;
  onChange: (place: Place | null) => void;
  placeholder: string;
  invalid: boolean;
}

const KIND_ICON: Record<Place["kind"], LucideIcon> = {
  city: Building2,
  address: MapPin,
  street: Signpost,
};

/** A text box that suggests places as you type (WAI-ARIA combobox). */
export function PlaceInput({ label, value, onChange, placeholder, invalid }: PlaceInputProps) {
  const id = useId();
  const listId = `${id}-options`;
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(value?.label ?? "");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  // When the place is set from outside (an example trip, the swap button), show its name.
  const [shownValue, setShownValue] = useState(value);
  if (value !== shownValue) {
    setShownValue(value);
    setText(value?.label ?? "");
  }

  // A name that is too long for the box shows its start, not the end where the cursor is.
  useEffect(() => {
    if (value && input.current) input.current.scrollLeft = 0;
  }, [value]);

  const typing = open && text.trim() !== (value?.label ?? "");
  const suggestions = usePlaceSuggestions(text, typing);
  const options = typing ? (suggestions.data ?? []) : [];
  const expanded = options.length > 0;
  const unknown = typing && suggestions.data?.length === 0;

  function choose(place: Place) {
    onChange(place);
    setText(place.label);
    setOpen(false);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      setOpen(false);
      return;
    }
    if (!expanded) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((index) => (index + step + options.length) % options.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const place = options[active];
      if (place) choose(place);
    }
  }

  return (
    <div className="relative">
      <label
        htmlFor={id}
        className={`absolute top-2 left-0 text-xs ${invalid ? "font-semibold text-red-800" : "text-muted"}`}
      >
        {label}
        {invalid && ": choose a place from the suggestions"}
      </label>
      <input
        ref={input}
        id={id}
        type="text"
        role="combobox"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={expanded ? `${listId}-${active}` : undefined}
        aria-invalid={invalid || undefined}
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setOpen(true);
          setActive(0);
          if (value) onChange(null);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
        className="w-full bg-transparent pt-6 pb-2 text-base font-semibold text-ellipsis outline-none placeholder:font-normal placeholder:text-muted/80"
      />
      {typing && suggestions.isFetching && (
        // Fades in late, so that quick answers do without it.
        <span
          aria-hidden
          className="absolute right-0 bottom-3 bg-white pl-2 text-muted transition-opacity delay-300 duration-200 starting:opacity-0"
        >
          <LoaderCircle className="size-4 animate-spin" />
        </span>
      )}
      {typing && suggestions.isError && (
        <p className="pb-2 text-xs text-red-800">{suggestions.error.message}</p>
      )}
      {unknown && (
        <p role="status" className="pb-2 text-xs text-muted">
          No place found in the US or Canada. Try a city, or a street with its city.
        </p>
      )}
      <ul
        id={listId}
        role="listbox"
        aria-label={`${label} suggestions`}
        hidden={!expanded}
        className="absolute top-full -right-2 -left-10 z-20 max-h-72 origin-top overflow-auto rounded-2xl bg-white p-1.5 text-[15px] shadow-float ring-1 ring-line transition duration-200 ease-glide starting:-translate-y-1.5 starting:opacity-0"
      >
        {options.map((place, index) => {
          const Icon = KIND_ICON[place.kind];
          return (
            <li
              key={`${place.label}-${place.lat}-${place.lon}`}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              onMouseDown={(event) => {
                event.preventDefault(); // keep focus, so the choice registers before blur
                choose(place);
              }}
              onMouseEnter={() => setActive(index)}
              className="flex cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 aria-selected:bg-sign/10"
            >
              <Icon aria-hidden className="size-4 shrink-0 text-muted" />
              <span className="truncate">{place.label}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
