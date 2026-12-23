/**
 * Who runs voxigon, and whom it hands data to. Both come from the settings of the deployment (LEGAL_*),
 * because the public legal pages must name the company and the services that are really in use.
 */
export const PROCESSOR_ROLES = [
  'hosting',
  'database',
  'storage',
  'mail',
  'payments',
  'ai',
] as const;
export type ProcessorRole = (typeof PROCESSOR_ROLES)[number];

const isRole = (role: string): role is ProcessorRole =>
  (PROCESSOR_ROLES as readonly string[]).includes(role);

/** "hosting=Example Cloud, Inc. (US); mail=…": one company per role. */
export function parseProcessors(text = ''): {
  processors: Partial<Record<ProcessorRole, string>>;
  problems: string[];
} {
  const processors: Partial<Record<ProcessorRole, string>> = {};
  const problems: string[] = [];
  for (const part of text.split(';').map((p) => p.trim())) {
    if (!part) continue;
    const [, role = '', name = ''] = /^([^=]*)=(.*)$/.exec(part) ?? [];
    const key = role.trim();
    if (!isRole(key))
      problems.push(`「${part}」の役割は ${PROCESSOR_ROLES.join('・')} のどれかにしてください`);
    else if (!name.trim()) problems.push(`${key} の事業者の名前がありません`);
    else if (processors[key]) problems.push(`${key} が2回あります`);
    else processors[key] = name.trim();
  }
  return { processors, problems };
}

export interface LegalSettings {
  LEGAL_SELLER?: string;
  LEGAL_REPRESENTATIVE?: string;
  LEGAL_ADDRESS?: string;
  LEGAL_PHONE?: string;
  LEGAL_EMAIL?: string;
  LEGAL_PROCESSORS?: string;
  AI_DRIVER?: string;
}

/** The kinds of companies that get data from this deployment. Without AI there is none for it */
export const processorRoles = (settings: Pick<LegalSettings, 'AI_DRIVER'>) =>
  PROCESSOR_ROLES.filter((role) => role !== 'ai' || settings.AI_DRIVER !== 'none');

/** What a public deployment still has to fill in before its legal pages are true. */
export function legalProblems(settings: LegalSettings): string[] {
  const required = {
    LEGAL_SELLER: '販売業者の名前',
    LEGAL_REPRESENTATIVE: '代表者の名前',
    LEGAL_ADDRESS: '所在地',
    LEGAL_PHONE: '電話番号',
    LEGAL_EMAIL: '問い合わせのメールアドレス',
  } as const;
  const problems = Object.entries(required)
    .filter(([key]) => !settings[key as keyof typeof required])
    .map(([key, what]) => `${key} が未設定です（${what}。/legal・/terms・/privacy に表示します）`);
  const { processors, problems: wrong } = parseProcessors(settings.LEGAL_PROCESSORS);
  problems.push(...wrong.map((p) => `LEGAL_PROCESSORS：${p}`));
  // "<会社名>" of the example file. The value is shown to the public as it is
  for (const [key, value] of Object.entries(settings))
    if (key.startsWith('LEGAL_') && /<[^>]*>/.test(String(value ?? '')))
      problems.push(`${key} に見本の <…> が残っています`);
  const missing = processorRoles(settings).filter((role) => !processors[role]);
  if (missing.length > 0)
    problems.push(
      `LEGAL_PROCESSORS に ${missing.join('・')} の事業者がありません（/privacy に委託先として表示します）`,
    );
  return problems;
}
