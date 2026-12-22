import { SegmentedControl } from "./SegmentedControl";

const CHOICES = [10, 25, 50].map((miles) => ({ value: miles, label: `${miles} mi` }));

interface SamplingControlProps {
  value: number;
  onChange: (miles: number) => void;
}

/** How often the weather is checked along the routes. */
export function SamplingControl({ value, onChange }: SamplingControlProps) {
  return (
    <SegmentedControl
      label="Miles between weather checks"
      options={CHOICES}
      value={value}
      onChange={onChange}
    />
  );
}
