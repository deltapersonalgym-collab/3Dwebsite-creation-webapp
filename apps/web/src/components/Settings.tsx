'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';

/**
 * A part of a settings page: what it is about on the left, its controls on the right. On narrow screens one below the
 * other.
 */
export function SettingsSection({
  id,
  title,
  help,
  aside,
  takesFocus,
  list,
  testId,
  children,
}: {
  /** Where links to this part lead */
  id?: string;
  title: string;
  help?: ReactNode;
  /** A state next to the heading */
  aside?: ReactNode;
  /**
   * The section has just replaced the one with the button that was pressed. Its heading takes the focus, otherwise
   * people who use a keyboard or a screen reader would start over at the top of the page.
   */
  takesFocus?: boolean;
  /** A table with several columns, which needs the whole width sooner than fields do */
  list?: boolean;
  testId?: string;
  children: ReactNode;
}) {
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (takesFocus) heading.current?.focus();
  }, [takesFocus]);
  return (
    <section
      id={id}
      className={list ? 'adm-setting adm-setting--list' : 'adm-setting'}
      aria-labelledby={headingId}
      data-testid={testId}
    >
      <div className="adm-setting__head">
        <h2 id={headingId} ref={heading} tabIndex={takesFocus ? -1 : undefined} className="adm-h2">
          {title}
        </h2>
        {aside}
        {help && (typeof help === 'string' ? <p>{help}</p> : help)}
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
