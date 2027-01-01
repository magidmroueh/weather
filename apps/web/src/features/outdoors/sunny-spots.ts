import { closestOnSegment, distance, isInside, toLatLon, type LatLon, type Point } from './geo';
import { sunnyWindows, type OutdoorForecast, type TimeWindow } from './forecast';
import {
  fetchSurroundings,
  greenAt,
  pointsInGreen,
  SHADOW_RADIUS_M,
  type Building,
  type NearbyPlaces,
  type Seat,
  type Street,
} from './osm';
import { sunPosition, type SunPosition } from './sun';

const MINUTE = 60_000;
const STEP = 15 * MINUTE;
const MIN_SUN = 30 * MINUTE;
const MIN_SUN_ALTITUDE = 2;
const SEATED_HEIGHT_M = 1;
const MAX_SPOTS = 3;

export type SpotKind = Seat['kind'] | 'open';

export interface SunnySpot {
  id: string;
  kind: SpotKind;
  name: string;
  at: LatLon;
  distanceM: number;
  sun: TimeWindow;
}

export type SunnySpotsResult =
  | { status: 'no-sun' }
  | { status: 'no-seats' }
  | { status: 'all-shaded' }
  | { status: 'ok'; spots: SunnySpot[] };

interface Candidate {
  id: string;
  kind: SpotKind;
  name?: string;
  at: Point;
}

const CANDIDATE_LIMITS: Record<SpotKind, number> = { bench: 12, cafe: 6, open: 4 };

function pickCandidates({ seats, greens }: NearbyPlaces): Candidate[] {
  const open = greens
    .filter((g) => g.open)
    .flatMap((g): Candidate[] => {
      const at = pointsInGreen(g, 900).sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y));
      // The middle of the list avoids the very edge nearest the user.
      const middle = at[Math.floor(at.length / 2)];
      return middle ? [{ id: g.id, kind: 'open', name: g.name, at: middle }] : [];
    });

  const all = [...seats, ...open].sort(
    (a, b) => Math.hypot(a.at.x, a.at.y) - Math.hypot(b.at.x, b.at.y),
  );
  const picked: Candidate[] = [];
  const counts: Record<SpotKind, number> = { bench: 0, cafe: 0, open: 0 };
  for (const c of all) {
    if (counts[c.kind] >= CANDIDATE_LIMITS[c.kind]) continue;
    if (picked.some((p) => p.kind === c.kind && distance(p.at, c.at) < 80)) continue;
    picked.push(c);
    counts[c.kind]++;
  }
  return picked;
}

/** Cafés are mapped inside their building; move them just outside the nearest wall. */
export function stepOutside(p: Point, buildings: Building[]): Point | null {
  const host = buildings.find((b) => isInside(p, b.rings));
  if (!host) return p;
  let nearest: Point | null = null;
  for (const ring of host.rings) {
    for (let i = 1; i < ring.length; i++) {
      const q = closestOnSegment(p, ring[i - 1]!, ring[i]!);
      if (!nearest || distance(p, q) < distance(p, nearest)) nearest = q;
    }
  }
  if (!nearest) return null;
  const d = distance(p, nearest) || 1;
  const out = {
    x: nearest.x + ((nearest.x - p.x) / d) * 2.5,
    y: nearest.y + ((nearest.y - p.y) / d) * 2.5,
  };
  return buildings.some((b) => isInside(out, b.rings)) ? null : out;
}

/** True when a building stands between the point and the sun. */
export function isShaded(p: Point, sun: SunPosition, buildings: Building[]): boolean {
  const dx = Math.sin(sun.azimuth);
  const dy = Math.cos(sun.azimuth);
  const rise = Math.tan((sun.altitude * Math.PI) / 180);
  for (const b of buildings) {
    const reach = (b.height - SEATED_HEIGHT_M) / rise;
    for (const ring of b.rings) {
      for (let i = 1; i < ring.length; i++) {
        const a = ring[i - 1]!;
        const ex = ring[i]!.x - a.x;
        const ey = ring[i]!.y - a.y;
        const det = ex * dy - ey * dx;
        if (Math.abs(det) < 1e-9) continue;
        const ax = a.x - p.x;
        const ay = a.y - p.y;
        const along = (ex * ay - ey * ax) / det; // metres towards the sun
        const t = (dx * ay - dy * ax) / det; // position on the wall
        if (along > 0 && along < reach && t >= 0 && t <= 1) return true;
      }
    }
  }
  return false;
}

/** Sunny stretches at a point within a sunny-weather window, to the nearest 15 minutes. */
export function sunAtPoint(
  p: Point,
  origin: LatLon,
  window: TimeWindow,
  buildings: Building[],
): TimeWindow[] {
  const near = buildings.filter(
    ({ bounds: b }) =>
      b.minX < p.x + SHADOW_RADIUS_M &&
      b.maxX > p.x - SHADOW_RADIUS_M &&
      b.minY < p.y + SHADOW_RADIUS_M &&
      b.maxY > p.y - SHADOW_RADIUS_M,
  );
  const runs: TimeWindow[] = [];
  let current: TimeWindow | null = null;
  let t = window.start;
  while (t < window.end) {
    const next = Math.min(window.end, (Math.floor(t / STEP) + 1) * STEP);
    const sun = sunPosition(t, origin);
    if (sun.altitude >= MIN_SUN_ALTITUDE && !isShaded(p, sun, near)) {
      if (current) current.end = next;
      else runs.push((current = { start: t, end: next }));
    } else {
      current = null;
    }
    t = next;
  }
  return runs.filter((r) => r.end - r.start >= MIN_SUN);
}

function nearestStreet(p: Point, streets: Street[]): string | null {
  let best: string | null = null;
  let bestDistance = 40;
  for (const s of streets) {
    for (let i = 1; i < s.line.length; i++) {
      const d = distance(p, closestOnSegment(p, s.line[i - 1]!, s.line[i]!));
      if (d < bestDistance) {
        best = s.name;
        bestDistance = d;
      }
    }
  }
  return best;
}

export async function findSunnySpots(
  places: NearbyPlaces,
  forecast: OutdoorForecast,
): Promise<SunnySpotsResult> {
  const { origin, greens } = places;
  const now = Date.now();
  const windows = sunnyWindows(forecast, now);
  if (!windows.length) return { status: 'no-sun' };

  const candidates = pickCandidates(places);
  if (!candidates.length) return { status: 'no-seats' };

  const { buildings, streets } = await fetchSurroundings(
    origin,
    candidates.map((c) => toLatLon(origin, c.at)),
  );

  const scored: { spot: SunnySpot; score: number }[] = [];
  for (const c of candidates) {
    const at = stepOutside(c.at, buildings);
    if (!at) continue;
    const distanceM = Math.hypot(at.x, at.y);
    const scoreOf = (w: TimeWindow) =>
      Math.min(w.end - w.start, 180 * MINUTE) / MINUTE - ((w.start - now) / MINUTE) * 0.7;
    const sun = windows
      .flatMap((w) => sunAtPoint(at, origin, w, buildings))
      .sort((a, b) => scoreOf(b) - scoreOf(a))[0];
    if (!sun) continue;

    let name = c.name;
    if (!name) {
      const place = greenAt(at, greens)?.name;
      const street = place ? null : nearestStreet(at, streets);
      name = place ? `Bench in ${place}` : street ? `Bench by ${street}` : 'A bench nearby';
    }
    scored.push({
      spot: { id: c.id, kind: c.kind, name, at: toLatLon(origin, at), distanceM, sun },
      score: scoreOf(sun) - distanceM / 10,
    });
  }
  scored.sort((a, b) => b.score - a.score);

  const spots: SunnySpot[] = [];
  for (const { spot } of scored) {
    if (spots.length === MAX_SPOTS) break;
    if (!spots.some((s) => s.name === spot.name)) spots.push(spot);
  }
  return spots.length ? { status: 'ok', spots } : { status: 'all-shaded' };
}
