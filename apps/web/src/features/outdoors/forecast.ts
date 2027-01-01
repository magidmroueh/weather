import { z } from 'zod';
import type { LatLon } from './geo';
import { sunPosition } from './sun';

const HOUR = 3_600_000;
const SUNNY_SECONDS = 30 * 60;

const ResponseSchema = z.object({
  timezone: z.string(),
  hourly: z.object({
    time: z.array(z.number()),
    temperature_2m: z.array(z.number().nullable()),
    precipitation_probability: z.array(z.number().nullable()),
    sunshine_duration: z.array(z.number().nullable()),
  }),
});

export interface HourSlot {
  start: number;
  end: number;
  tempC: number;
  rainChance: number;
  sunshineSeconds: number;
}

export interface OutdoorForecast {
  timezone: string;
  /** The current hour and the 23 after it. */
  hours: HourSlot[];
}

export interface TimeWindow {
  start: number;
  end: number;
}

export async function fetchOutdoorForecast(at: LatLon): Promise<OutdoorForecast> {
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.searchParams.set('latitude', at.lat.toString());
  url.searchParams.set('longitude', at.lon.toString());
  url.searchParams.set('hourly', 'temperature_2m,precipitation_probability,sunshine_duration');
  url.searchParams.set('timezone', 'auto');
  url.searchParams.set('timeformat', 'unixtime');
  url.searchParams.set('forecast_days', '3');

  const res = await fetch(url);
  if (!res.ok) throw new Error(`Forecast fetch failed: ${res.status}`);
  const { timezone, hourly } = ResponseSchema.parse(await res.json());
  const now = Date.now();
  const hours = hourly.time
    .map((t, i) => ({
      // Open-Meteo reports sunshine and rain chance for the hour *before* each timestamp.
      start: t * 1000 - HOUR,
      end: t * 1000,
      tempC: hourly.temperature_2m[i] ?? 0,
      rainChance: hourly.precipitation_probability[i] ?? 0,
      sunshineSeconds: hourly.sunshine_duration[i] ?? 0,
    }))
    .filter((h) => h.end > now)
    .slice(0, 24);
  return { timezone, hours };
}

/** Unbroken sunny stretches over the next 24 hours, soonest first. */
export function sunnyWindows({ hours }: OutdoorForecast, now: number): TimeWindow[] {
  const windows: TimeWindow[] = [];
  for (const h of hours) {
    if (h.end <= now || h.sunshineSeconds < SUNNY_SECONDS) continue;
    const last = windows.at(-1);
    if (last && last.end === h.start) last.end = h.end;
    else windows.push({ start: Math.max(now, h.start), end: h.end });
  }
  return windows;
}

/** Picks the nicest daylight hour: dry first, then sunny, mild and soon. */
export function bestWalkHour({ hours }: OutdoorForecast, at: LatLon, now: number): HourSlot | null {
  let best: HourSlot | null = null;
  let bestScore = -Infinity;
  for (const h of hours) {
    if (h.end <= now || sunPosition((h.start + h.end) / 2, at).altitude < 0) continue;
    const score =
      h.sunshineSeconds / 3600 -
      h.rainChance / 40 -
      Math.abs(h.tempC - 18) / 12 -
      Math.max(0, h.start - now) / HOUR / 12;
    if (score > bestScore) {
      best = h;
      bestScore = score;
    }
  }
  return best;
}
