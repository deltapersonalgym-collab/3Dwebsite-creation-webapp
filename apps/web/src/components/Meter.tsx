import type { CSSProperties } from 'react';

/** From this share on the bar warns */
const NEAR = 0.8;

/**
 * How much of a limit is used, as a thin line. A limit that is reached is a warning, only a limit that is exceeded is
 * wrong. The words next to the line say the same.
 */
export function Meter({
  label,
  value,
  max,
  text,
}: {
  label: string;
  value: number;
  max: number;
  /** The value in words, with its unit */
  text: string;
}) {
  const share = max > 0 ? value / max : value > 0 ? 1 : 0;
  return (
    <div
      role="meter"
      className="adm-meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.min(value, max)}
      aria-valuetext={text}
      data-state={value > max ? 'over' : share >= NEAR ? 'near' : undefined}
      style={{ '--share': `${Math.min(share, 1) * 100}%` } as CSSProperties}
    />
  );
}
