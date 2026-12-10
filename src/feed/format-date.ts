function pad(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

/**
 * Formats a Date as "YYYY-MM-DD HH:mm" in the local time zone (24-hour clock,
 * zero padded, seconds truncated, no zone suffix). Local getters are used on
 * purpose instead of Intl / toLocale*, so the result never depends on the
 * process locale. The year is padded to at least 4 digits; larger years are
 * printed as is. An Invalid Date yields an empty string instead of throwing.
 */
export function formatDateTime(date: Date): string {
  if (Number.isNaN(date.getTime())) return '';
  const day = `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1, 2)}-${pad(date.getDate(), 2)}`;
  return `${day} ${pad(date.getHours(), 2)}:${pad(date.getMinutes(), 2)}`;
}
