import { useId, useState, type KeyboardEvent } from "react";
import { usePlaceSuggestions } from "../api/queries";
import type { Place } from "../api/types";

interface PlaceInputProps {
  label: string;
  value: Place | null;
  onChange: (place: Place | null) => void;
  placeholder?: string;
  invalid?: boolean;
}

const KIND_ICON: Record<Place["kind"], string> = { city: "◎", address: "⌂", street: "═" };

/** A text box that suggests places as you type (WAI-ARIA combobox). */
export function PlaceInput({ label, value, onChange, placeholder, invalid }: PlaceInputProps) {
  const id = useId();
  const listId = `${id}-options`;
  const [text, setText] = useState(value?.label ?? "");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  // When the place is set from outside (an example trip, the swap button), show its name.
  const [shownValue, setShownValue] = useState(value);
  if (value !== shownValue) {
    setShownValue(value);
    setText(value?.label ?? "");
  }

  const typing = open && text.trim() !== (value?.label ?? "");
  const suggestions = usePlaceSuggestions(text, typing);
  const options = typing ? (suggestions.data ?? []) : [];
  const expanded = options.length > 0;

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
      <label htmlFor={id} className="mb-1 block text-xs font-medium text-slate-600">
        {label}
      </label>
      <input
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
        className={`w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 shadow-xs outline-none transition placeholder:text-slate-400 focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20 ${
          invalid ? "border-red-400" : "border-slate-300"
        }`}
      />
      {typing && suggestions.isError && (
        <p className="mt-1 text-xs text-red-600">{suggestions.error.message}</p>
      )}
      <ul
        id={listId}
        role="listbox"
        aria-label={`${label} suggestions`}
        hidden={!expanded}
        className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-slate-200 bg-white py-1 text-sm shadow-lg"
      >
        {options.map((place, index) => (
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
            className={`flex cursor-pointer items-center gap-2 px-3 py-1.5 ${
              index === active ? "bg-sky-50 text-sky-900" : "text-slate-700"
            }`}
          >
            <span aria-hidden className="w-4 text-center text-slate-400">
              {KIND_ICON[place.kind]}
            </span>
            <span className="truncate">{place.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
