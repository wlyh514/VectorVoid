import { t } from '../i18n/index.ts';

/**
 * 1 simulation second (60 ticks) equals 1 in-game year.
 * Game speed controls the tick clock rate rather than scaling resource deltas.
 */
export function secondsToYears(simSec: number): number {
  return Math.max(0, simSec);
}

/** Convert a per-simulation-second rate into a per-in-game-year rate (1:1). */
export function ratePerYear(ratePerSimSec: number): number {
  return ratePerSimSec;
}

export function formatSpeedPerYear(speed: number): string {
  return `${Math.round(ratePerYear(speed))} km${t('time.per_year')}`;
}

/** Format an elapsed game timestamp (in years) for clocks, logs, and extraction summaries. */
export function formatYearClock(simSec: number): string {
  const yr = secondsToYears(simSec);
  if (yr >= 1000) {
    return t('time.year_short', { val: Math.floor(yr).toLocaleString('en-US') });
  }
  return t('time.year_short', { val: yr.toFixed(1) });
}

/** Format a duration (given in simulation seconds) as a concise year duration string. */
export function formatDurationYears(simSec: number): string {
  const yr = secondsToYears(simSec);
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
export function formatSignedPerYear(ratePerSimSec: number): string {
  const val = ratePerYear(ratePerSimSec);
  const rounded = Math.abs(val) < 0.05 ? 0 : val;
  return `${rounded >= 0 ? '+' : ''}${rounded.toFixed(1)}`;
}

/** Format a tick-clock game speed multiplier cleanly (e.g. 0.25, 0.5, 1, 2, 4). */
export function formatSpeedMultiplier(speed: number): string {
  const rounded = Math.round(speed * 100) / 100;
  if (Math.abs(rounded - Math.round(rounded)) < 1e-6) {
    return String(Math.round(rounded));
  }
  return String(rounded);
}
