'use client';

import { useT } from '@/i18n/client';
import { Row, Rows } from './Settings';

/**
 * 拡張の設定の入力欄（manifest の settings の項目から作る）。
 * secret の項目は値を表示せず、保存済みなら「変えるときだけ入力」とする。
 */
export interface ExtensionSettingField {
  key: string;
  label: string;
  type: 'text' | 'textarea' | 'number' | 'boolean' | 'select' | 'url' | 'secret';
  required?: boolean;
  help?: string;
  default?: string | number | boolean;
  options?: { value: string; label: string }[];
  maxLength?: number;
  min?: number;
  max?: number;
  /** secret の項目に値が保存されているか */
  configured?: boolean;
}

export type ExtensionSettingValue = string | number | boolean | null;
export type ExtensionSettingValues = Record<string, ExtensionSettingValue>;

/** 設定の初期値（保存済みの値、なければ既定値。secret は空） */
export function initialSettingValues(
  fields: ExtensionSettingField[],
  saved: Record<string, unknown> = {},
): ExtensionSettingValues {
  const out: ExtensionSettingValues = {};
  for (const f of fields) {
    if (f.type === 'secret') {
      out[f.key] = '';
      continue;
    }
    const v = saved[f.key] ?? f.default;
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') out[f.key] = v;
    else out[f.key] = f.type === 'boolean' ? false : '';
  }
  return out;
}

export function ExtensionSettingsFields({
  fields,
  values,
  onChange,
  errors = {},
  idPrefix,
}: {
  fields: ExtensionSettingField[];
  values: ExtensionSettingValues;
  onChange: (next: ExtensionSettingValues) => void;
  errors?: Record<string, string>;
  idPrefix: string;
}) {
  const t = useT();
  if (fields.length === 0) return <p className="adm-muted">{t('extend.settingsFields.empty')}</p>;
  const set = (key: string, v: ExtensionSettingValue) => onChange({ ...values, [key]: v });
  return (
    <div className="adm-stack">
      {fields.map((f) => {
        const id = `${idPrefix}-${f.key}`;
        const v = values[f.key];
        const err = errors[f.key];
        const describedBy = [f.help ? `${id}-help` : '', err ? `${id}-err` : '']
          .filter(Boolean)
          .join(' ');
        const extra = (
          <>
            {f.help && (
              <span id={`${id}-help`} className="adm-sub">
                {f.help}
              </span>
            )}
            {err && (
              <span id={`${id}-err`} className="adm-field__error" role="alert">
                {err}
              </span>
            )}
          </>
        );
        if (f.type === 'boolean')
          return (
            <div key={f.key}>
              <label className="adm-check">
                <input
                  type="checkbox"
                  checked={v === true}
                  aria-describedby={describedBy || undefined}
                  onChange={(e) => set(f.key, e.target.checked)}
                />
                <span>{f.label}</span>
              </label>
              {extra}
            </div>
          );
        const label = (
          <label htmlFor={id}>
            {f.label}
            {f.required ? t('extend.settingsFields.required') : ''}
          </label>
        );
        if (f.type === 'select')
          return (
            <div key={f.key} className="adm-field">
              {label}
              <select
                id={id}
                value={v === null || v === undefined ? '' : String(v)}
                aria-invalid={!!err || undefined}
                aria-describedby={describedBy || undefined}
                onChange={(e) => set(f.key, e.target.value)}
              >
                <option value="">{t('extend.settingsFields.choose')}</option>
                {f.options?.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
              {extra}
            </div>
          );
        if (f.type === 'textarea')
          return (
            <div key={f.key} className="adm-field">
              {label}
              <textarea
                id={id}
                value={v === null || v === undefined ? '' : String(v)}
                maxLength={f.maxLength}
                rows={4}
                aria-invalid={!!err || undefined}
                aria-describedby={describedBy || undefined}
                onChange={(e) => set(f.key, e.target.value)}
              />
              {extra}
            </div>
          );
        return (
          <div key={f.key} className="adm-field">
            {label}
            <input
              id={id}
              type={
                f.type === 'number'
                  ? 'number'
                  : f.type === 'url'
                    ? 'url'
                    : f.type === 'secret'
                      ? 'password'
                      : 'text'
              }
              autoComplete={f.type === 'secret' ? 'off' : undefined}
              placeholder={
                f.type === 'secret' && f.configured
                  ? t('extend.settingsFields.secretSaved')
                  : undefined
              }
              value={v === null || v === undefined ? '' : String(v)}
              maxLength={f.maxLength}
              min={f.min}
              max={f.max}
              aria-invalid={!!err || undefined}
              aria-describedby={describedBy || undefined}
              onChange={(e) =>
                set(
                  f.key,
                  f.type === 'number' && e.target.value !== ''
                    ? Number(e.target.value)
                    : e.target.value,
                )
              }
            />
            {extra}
          </div>
        );
      })}
    </div>
  );
}

/** The saved settings, for people who cannot change them */
export function ExtensionSettingsList({
  fields,
  values,
}: {
  fields: ExtensionSettingField[];
  values: ExtensionSettingValues;
}) {
  const t = useT();
  if (fields.length === 0) return <p className="adm-muted">{t('extend.settingsFields.empty')}</p>;
  const text = (f: ExtensionSettingField) => {
    const v = values[f.key];
    if (f.type === 'secret') return f.configured && t('extend.settingsFields.saved');
    if (f.type === 'boolean') return t(`extend.settingsFields.${v === true ? 'on' : 'off'}`);
    return f.options?.find((o) => o.value === String(v))?.label ?? String(v ?? '');
  };
  return (
    <Rows>
      {fields.map((f) => (
        <Row key={f.key} label={f.label}>
          <span className="adm-lines">
            {text(f) || <span className="adm-muted">{t('extend.settingsFields.notSet')}</span>}
          </span>
        </Row>
      ))}
    </Rows>
  );
}

/** 送る値：空の secret は送らない（今の値を保つ）、空の数値は送らない */
export function settingsForSubmit(
  fields: ExtensionSettingField[],
  values: ExtensionSettingValues,
): ExtensionSettingValues {
  const out: ExtensionSettingValues = {};
  for (const f of fields) {
    const v = values[f.key];
    if (v === undefined || v === null) continue;
    if (v === '' && (f.type === 'secret' || f.type === 'number')) continue;
    out[f.key] = v;
  }
  return out;
}
