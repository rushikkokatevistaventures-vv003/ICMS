export const APP_TIMEZONE = 'Asia/Kolkata';
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/**
 * Formats an instant as YYYY-MM-DD in Asia/Kolkata without relying on host OS locale.
 */
export function toIstDateString(date: Date): string {
  const shifted = new Date(date.getTime() + IST_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Returns the Monday-to-Sunday week boundaries (YYYY-MM-DD) in Asia/Kolkata
 * for the given UTC instant.
 */
export function getIstWeekRange(date: Date): { weekStartDate: string; weekEndDate: string } {
  const shifted = new Date(date.getTime() + IST_OFFSET_MS);
  const utcDay = shifted.getUTCDay(); // 0=Sun, 1=Mon, ...
  const diffToMonday = utcDay === 0 ? -6 : 1 - utcDay;

  const monday = new Date(
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate() + diffToMonday),
  );
  const sunday = new Date(monday.getTime() + 6 * 24 * 60 * 60 * 1000);

  return {
    weekStartDate: monday.toISOString().slice(0, 10),
    weekEndDate: sunday.toISOString().slice(0, 10),
  };
}

/**
 * Formats exact seconds into HH:MM:SS without any rounding.
 */
export function formatExactDuration(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const seconds = safeSeconds % 60;
  return [hours, minutes, seconds].map((n) => String(n).padStart(2, '0')).join(':');
}
