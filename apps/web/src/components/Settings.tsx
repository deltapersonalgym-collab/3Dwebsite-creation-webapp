import { useId, type ReactNode } from 'react';

/**
 * A part of a settings page: what it is about on the left, its controls on the right. On narrow screens one below the
 * other.
 */
export function SettingsSection({
  title,
  help,
  aside,
  children,
}: {
  title: string;
  help?: ReactNode;
  /** A state next to the heading */
  aside?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="adm-setting" aria-labelledby={id}>
      <div className="adm-setting__head">
        <h2 id={id} className="adm-h2">
          {title}
        </h2>
        {aside}
        {help && <p>{help}</p>}
      </div>
      <div className="adm-setting__body">{children}</div>
    </section>
  );
}

/** Names on the left, values on the right, a line between the rows */
export function Rows({ children, amounts }: { children: ReactNode; amounts?: boolean }) {
  return <dl className={amounts ? 'adm-rows adm-rows--amounts' : 'adm-rows'}>{children}</dl>;
}

export function Row({
  label,
  children,
  testId,
}: {
  label: ReactNode;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <div>
      <dt>{label}</dt>
      <dd data-testid={testId}>{children}</dd>
    </div>
  );
}
