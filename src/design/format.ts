import de from '@/i18n/de';
const dayFmt = new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const dateTimeFmt = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
const num = (digits: number) => new Intl.NumberFormat('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const nf0 = num(0);
const nf1 = num(1);
const nf2 = num(2);

/** 'YYYY-MM-DD' (local day key) -> "Do., 23. Okt. 2026". Parsed as a local date so no timezone shift. */
export function formatDayHeading(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return dayFmt.format(new Date(y, m - 1, d));
}

export const formatDateTime = (iso: string) => dateTimeFmt.format(new Date(iso));

/** Signed slider value with German decimal comma; exposure uses 2 decimals (EV), others integers. Uses a real minus sign. */
export function formatSigned(value: number, decimals: 0 | 1 | 2 = 0): string {
  const v = Math.abs(value) < 0.5 * 10 ** -decimals ? 0 : value;
  const s = (decimals === 2 ? nf2 : decimals === 1 ? nf1 : nf0).format(Math.abs(v));
  return v > 0 ? `+${s}` : v < 0 ? `−${s}` : s;
}

/** Spoken form for VoiceOver ("plus 0,3"). */
export const spokenSigned = (value: number, decimals: 0 | 1 | 2 = 0) =>
  formatSigned(value, decimals).replace('+', 'plus ').replace('−', 'minus ');

export const formatNumber = (v: number, digits = 1) => num(digits).format(v);

/** "vor 12 s", "vor 3 min", "vor 2 Std." (strings in de.ts) for a past epoch ms. */
export function formatAgo(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  return s < 60 ? de.common.ago.seconds(s) : s < 3600 ? de.common.ago.minutes(Math.round(s / 60)) : de.common.ago.hours(Math.round(s / 3600));
}
