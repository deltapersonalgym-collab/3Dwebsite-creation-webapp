/**
 * Stands where a list will be, in the same row height. It stays invisible for the first moments, so that a quick answer
 * does not flash.
 */
export function Skeleton({
  label,
  rows = 3,
  tall,
}: {
  /** Read out while waiting */
  label: string;
  rows?: number;
  /** For rows of two lines */
  tall?: boolean;
}) {
  return (
    <div role="status" className={tall ? 'adm-skeleton adm-skeleton--tall' : 'adm-skeleton'}>
      <span className="vx-visually-hidden">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <span key={i} aria-hidden="true" />
      ))}
    </div>
  );
}
