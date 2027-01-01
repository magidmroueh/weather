import { z } from 'zod';
import { distance, toLatLon, toLocal, type LatLon, type Point } from './geo';
import { greenAt, pointsInGreen, type GreenArea, type NearbyPlaces } from './osm';

const TARGET_M = 3000;
const MAX_M = 5500;
/** Streets are never straight lines; typical walking detour factor. */
const DETOUR = 1.3;
const MAX_ROUTES = 3;
/** A route this green is good enough to stop looking. */
const GREEN_ENOUGH = 0.4;

const RouteSchema = z.object({
  routes: z
    .array(
      z.object({
        distance: z.number(),
        duration: z.number(),
        geometry: z.object({ coordinates: z.array(z.tuple([z.number(), z.number()])) }),
      }),
    )
    .min(1),
});

export interface Walk {
  distanceM: number;
  durationMin: number;
  /** Green areas the route really goes through, in walking order. */
  through: string[];
  path: Point[];
  greens: GreenArea[];
  start: LatLon;
  stops: LatLon[];
}

/** Points every ~25 m along a line. */
function alongLine(line: Point[], step = 25): Point[] {
  const out: Point[] = [];
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!;
    const b = line[i]!;
    const n = Math.max(1, Math.round(distance(a, b) / step));
    for (let k = 0; k < n; k++) {
      out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
    }
  }
  return out;
}

/** Ranks loops home → a → b → home by how green they are and how close to 3 km. */
export function rankLoops(greens: GreenArea[]): [Point, Point][] {
  const home = { x: 0, y: 0 };
  const stops = greens
    .flatMap((g) => {
      const inReach = pointsInGreen(g, 1300).filter((p) => Math.hypot(p.x, p.y) > 250);
      const stride = Math.max(1, Math.ceil(inReach.length / 5));
      return inReach.filter((_, i) => i % stride === 0);
    })
    .sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y))
    .slice(0, 60);

  const loops: { loop: [Point, Point]; score: number }[] = [];
  for (let i = 0; i < stops.length; i++) {
    for (let j = i + 1; j < stops.length; j++) {
      const a = stops[i]!;
      const b = stops[j]!;
      const length = distance(home, a) + distance(a, b) + distance(b, home);
      if (length * DETOUR > MAX_M) continue;
      const samples = alongLine([home, a, b, home], 100);
      const green = samples.filter((p) => greenAt(p, greens)).length / samples.length;
      // Thin triangles mean walking back the way you came.
      const roundness = Math.min(1, (Math.abs(a.x * b.y - a.y * b.x) / 2 / length ** 2) * 25);
      loops.push({
        loop: [a, b],
        score: green * 4 + roundness * 0.6 - Math.abs(length * DETOUR - TARGET_M) / 3000,
      });
    }
  }
  return loops.sort((x, y) => y.score - x.score).map((l) => l.loop);
}

async function routeOnFoot(points: LatLon[]) {
  const coords = points.map((p) => `${p.lon.toFixed(5)},${p.lat.toFixed(5)}`).join(';');
  const res = await fetch(
    `https://routing.openstreetmap.de/routed-foot/route/v1/foot/${coords}?overview=full&geometries=geojson`,
    { signal: AbortSignal.timeout(15_000) },
  );
  if (!res.ok) throw new Error(`Walking route failed: ${res.status}`);
  return RouteSchema.parse(await res.json()).routes[0]!;
}

/** The best loops that differ from each other by at least one stop. */
function distinctLoops(loops: [Point, Point][]): [Point, Point][] {
  const picked: [Point, Point][] = [];
  for (const [a, b] of loops) {
    if (picked.length === MAX_ROUTES) break;
    const known = (p: Point, loop: [Point, Point]) => loop.some((q) => distance(p, q) < 250);
    if (!picked.some((loop) => known(a, loop) && known(b, loop))) picked.push([a, b]);
  }
  return picked;
}

/** Routes a few promising loops on real paths and keeps the greenest. */
export async function suggestWalk({ origin, greens }: NearbyPlaces): Promise<Walk | null> {
  let best: { walk: Walk; green: number } | null = null;
  let lastError: unknown;
  let routed = 0;
  const loops = distinctLoops(rankLoops(greens));
  for (const [i, loop] of loops.entries()) {
    // The public router asks for at most one request per second.
    if (i > 0) await new Promise((r) => setTimeout(r, 1100));

    const stops = loop.map((p) => toLatLon(origin, p));
    let route;
    try {
      route = await routeOnFoot([origin, ...stops, origin]);
      routed++;
    } catch (err) {
      lastError = err;
      continue;
    }
    // Rivers and railways can turn a short loop into a very long one.
    if (route.distance > MAX_M) continue;

    const path = route.geometry.coordinates.map(([lon, lat]) => toLocal(origin, { lat, lon }));
    const samples = alongLine(path);
    const counts = new Map<string, number>();
    for (const p of samples) {
      const name = greenAt(p, greens)?.name;
      if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    const perSample = route.distance / samples.length;
    const through = [...counts].filter(([, n]) => n * perSample >= 75).map(([name]) => name);
    if (!through.length) continue;

    const green = [...counts.values()].reduce((sum, n) => sum + n, 0) / samples.length;
    if (!best || green > best.green) {
      best = {
        green,
        walk: {
          distanceM: route.distance,
          durationMin: Math.round(route.duration / 60),
          through,
          path,
          greens,
          start: origin,
          stops,
        },
      };
    }
    if (green >= GREEN_ENOUGH) break;
  }
  if (loops.length && !routed) throw lastError;
  return best?.walk ?? null;
}
