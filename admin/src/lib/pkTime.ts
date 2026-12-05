// Campus events run on Pakistan time (UTC+5, no daylight saving), whatever zone the
// admin's browser is in. These helpers turn the form's date/time strings into instants
// and back, and print instants as Pakistan time.

export const PK_TIME_ZONE = 'Asia/Karachi';
const PK_OFFSET_MS = 5 * 60 * 60 * 1000;

/** "2026-12-10" + "13:00" in Pakistan time → ISO instant ("2026-12-10T08:00:00.000Z"). */
export const pkToIso = (date: string, time: string): string => {
    const d = new Date(`${date}T${time}:00+05:00`);
    if (Number.isNaN(d.getTime())) throw new Error('Pick a valid date and time.');
    return d.toISOString();
};

/** ISO instant → { date: "yyyy-mm-dd", time: "HH:mm" } as the clock reads in Pakistan. */
export const isoToPk = (iso: string): { date: string; time: string } => {
    // Shift by +5h and read the UTC fields: no dependence on the browser's zone.
    const shifted = new Date(new Date(iso).getTime() + PK_OFFSET_MS).toISOString();
    return { date: shifted.slice(0, 10), time: shifted.slice(11, 16) };
};

/** "Wed, 10 Dec 2026" in Pakistan time. */
export const formatPkDate = (iso: string): string =>
    new Date(iso).toLocaleDateString('en-GB', { timeZone: PK_TIME_ZONE, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

/** "1:00 PM" in Pakistan time. */
export const formatPkTime = (iso: string): string =>
    new Date(iso).toLocaleTimeString('en-GB', { timeZone: PK_TIME_ZONE, hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase();

/** "10 Dec 2026, 1:05 PM" in Pakistan time. */
export const formatPkDateTime = (iso: string): string => `${formatPkDate(iso).replace(/^\w+, /, '')}, ${formatPkTime(iso)}`;

/** "1:00 PM – 3:00 PM PKT"; the end date is added when the window crosses midnight. */
export const formatPkWindow = (startsAt: string, endsAt: string): string => {
    const sameDay = isoToPk(startsAt).date === isoToPk(endsAt).date;
    const end = sameDay ? formatPkTime(endsAt) : formatPkDateTime(endsAt);
    return `${formatPkTime(startsAt)} – ${end} PKT`;
};

/** True while `now` is inside the event window (grace period not included). */
export const isWithinWindow = (startsAt: string, endsAt: string, now: Date = new Date()): boolean => {
    const t = now.getTime();
    return t >= new Date(startsAt).getTime() && t <= new Date(endsAt).getTime();
};
