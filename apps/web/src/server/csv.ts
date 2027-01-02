/**
 * A cell of a CSV file for a spreadsheet program. Text that a program would run as a formula gets an apostrophe in
 * front: `=`, `+`, `-`, `@` (in Japanese input also full-width) and control characters in front of them. Cells with a
 * separator are quoted, `;` included, which Excel uses in many countries.
 */
export function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@＝＋－＠\t\r\n]/.test(s)) s = `'${s}`;
  return /[",;\t\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
