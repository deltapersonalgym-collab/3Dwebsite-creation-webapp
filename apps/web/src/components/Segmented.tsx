'use client';

import { useId } from 'react';

/** A choice between two or three short options, all visible at once. Real radio buttons lie over their labels */
export function Segmented<V extends string>({
  legend,
  options,
  value,
  onChange,
  disabled,
}: {
  /** What is chosen. Read out, not shown: the options must speak for themselves */
  legend: string;
  options: readonly { value: V; label: string }[];
  value: V;
  onChange: (value: V) => void;
  disabled?: boolean;
}) {
  const name = useId();
  return (
    <fieldset className="adm-seg" disabled={disabled}>
      <legend className="vx-visually-hidden">{legend}</legend>
      {options.map((o) => (
        <label key={o.value}>
          <input
            type="radio"
            name={name}
            value={o.value}
            checked={value === o.value}
            onChange={() => onChange(o.value)}
          />
          {o.label}
        </label>
      ))}
    </fieldset>
  );
}
