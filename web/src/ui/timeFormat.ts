import { t } from '../i18n/index.ts';

function safeYps(yearsPerSecond: number): number {
  return Number.isFinite(yearsPerSecond) && yearsPerSecond > 0 ? yearsPerSecond : 1.0;
}

/** Convert simulation seconds into in-game years. */
export function secondsToYears(sec: number, yearsPerSecond: number): number {
  return Math.max(0, sec) * safeYps(yearsPerSecond);
}

/** Convert a per-second rate into a per-year rate. */
export function ratePerYear(ratePerSec: number, yearsPerSecond: number): number {
  return ratePerSec / safeYps(yearsPerSecond);
}

/** Format an elapsed game timestamp (in years) for clocks, logs, and victory summaries. */
export function formatYearClock(sec: number, yearsPerSecond: number): string {
  const yr = secondsToYears(sec, yearsPerSecond);
  if (yr >= 1000) {
    return t('time.year_short', { val: Math.floor(yr).toLocaleString('en-US') });
  }
  return t('time.year_short', { val: yr.toFixed(1) });
}

/** Format a duration (given in simulation seconds) as a concise year duration string. */
export function formatDurationYears(sec: number, yearsPerSecond: number): string {
  const yr = secondsToYears(sec, yearsPerSecond);
  if (yr < 0.1) {
    return t('time.year_short', { val: '<0.1' });
  }
  if (yr < 10) {
    return t('time.year_short', { val: yr.toFixed(1) });
  }
  if (yr < 1000) {
    return t('time.year_short', { val: String(Math.round(yr)) });
  }
  return t('time.year_short', { val: `${(yr / 1000).toFixed(1)}k` });
}

/** Format a signed rate per year. */
export function formatSignedPerYear(ratePerSec: number, yearsPerSecond: number): string {
  const val = ratePerYear(ratePerSec, yearsPerSecond);
  const rounded = Math.abs(val) < 0.05 ? 0 : val;
  return `${rounded >= 0 ? '+' : ''}${rounded.toFixed(1)}`;
}
