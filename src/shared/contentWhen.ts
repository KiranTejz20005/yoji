/** "today, 4:00 PM", "tomorrow, 9:30 AM" or a date, in the user's language. */
export function whenText(ms: number, now = Date.now()): string {
  const day = (x: number) => new Date(x).setHours(0, 0, 0, 0);
  const diff = Math.round((day(ms) - day(now)) / 86400e3);
  const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(ms);
  if (Math.abs(diff) <= 1) return `${new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }).format(diff, 'day')}, ${time}`;
  return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(ms);
}
