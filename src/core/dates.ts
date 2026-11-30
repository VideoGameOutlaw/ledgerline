/**
 * Serial dates in the 1900 system, including its inherited quirk: serial 60 is the
 * day 1900-02-29, which never existed. Serials 1..59 are one lower than a true day
 * count from 1899-12-30, serials from 61 equal it, and serial 0 reads 1900-01-00.
 */
export interface Ymd { y: number; m: number; d: number }

const DAY = 86400000;
const EPOCH = Date.UTC(1899, 11, 30);

export const MAX_SERIAL = 2958465;

/** Civil date to serial; months and days overflow the way DATE() documents. */
export function dateSerial(y: number, m: number, d: number): number {
  const total = y * 12 + (m - 1);
  const t = new Date(0);
  t.setUTCFullYear(Math.floor(total / 12), ((total % 12) + 12) % 12, 1);
  const first = Math.round((t.getTime() - EPOCH) / DAY);
  const firstSerial = first < 61 ? first - 1 : first;
  return firstSerial + d - 1;
}

export function serialYmd(serial: number): Ymd {
  const n = Math.floor(serial);
  if (n === 0) return { y: 1900, m: 1, d: 0 };
  if (n === 60) return { y: 1900, m: 2, d: 29 };
  const t = new Date(EPOCH + (n < 60 ? n + 1 : n) * DAY);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

/** 0 = Sunday. The phantom day shifts January and February 1900 by one weekday, as it does in the original. */
export const weekday0 = (serial: number): number => (((Math.floor(serial) - 1) % 7) + 7) % 7;

export const isLeap = (y: number): boolean => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
export function daysInMonth(y: number, m: number): number {
  if (m === 2) return isLeap(y) || y === 1900 ? 29 : 28;
  return m === 4 || m === 6 || m === 9 || m === 11 ? 30 : 31;
}

export interface Hms { h: number; mi: number; s: number }
/** Clock time rounded to the nearest second. */
export function serialHms(serial: number): Hms {
  const secs = Math.round((serial - Math.floor(serial)) * 86400) % 86400;
  return { h: Math.floor(secs / 3600), mi: Math.floor(secs / 60) % 60, s: secs % 60 };
}

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function validYmd(y: number, m: number, d: number): boolean {
  return y >= 1900 && y <= 9999 && m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
}
