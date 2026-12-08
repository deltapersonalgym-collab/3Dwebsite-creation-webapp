/** 営業カレンダーの描画（HTML の文字列）。日付は日本時間で数える */

export interface CalendarOptions {
  /** 基準の日（この日を含む月から表示する） */
  today: Date;
  months: number;
  closedWeekdays: 'sat_sun' | 'sun' | 'none';
  /** そのほかの休業日（YYYY-MM-DD） */
  holidays: string[];
  title: string;
  note?: string;
  /** 事業情報の営業時間（1.1.0 から） */
  hours?: string | null;
}

const WEEK = ['日', '月', '火', '水', '木', '金', '土'];

export const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

/** 日本時間の年・月（0始まり）・日 */
function tokyoDate(d: Date) {
  const t = new Date(d.getTime() + 9 * 3600_000);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth(), d: t.getUTCDate() };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** 設定の「そのほかの休業日」を読む（形の違う行は無視する） */
export function parseHolidays(text: unknown): string[] {
  if (typeof text !== 'string') return [];
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^\d{4}-\d{2}-\d{2}$/.test(l));
}

export function isClosed(
  y: number,
  m: number,
  d: number,
  opts: Pick<CalendarOptions, 'closedWeekdays' | 'holidays'>,
) {
  const wd = new Date(Date.UTC(y, m, d)).getUTCDay();
  if (opts.closedWeekdays === 'sat_sun' && (wd === 0 || wd === 6)) return true;
  if (opts.closedWeekdays === 'sun' && wd === 0) return true;
  return opts.holidays.includes(`${y}-${pad(m + 1)}-${pad(d)}`);
}

function monthTable(
  y: number,
  m: number,
  today: { y: number; m: number; d: number },
  opts: CalendarOptions,
) {
  const first = new Date(Date.UTC(y, m, 1)).getUTCDay();
  const days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const cells: string[] = [];
  for (let i = 0; i < first; i++) cells.push('<td></td>');
  for (let d = 1; d <= days; d++) {
    const closed = isClosed(y, m, d, opts);
    const isToday = y === today.y && m === today.m && d === today.d;
    cells.push(
      `<td class="${closed ? 'closed' : 'open'}${isToday ? ' today' : ''}"${
        isToday ? ' aria-current="date"' : ''
      }><span>${d}</span>${closed ? '<small>休</small>' : ''}</td>`,
    );
  }
  while (cells.length % 7 !== 0) cells.push('<td></td>');
  const rows: string[] = [];
  for (let i = 0; i < cells.length; i += 7) rows.push(`<tr>${cells.slice(i, i + 7).join('')}</tr>`);
  return `<table><caption>${y}年${m + 1}月</caption><thead><tr>${WEEK.map(
    (w) => `<th scope="col">${w}</th>`,
  ).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

/** カレンダーの本文（見出し・月ごとの表・凡例・注記） */
export function renderCalendar(opts: CalendarOptions): string {
  const today = tokyoDate(opts.today);
  const months = Math.min(3, Math.max(1, Math.round(opts.months) || 1));
  const tables: string[] = [];
  for (let i = 0; i < months; i++) {
    const mm = today.m + i;
    tables.push(monthTable(today.y + Math.floor(mm / 12), mm % 12, today, opts));
  }
  return [
    `<h2>${escapeHtml(opts.title)}</h2>`,
    `<div class="months">${tables.join('')}</div>`,
    `<p class="legend"><span class="key closed">休</span> 休業日</p>`,
    opts.hours ? `<p class="hours">営業時間：${escapeHtml(opts.hours)}</p>` : '',
    opts.note ? `<p class="note">${escapeHtml(opts.note)}</p>` : '',
  ].join('');
}
