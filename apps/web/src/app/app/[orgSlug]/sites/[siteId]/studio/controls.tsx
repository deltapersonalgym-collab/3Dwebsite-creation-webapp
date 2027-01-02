'use client';

import type { Theme } from '@mirai/site-schema';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { Icon, type IconName } from '@/components/Icon';
import { useT } from '@/i18n/client';
import { digitsOf, hexToHsv, hsvToHex, readHex, readNumber, round, type Hsv } from './numbers';
import { Popover } from '@/components/Popover';

/**
 * The controls of the inspector: a label on the left, the value on the right, no save button.
 *
 * Each reports every step with `done: false` and the last one with `done: true`. The canvas follows
 * every step, and the whole gesture becomes one revision.
 */
export type OnChange<T> = (value: T, done: boolean) => void;

interface Common {
  label: string;
  disabled?: boolean;
  /** Set when there is a value of its own. Goes back to the one that applies without it. */
  onReset?: () => void;
  /** One line below the control. */
  hint?: string;
}

/* ---- layout ---- */

export function Group({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="vx-group" aria-labelledby={id}>
      <header>
        <h3 id={id}>{title}</h3>
        {action}
      </header>
      {children}
    </section>
  );
}

/** A group that stays closed until it is needed. */
export function Fold({
  title,
  open,
  children,
}: {
  title: string;
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <details className="vx-group vx-fold" open={open}>
      <summary>
        <span>{title}</span>
        <Icon name="chevronDown" size={14} />
      </summary>
      {children}
    </details>
  );
}

function Reset({ label, run }: { label: string; run: () => void }) {
  const t = useT();
  const text = t('inspector.resetDevice', { label });
  return (
    <button type="button" className="vx-field__reset" aria-label={text} title={text} onClick={run}>
      <Icon name="reset" size={12} />
    </button>
  );
}

function Row({
  id,
  label,
  disabled,
  onReset,
  hint,
  error,
  stacked,
  labelProps,
  children,
}: Common & {
  id?: string;
  error?: string | null;
  /** The label goes above instead of beside. */
  stacked?: boolean;
  labelProps?: Record<string, unknown>;
  children: ReactNode;
}) {
  return (
    <div className="vx-field" data-stacked={stacked || undefined} data-own={!!onReset || undefined}>
      <span className="vx-field__name">
        <label htmlFor={id} {...labelProps}>
          {label}
        </label>
        {onReset && !disabled && <Reset label={label} run={onReset} />}
      </span>
      <div className="vx-field__value">{children}</div>
      {error ? (
        <p className="vx-field__note" role="alert" data-tone="error">
          {error}
        </p>
      ) : (
        hint && <p className="vx-field__note">{hint}</p>
      )}
    </div>
  );
}

/* ---- numbers ---- */

interface NumberProps extends Common {
  value: number | undefined;
  onChange: OnChange<number>;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  /** Shown while there is no value of its own. */
  placeholder?: number | string;
}

const STEP_PX = 3;

/** Drag, arrow keys and typing for one number. The field and its label share it. */
function useNumber({ value, placeholder, onChange, min, max, step = 1, disabled }: NumberProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const digits = Math.min(3, digitsOf(step));
  const fit = (n: number) =>
    Math.min(max ?? Infinity, Math.max(min ?? -Infinity, round(n, Math.max(digits, 2))));
  const start = value ?? (typeof placeholder === 'number' ? placeholder : 0);
  const speed = (e: { shiftKey: boolean; altKey: boolean }) =>
    e.shiftKey ? 10 : e.altKey ? 0.1 : 1;

  const leave = () => {
    if (draft === null) return onChange(start, true);
    const n = readNumber(draft);
    setDraft(null);
    if (n !== null && (value === undefined || fit(n) !== value)) onChange(fit(n), true);
  };
  const input = {
    value: draft ?? (value === undefined ? '' : String(round(value, Math.max(digits, 2)))),
    placeholder: placeholder === undefined ? undefined : String(placeholder),
    disabled,
    onChange: (e: { target: { value: string } }) => setDraft(e.target.value),
    onFocus: (e: { currentTarget: HTMLInputElement }) => e.currentTarget.select(),
    onBlur: () => {
      if (draft !== null) leave();
    },
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
      // Digits are composed as well. Until then Enter and the arrows belong to the input method
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter') {
        leave();
        e.currentTarget.select();
      } else if (e.key === 'Escape' && draft !== null) {
        e.stopPropagation();
        setDraft(null);
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const from = (draft !== null && readNumber(draft)) || start;
        setDraft(null);
        onChange(fit(from + (e.key === 'ArrowUp' ? 1 : -1) * step * speed(e)), false);
      }
    },
  };

  const drag = useRef<{ x: number; from: number; last: number; moved: boolean } | null>(null);
  const scrub = {
    'data-scrub': disabled ? undefined : '',
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      // A finger on a label scrolls the panel
      if (disabled || e.button !== 0 || e.pointerType === 'touch') return;
      drag.current = { x: e.clientX, from: start, last: start, moved: false };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
      const d = drag.current;
      if (!d) return;
      const dx = e.clientX - d.x;
      if (!d.moved && Math.abs(dx) < STEP_PX) return;
      d.moved = true;
      const n = fit(d.from + Math.trunc(dx / STEP_PX) * step * speed(e));
      if (n === d.last) return;
      d.last = n;
      onChange(n, false);
    },
    onPointerUp: () => {
      const d = drag.current;
      drag.current = null;
      if (d?.moved && d.last !== d.from) onChange(d.last, true);
    },
    onPointerCancel: () => {
      drag.current = null;
    },
    // A drag must not also focus the field
    onClick: (e: { preventDefault(): void }) => {
      if (disabled) e.preventDefault();
    },
  };
  return { input, scrub, start, fit };
}

function NumberInput({
  id,
  name,
  unit,
  min,
  max,
  now,
  input,
}: {
  id: string;
  /** For a field without a visible label. */
  name?: string;
  unit?: string;
  min?: number;
  max?: number;
  now: number;
  input: ReturnType<typeof useNumber>['input'];
}) {
  return (
    <span className="vx-num">
      <input
        id={id}
        type="text"
        inputMode="decimal"
        role="spinbutton"
        autoComplete="off"
        spellCheck={false}
        aria-label={name}
        aria-valuenow={now}
        aria-valuemin={min}
        aria-valuemax={max}
        {...input}
      />
      {unit && <span aria-hidden="true">{unit}</span>}
    </span>
  );
}

/** A number whose place says what it is. The area around it can be dragged. */
export function BareNumber({ className = '', ...props }: NumberProps & { className?: string }) {
  const id = useId();
  const n = useNumber(props);
  return (
    <div
      className={`vx-bare ${className}`}
      title={props.label}
      data-own={props.value !== undefined || undefined}
      {...n.scrub}
      onPointerDown={(e) => e.target === e.currentTarget && n.scrub.onPointerDown(e)}
    >
      <NumberInput id={id} {...props} name={props.label} now={n.start} input={n.input} />
      {props.onReset && !props.disabled && <Reset label={props.label} run={props.onReset} />}
    </div>
  );
}

export function NumberField(props: NumberProps) {
  const id = useId();
  const n = useNumber(props);
  return (
    <Row {...props} id={id} labelProps={n.scrub}>
      <NumberInput id={id} {...props} now={n.start} input={n.input} />
    </Row>
  );
}

/** A number with a slider: for values people choose by eye. */
export function SliderField(props: NumberProps & { min: number; max: number }) {
  const id = useId();
  const n = useNumber(props);
  const { min, max, step = 1, disabled, onChange } = props;
  const last = useRef(n.start);
  const share = ((n.start - min) / (max - min)) * 100;
  return (
    <Row {...props} id={id} labelProps={n.scrub}>
      <div className="vx-slider">
        {/* The number field next to it is the way in for the keyboard and for screen readers */}
        <input
          type="range"
          aria-hidden="true"
          tabIndex={-1}
          min={min}
          max={max}
          step={step}
          value={n.start}
          disabled={disabled}
          style={{ '--share': `${Math.max(0, Math.min(100, share))}%` } as React.CSSProperties}
          onChange={(e) => {
            last.current = Number(e.target.value);
            onChange(last.current, false);
          }}
          onPointerUp={() => onChange(last.current, true)}
          onPointerDown={() => (last.current = n.start)}
        />
        <NumberInput id={id} {...props} now={n.start} input={n.input} />
      </div>
    </Row>
  );
}

/** Two to three numbers side by side, such as a position. */
export function VectorField({
  label,
  axes,
  disabled,
  onReset,
}: Common & {
  axes: (Omit<NumberProps, 'disabled'> & { axis?: 'x' | 'y' | 'z' })[];
}) {
  return (
    <div className="vx-field" role="group" aria-label={label} data-own={!!onReset || undefined}>
      <span className="vx-field__name">
        <span>{label}</span>
        {onReset && !disabled && <Reset label={label} run={onReset} />}
      </span>
      <div className="vx-field__value vx-vector" data-count={axes.length}>
        {axes.map((a) => (
          <Axis key={a.label} {...a} disabled={disabled} group={label} />
        ))}
      </div>
    </div>
  );
}
function Axis({ group, axis, ...props }: NumberProps & { group: string; axis?: 'x' | 'y' | 'z' }) {
  const id = useId();
  const n = useNumber(props);
  return (
    <span className="vx-axis" data-axis={axis}>
      <label htmlFor={id} aria-label={`${group} ${props.label}`} {...n.scrub}>
        {props.label}
      </label>
      <NumberInput id={id} {...props} now={n.start} input={n.input} />
    </span>
  );
}

/* ---- text ---- */

export function TextField({
  value,
  onChange,
  multiline,
  rows = 2,
  required,
  maxLength,
  placeholder,
  stacked = true,
  check,
  type = 'text',
  ...row
}: Common & {
  value: string;
  onChange: OnChange<string>;
  multiline?: boolean;
  /** Lines of an empty text area. It grows with its text. */
  rows?: number;
  /** Cannot be left empty. */
  required?: boolean;
  maxLength?: number;
  placeholder?: string;
  stacked?: boolean;
  /** Says what is wrong with a value, or null. Nothing wrong is ever saved. */
  check?: (v: string) => string | null;
  type?: 'text' | 'url' | 'email' | 'tel';
}) {
  const t = useT();
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const composing = useRef(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const shown = draft ?? value;
  const wrong = (v: string) =>
    required && !v.trim() ? t('inspector.requiredText') : (check?.(v) ?? null);
  const error = draft === null ? null : wrong(draft);

  const write = (v: string, done: boolean) => {
    setDraft(done ? null : v);
    // Unfinished conversion of Japanese or Korean input is not text yet
    if (!composing.current && !wrong(v)) onChange(v, done);
  };
  const leave = () => {
    if (draft === null) return;
    const v = draft;
    setDraft(null);
    if (!wrong(v)) onChange(v, true);
  };
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [shown]);

  const common = {
    id,
    value: shown,
    disabled: row.disabled,
    maxLength,
    placeholder,
    'aria-invalid': error ? true : undefined,
    'aria-required': required || undefined,
    onChange: (e: { target: { value: string } }) => write(e.target.value, false),
    onBlur: leave,
    onCompositionStart: () => (composing.current = true),
    onCompositionEnd: (e: { currentTarget: { value: string } }) => {
      composing.current = false;
      write(e.currentTarget.value, false);
    },
    onKeyDown: (e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter' && (!multiline || e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        leave();
      }
    },
  };
  return (
    <Row {...row} id={id} stacked={stacked} error={error}>
      {multiline ? (
        <textarea ref={area} className="vx-text" rows={rows} {...common} />
      ) : (
        <input className="vx-text" type={type} {...common} />
      )}
    </Row>
  );
}

/* ---- choices ---- */

export interface Option<T extends string> {
  value: T;
  label: string;
  icon?: IconName;
}

export function SelectField<T extends string>({
  value,
  options,
  onChange,
  ...row
}: Common & { value: T; options: Option<T>[]; onChange: (v: T) => void }) {
  const id = useId();
  return (
    <Row {...row} id={id}>
      <select
        id={id}
        className="vx-select"
        value={value}
        disabled={row.disabled}
        onChange={(e) => onChange(e.target.value as T)}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Row>
  );
}

/** Few choices, all visible. With icons the labels go into tooltips. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
  bare,
  stacked,
  onReset,
  className = '',
}: {
  label: string;
  value: T | undefined;
  options: Option<T>[];
  onChange: (v: T) => void;
  disabled?: boolean;
  /** Without the row around it. */
  bare?: boolean;
  /** The label goes above. Three words have no room beside one. */
  stacked?: boolean;
  onReset?: () => void;
  className?: string;
}) {
  const at = options.findIndex((o) => o.value === value);
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    const next = (Math.max(0, at) + step + options.length) % options.length;
    onChange(options[next]!.value);
    e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
  };
  const group = (
    <div
      className={`vx-seg ${className}`}
      role="radiogroup"
      aria-label={label}
      onKeyDown={keys}
      data-icons={options.every((o) => o.icon) || undefined}
    >
      {options.map((o, i) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          aria-label={o.icon ? o.label : undefined}
          title={o.icon ? o.label : undefined}
          tabIndex={i === Math.max(0, at) ? 0 : -1}
          disabled={disabled}
          onClick={() => o.value !== value && onChange(o.value)}
        >
          {o.icon ? <Icon name={o.icon} size={16} /> : o.label}
        </button>
      ))}
    </div>
  );
  return bare ? (
    group
  ) : (
    <Row label={label} disabled={disabled} stacked={stacked} onReset={onReset}>
      {group}
    </Row>
  );
}

/** A choice between looks. The picture says more than the word, and the word is there as well. */
export function Swatches<T extends string>({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string; src?: string }[];
  disabled?: boolean;
  onChange: (value: T) => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  const at = options.findIndex((o) => o.value === value);
  const step = (e: KeyboardEvent) => {
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!by) return;
    e.preventDefault();
    e.stopPropagation();
    const next = (at + by + options.length) % options.length;
    onChange(options[next]!.value);
    row.current?.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
  };
  return (
    <div ref={row} className="vx-swatches" role="radiogroup" aria-label={label} onKeyDown={step}>
      {options.map((o, i) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={i === at}
          tabIndex={i === Math.max(0, at) ? 0 : -1}
          disabled={disabled}
          onClick={() => i !== at && onChange(o.value)}
        >
          {o.src ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={o.src} alt="" width={64} height={64} loading="lazy" />
          ) : (
            <span className="vx-swatches__none" />
          )}
          <span className="vx-swatches__name">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

export function SwitchField({
  value,
  onChange,
  ...row
}: Common & { value: boolean; onChange: (v: boolean) => void }) {
  const id = useId();
  return (
    <Row {...row} id={id}>
      <button
        id={id}
        type="button"
        role="switch"
        className="vx-switch"
        aria-checked={value}
        disabled={row.disabled}
        onClick={() => onChange(!value)}
      />
    </Row>
  );
}

/* ---- color ---- */

interface EyeDropperWindow {
  EyeDropper?: new () => { open(): Promise<{ sRGBHex: string }> };
}

export function ColorField({
  value,
  onChange,
  onClear,
  palette,
  ...row
}: Common & {
  /** Undefined: the color comes from elsewhere. */
  value: string | undefined;
  onChange: OnChange<string>;
  /** Back to the color it takes from elsewhere. */
  onClear?: () => void;
  /** Colors of the site, offered first. */
  palette?: string[];
}) {
  const t = useT();
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const leave = () => {
    if (draft === null) return;
    const hex = readHex(draft);
    setDraft(null);
    if (hex && hex !== value) onChange(hex, true);
  };
  const close = useCallback(() => setOpen(false), []);
  return (
    <Row {...row} id={id}>
      <div className="vx-color">
        <button
          ref={button}
          type="button"
          className="vx-color__swatch"
          aria-label={t('inspector.color.choose', { label: row.label })}
          aria-expanded={open}
          disabled={row.disabled}
          data-empty={value === undefined || undefined}
          style={value ? { background: value } : undefined}
          onClick={() => setOpen((v) => !v)}
        />
        <input
          id={id}
          type="text"
          spellCheck={false}
          autoComplete="off"
          maxLength={9}
          disabled={row.disabled}
          placeholder={t('inspector.color.auto')}
          value={draft ?? value ?? ''}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={leave}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === 'Enter') leave();
            if (e.key === 'Escape' && draft !== null) {
              e.stopPropagation();
              setDraft(null);
            }
          }}
        />
        {onClear && value !== undefined && !row.disabled && (
          <button
            type="button"
            className="vx-iconbtn vx-iconbtn--s"
            aria-label={t('inspector.color.clear', { label: row.label })}
            title={t('inspector.color.auto')}
            onClick={onClear}
          >
            <Icon name="close" size={12} />
          </button>
        )}
      </div>
      {open && (
        <Popover anchor={button} onClose={close} side="left" label={row.label}>
          <ColorPicker value={value ?? '#808080'} palette={palette} onChange={onChange} />
        </Popover>
      )}
    </Row>
  );
}

function ColorPicker({
  value,
  palette = [],
  onChange,
}: {
  value: string;
  palette?: string[];
  onChange: OnChange<string>;
}) {
  const t = useT();
  // Black and grey have no hue of their own. Keeping it here stops the handles from jumping
  const [hsv, setHsv] = useState<Hsv>(() => hexToHsv(value));
  const last = useRef(value);
  useEffect(() => {
    if (value === last.current) return;
    last.current = value;
    setHsv(hexToHsv(value));
  }, [value]);
  const set = (next: Hsv, done: boolean) => {
    setHsv(next);
    last.current = hsvToHex(next);
    onChange(last.current, done);
  };
  const area = useRef<HTMLDivElement>(null);
  const down = useRef(false);
  const at = (e: ReactPointerEvent, done: boolean) => {
    const r = area.current!.getBoundingClientRect();
    const s = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    const v = 1 - Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
    set({ ...hsv, s, v }, done);
  };
  const Dropper =
    typeof window === 'undefined' ? undefined : (window as EyeDropperWindow).EyeDropper;
  return (
    <div className="vx-picker">
      <div
        ref={area}
        className="vx-picker__area"
        role="slider"
        tabIndex={0}
        aria-label={t('inspector.color.area')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(hsv.s * 100)}
        aria-valuetext={t('inspector.color.areaValue', {
          saturation: Math.round(hsv.s * 100),
          brightness: Math.round(hsv.v * 100),
        })}
        style={{ background: `hsl(${hsv.h} 100% 50%)` }}
        onPointerDown={(e) => {
          down.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          at(e, false);
        }}
        onPointerMove={(e) => down.current && at(e, false)}
        onPointerUp={(e) => {
          if (down.current) at(e, true);
          down.current = false;
        }}
        onKeyDown={(e) => {
          const d = e.shiftKey ? 0.1 : 0.01;
          const m = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, d], ArrowDown: [0, -d] }[
            e.key
          ];
          if (!m) return;
          e.preventDefault();
          const clamp = (x: number) => Math.max(0, Math.min(1, x));
          set({ ...hsv, s: clamp(hsv.s + m[0]!), v: clamp(hsv.v + m[1]!) }, false);
        }}
      >
        <i
          style={{
            left: `${hsv.s * 100}%`,
            top: `${(1 - hsv.v) * 100}%`,
            background: hsvToHex(hsv),
          }}
        />
      </div>
      <div className="vx-picker__row">
        <input
          type="range"
          className="vx-picker__hue"
          aria-label={t('inspector.color.hue')}
          min={0}
          max={360}
          value={Math.round(hsv.h)}
          onChange={(e) => set({ ...hsv, h: Number(e.target.value) }, false)}
          onPointerUp={() => set(hsv, true)}
        />
        {Dropper && (
          <button
            type="button"
            className="vx-iconbtn"
            aria-label={t('inspector.color.pick')}
            title={t('inspector.color.pick')}
            onClick={() =>
              void new Dropper()
                .open()
                .then((r) => {
                  const hex = readHex(r.sRGBHex);
                  if (hex) set(hexToHsv(hex), true);
                })
                // Closed without choosing
                .catch(() => {})
            }
          >
            <Icon name="dropper" size={16} />
          </button>
        )}
      </div>
      {palette.length > 0 && (
        <div className="vx-picker__palette" role="group" aria-label={t('inspector.color.site')}>
          {[...new Set(palette.map((c) => c.toLowerCase()))].map((c) => (
            <button
              key={c}
              type="button"
              aria-label={c}
              title={c}
              aria-pressed={c === value.toLowerCase()}
              style={{ background: c }}
              onClick={() => set(hexToHsv(c), true)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** The colors a site already uses. */
export const paletteOf = (theme: Theme): string[] => Object.values(theme.colors);
