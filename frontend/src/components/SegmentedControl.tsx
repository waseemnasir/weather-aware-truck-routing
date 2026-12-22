import { useId } from "react";

interface SegmentedControlProps<T extends string | number> {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}

/** A few choices side by side, with a pill that slides to the chosen one. */
export function SegmentedControl<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: SegmentedControlProps<T>) {
  const name = useId();
  const chosen = options.findIndex((option) => option.value === value);
  return (
    <fieldset className="relative grid max-w-full shrink-0 auto-cols-fr grid-flow-col rounded-full bg-ink/6 p-0.5 text-[13px]">
      <legend className="sr-only">{label}</legend>
      <span
        aria-hidden
        className="absolute inset-y-0.5 left-0.5 rounded-full bg-white shadow-sm transition-[translate] duration-400 ease-glide"
        style={{ width: `calc((100% - 4px) / ${options.length})`, translate: `${chosen * 100}%` }}
      />
      {options.map((option) => (
        <label key={option.value} className="relative cursor-pointer">
          <input
            type="radio"
            name={name}
            checked={option.value === value}
            onChange={() => onChange(option.value)}
            className="peer sr-only"
          />
          <span className="block rounded-full px-3 py-1 text-center font-medium whitespace-nowrap text-muted transition-colors peer-checked:text-ink peer-focus-visible:outline-2 peer-focus-visible:outline-sign hover:text-ink @max-[18rem]:px-2">
            {option.label}
          </span>
        </label>
      ))}
    </fieldset>
  );
}
