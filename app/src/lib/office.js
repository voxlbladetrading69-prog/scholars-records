import { WEEKDAY_NAMES, formatClock } from './format.js';

/*
 * Live office status shared by the landing page and the User dashboard.
 * `info` needs { timeZone, officeHours: { schedule }, closures: [{ startDate, endDate, fullDay }] }.
 */

/** Weekday (0-6), minutes since midnight and YYYY-MM-DD for "now" in the office's time zone. */
export function officeNow(timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date()).map((p) => [p.type, p.value]));
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday);
  return { weekday, minutes: Number(parts.hour) * 60 + Number(parts.minute), date: `${parts.year}-${parts.month}-${parts.day}` };
}

const toMinutes = (time) => { const [h, m] = time.split(':').map(Number); return h * 60 + m; };
const addDays = (date, n) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const closedAllDay = (closures, date) => closures.some((c) => c.fullDay && c.startDate <= date && c.endDate >= date);

/** "Open now. Closes at 12:00 PM for lunch." or "Closed now. Opens Monday at 8:00 AM." Full-day closures count. */
export function openStatus(info) {
  const { weekday, minutes, date } = officeNow(info.timeZone);
  const schedule = info.officeHours.schedule;
  const today = closedAllDay(info.closures, date) ? [] : (schedule[weekday] || []);
  const current = today.find(([open, close]) => minutes >= toMinutes(open) && minutes < toMinutes(close));
  if (current) {
    const later = today.find(([open]) => toMinutes(open) >= toMinutes(current[1]));
    return { open: true, text: `Open now. Closes at ${formatClock(current[1])}${later ? ' for lunch' : ''}.` };
  }
  const laterToday = today.find(([open]) => toMinutes(open) > minutes);
  if (laterToday) return { open: false, text: `Closed now. Opens at ${formatClock(laterToday[0])}.` };
  for (let n = 1; n <= 14; n += 1) {
    const day = (weekday + n) % 7;
    const sessions = schedule[day];
    if (sessions?.length && !closedAllDay(info.closures, addDays(date, n))) {
      return { open: false, text: `Closed now. Opens ${n === 1 ? 'tomorrow' : WEEKDAY_NAMES[day]} at ${formatClock(sessions[0][0])}.` };
    }
  }
  return { open: false, text: 'Closed now.' };
}

