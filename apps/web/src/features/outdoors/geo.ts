export interface LatLon {
  lat: number;
  lon: number;
}

/** Metres east (x) and north (y) of an origin. Accurate enough within a few km. */
export interface Point {
  x: number;
  y: number;
}

export type Ring = Point[];

const M_PER_DEG_LAT = 111_320;

export function toLocal(origin: LatLon, p: LatLon): Point {
  return {
    x: (p.lon - origin.lon) * M_PER_DEG_LAT * Math.cos((origin.lat * Math.PI) / 180),
    y: (p.lat - origin.lat) * M_PER_DEG_LAT,
  };
}

export function toLatLon(origin: LatLon, p: Point): LatLon {
  return {
    lat: origin.lat + p.y / M_PER_DEG_LAT,
    lon: origin.lon + p.x / (M_PER_DEG_LAT * Math.cos((origin.lat * Math.PI) / 180)),
  };
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Even-odd test across all rings, so inner rings count as holes. */
export function isInside(p: Point, rings: Ring[]): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i]!;
      const b = ring[j]!;
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) {
        inside = !inside;
      }
    }
  }
  return inside;
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function boundsOf(points: Point[]): Bounds {
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const p of points) {
    b.minX = Math.min(b.minX, p.x);
    b.minY = Math.min(b.minY, p.y);
    b.maxX = Math.max(b.maxX, p.x);
    b.maxY = Math.max(b.maxY, p.y);
  }
  return b;
}

export function closestOnSegment(p: Point, a: Point, b: Point): Point {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return a;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return { x: a.x + t * dx, y: a.y + t * dy };
}

/** Joins the separate ways of an OSM multipolygon end-to-end into closed rings. */
export function assembleRings(ways: Point[][]): Ring[] {
  const near = (a: Point, b: Point) => distance(a, b) < 0.5;
  const pending = ways.filter((w) => w.length > 1).map((w) => [...w]);
  const rings: Ring[] = [];
  while (pending.length) {
    const ring = pending.pop()!;
    while (!near(ring[0]!, ring.at(-1)!)) {
      const end = ring.at(-1)!;
      const next = pending.findIndex((w) => near(w[0]!, end) || near(w.at(-1)!, end));
      if (next === -1) break;
      const way = pending.splice(next, 1)[0]!;
      if (!near(way[0]!, end)) way.reverse();
      ring.push(...way.slice(1));
    }
    if (ring.length > 3 && near(ring[0]!, ring.at(-1)!)) rings.push(ring);
  }
  return rings;
}
