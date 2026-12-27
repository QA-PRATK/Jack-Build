/** Business dates are calendar days in India (Asia/Kolkata). */
export const IST = 'Asia/Kolkata';

/** 'YYYY-MM-DD' → the instant that day starts in IST. */
export const istStart = (day: string): Date => new Date(`${day}T00:00:00+05:30`);
export const istEnd = (day: string): Date => new Date(`${day}T23:59:59.999+05:30`);

/** An instant → its IST calendar day as 'YYYY-MM-DD'. */
export const istDay = (d: Date | string = new Date()): string =>
  new Date(d).toLocaleDateString('en-CA', { timeZone: IST });

/** Indian financial year, April to March: 2026-27 */
export const financialYear = (d = new Date()): string => {
  const y = d.getFullYear();
  const start = d.getMonth() >= 3 ? y : y - 1;
  return `${start}-${String(start + 1).slice(2)}`;
};
