/** The report of the `doctor` commands. It is for the operator, so it is in Japanese, and it never contains a secret. */

/** error: the app must not run like this. warn: it works, but something should be changed */
export type CheckLevel = 'ok' | 'info' | 'warn' | 'error';
export interface Check {
  level: CheckLevel;
  name: string;
  detail: string;
}
export interface DoctorReport {
  sections: { title: string; checks: Check[] }[];
  /** No check has the level `error` */
  ok: boolean;
}
export type Add = (level: CheckLevel, name: string, detail: string) => void;

export function newReport() {
  const sections: DoctorReport['sections'] = [];
  return {
    section(title: string): Add {
      const checks: Check[] = [];
      sections.push({ title, checks });
      return (level, name, detail) => checks.push({ level, name, detail });
    },
    /** Sections of another report, in their order */
    include: (report: DoctorReport) => void sections.push(...report.sections),
    finish: (): DoctorReport => ({
      sections,
      ok: sections.every((s) => s.checks.every((c) => c.level !== 'error')),
    }),
  };
}

const LABELS: Record<CheckLevel, string> = {
  ok: '  OK  ',
  info: ' 情報 ',
  warn: ' 注意 ',
  error: ' 問題 ',
};

export function formatReport(report: DoctorReport, title: string): string {
  const count = (level: CheckLevel) =>
    report.sections.flatMap((s) => s.checks).filter((c) => c.level === level).length;
  const lines = [title];
  for (const { title, checks } of report.sections) {
    lines.push('', title);
    for (const c of checks) lines.push(`  [${LABELS[c.level]}] ${c.name}：${c.detail}`);
  }
  const warnings = count('warn') > 0 ? `注意が ${count('warn')} 件あります。` : '';
  lines.push(
    '',
    report.ok
      ? `結果：問題はありません。${warnings}`
      : `結果：直す必要のある問題が ${count('error')} 件あります。${warnings}`,
  );
  return lines.join('\n');
}
