/**
 * What the list of logins shows for a browser: names from a fixed list, never text from the request header. Newer
 * browsers pretend to be older ones, so the order matters.
 */
const BROWSERS: [RegExp, string][] = [
  [/\bEdg(e|A|iOS)?\//, 'Microsoft Edge'],
  [/\b(OPR|OPT|Opera)\//, 'Opera'],
  [/\bSamsungBrowser\//, 'Samsung Internet'],
  [/\b(Firefox|FxiOS)\//, 'Firefox'],
  [/\b(Chrome|HeadlessChrome|CriOS)\//, 'Chrome'],
  [/\bSafari\//, 'Safari'],
];
const SYSTEMS: [RegExp, string][] = [
  [/\biPhone\b/, 'iPhone'],
  [/\biPad\b/, 'iPad'],
  [/\bAndroid\b/, 'Android'],
  [/\bWindows\b/, 'Windows'],
  [/\bCrOS\b/, 'ChromeOS'],
  [/\bMacintosh\b/, 'Mac'],
  [/\bLinux\b/, 'Linux'],
];

const find = (list: [RegExp, string][], text: string) => list.find(([re]) => re.test(text))?.[1];

/** null for what is not recognised */
export function deviceName(userAgent: string | null): {
  browser: string | null;
  system: string | null;
} {
  const ua = userAgent ?? '';
  return { browser: find(BROWSERS, ua) ?? null, system: find(SYSTEMS, ua) ?? null };
}
