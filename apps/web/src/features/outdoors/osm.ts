import { z } from 'zod';
import {
  assembleRings,
  boundsOf,
  isInside,
  toLocal,
  type Bounds,
  type LatLon,
  type Point,
  type Ring,
} from './geo';

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

const SEAT_RADIUS_M = 900;
const GREEN_RADIUS_M = 1600;
/** Far enough to catch long winter shadows without downloading the whole city. */
export const SHADOW_RADIUS_M = 180;

const LatLonSchema = z.object({ lat: z.number(), lon: z.number() });
const ElementSchema = z.object({
  type: z.enum(['node', 'way', 'relation']),
  id: z.number(),
  lat: z.number().optional(),
  lon: z.number().optional(),
  center: LatLonSchema.optional(),
  tags: z.record(z.string()).default({}),
  geometry: z.array(LatLonSchema).optional(),
  members: z.array(z.object({ geometry: z.array(LatLonSchema).optional() })).optional(),
});
const ResponseSchema = z.object({
  elements: z.array(ElementSchema),
  remark: z.string().optional(),
});
type Element = z.infer<typeof ElementSchema>;

export interface Seat {
  id: string;
  kind: 'bench' | 'cafe';
  name?: string;
  at: Point;
}

export interface GreenArea {
  id: string;
  name: string;
  /** Gardens may be all flowerbeds, so only open parks count as somewhere to sit. */
  open: boolean;
  rings: Ring[];
  bounds: Bounds;
}

export interface Building {
  height: number;
  rings: Ring[];
  bounds: Bounds;
}

export interface Street {
  name: string;
  line: Point[];
}

export interface NearbyPlaces {
  origin: LatLon;
  seats: Seat[];
  greens: GreenArea[];
}

async function overpass(query: string): Promise<Element[]> {
  let lastError: unknown;
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        body: new URLSearchParams({ data: query }),
        signal: AbortSignal.timeout(25_000),
      });
      if (!res.ok) throw new Error(`Map data fetch failed: ${res.status}`);
      const { elements, remark } = ResponseSchema.parse(await res.json());
      // Overpass reports timeouts as a 200 with a remark and partial data.
      if (remark && /error/i.test(remark)) throw new Error(`Map data incomplete: ${remark}`);
      return elements;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

function ringsOf(el: Element, origin: LatLon): Ring[] {
  const ways = el.geometry
    ? [el.geometry]
    : (el.members ?? []).flatMap((m) => (m.geometry ? [m.geometry] : []));
  return assembleRings(ways.map((w) => w.map((p) => toLocal(origin, p))));
}

export async function fetchNearbyPlaces(origin: LatLon): Promise<NearbyPlaces> {
  const seatsNear = `(around:${SEAT_RADIUS_M},${origin.lat},${origin.lon})`;
  const greenNear = `(around:${GREEN_RADIUS_M},${origin.lat},${origin.lon})`;
  const isPublic = '["access"!~"^(private|no|customers|permit)$"]';
  // Nature reserves and forests as relations can span whole regions, so ways only.
  const elements = await overpass(`[out:json][timeout:20];
node["amenity"="bench"]["covered"!="yes"]["indoor"!="yes"]${isPublic}${seatsNear}->.benches;
nwr["amenity"~"^(cafe|restaurant|pub|ice_cream)$"]["outdoor_seating"]["outdoor_seating"!="no"]["name"]${seatsNear}->.cafes;
.benches out 500;
.cafes out center 200;
(
  way["leisure"~"^(park|garden|common|nature_reserve)$"]["name"]${isPublic}${greenNear};
  relation["leisure"~"^(park|garden|common)$"]["name"]${isPublic}${greenNear};
  way["landuse"~"^(recreation_ground|village_green|forest)$"]["name"]${isPublic}${greenNear};
  way["natural"~"^(beach|wood)$"]["name"]${isPublic}${greenNear};
);
out tags geom;`);

  const seats: Seat[] = [];
  const greens: GreenArea[] = [];
  for (const el of elements) {
    const id = `${el.type}/${el.id}`;
    const { amenity, name, leisure, landuse, natural } = el.tags;
    if (amenity) {
      const at =
        el.center ??
        (el.lat !== undefined && el.lon !== undefined ? { lat: el.lat, lon: el.lon } : null);
      if (!at) continue;
      const kind = amenity === 'bench' ? 'bench' : 'cafe';
      seats.push({ id, kind, name: kind === 'cafe' ? name : undefined, at: toLocal(origin, at) });
    } else if (name) {
      const rings = ringsOf(el, origin);
      if (!rings.length) continue;
      greens.push({
        id,
        name,
        open:
          leisure === 'park' ||
          leisure === 'common' ||
          landuse === 'village_green' ||
          landuse === 'recreation_ground' ||
          natural === 'beach',
        rings,
        bounds: boundsOf(rings.flat()),
      });
    }
  }
  return { origin, seats, greens };
}

function buildingHeight(tags: Record<string, string>): number {
  const height = parseFloat(tags['height'] ?? '');
  if (height > 0) return height;
  const levels = parseFloat(tags['building:levels'] ?? '');
  if (levels > 0) return levels * 3.2 + 1.5;
  return 8; // untagged: assume a two-storey building
}

export async function fetchSurroundings(
  origin: LatLon,
  points: LatLon[],
): Promise<{ buildings: Building[]; streets: Street[] }> {
  const around = (radius: number, p: LatLon) =>
    `(around:${radius},${p.lat.toFixed(5)},${p.lon.toFixed(5)})`;
  const elements = await overpass(`[out:json][timeout:20];
(
${points
  .map(
    (p) => `way["building"]["building"!="roof"]${around(SHADOW_RADIUS_M, p)};
relation["building"]${around(SHADOW_RADIUS_M, p)};
way["highway"]["name"]${around(40, p)};`,
  )
  .join('\n')}
);
out tags geom;`);

  const buildings: Building[] = [];
  const streets: Street[] = [];
  for (const el of elements) {
    if (el.tags['building']) {
      const rings = ringsOf(el, origin);
      if (!rings.length) continue;
      buildings.push({ height: buildingHeight(el.tags), rings, bounds: boundsOf(rings.flat()) });
    } else if (el.tags['name'] && el.geometry) {
      streets.push({
        name: el.tags['name'],
        line: el.geometry.map((p) => toLocal(origin, p)),
      });
    }
  }
  return { buildings, streets };
}

/** The smallest named green area containing a point. */
export function greenAt(p: Point, greens: GreenArea[]): GreenArea | null {
  let found: GreenArea | null = null;
  let foundSize = Infinity;
  for (const g of greens) {
    const { minX, minY, maxX, maxY } = g.bounds;
    if (p.x < minX || p.x > maxX || p.y < minY || p.y > maxY) continue;
    const size = (maxX - minX) * (maxY - minY);
    if (size < foundSize && isInside(p, g.rings)) {
      found = g;
      foundSize = size;
    }
  }
  return found;
}

/** Evenly spread points inside an area, limited to `reach` metres from the origin. */
export function pointsInGreen(g: GreenArea, reach: number, steps = 6): Point[] {
  const minX = Math.max(g.bounds.minX, -reach);
  const maxX = Math.min(g.bounds.maxX, reach);
  const minY = Math.max(g.bounds.minY, -reach);
  const maxY = Math.min(g.bounds.maxY, reach);
  const points: Point[] = [];
  for (let i = 0; i < steps; i++) {
    for (let j = 0; j < steps; j++) {
      const p = {
        x: minX + ((i + 0.5) / steps) * (maxX - minX),
        y: minY + ((j + 0.5) / steps) * (maxY - minY),
      };
      if (Math.hypot(p.x, p.y) <= reach && isInside(p, g.rings)) points.push(p);
    }
  }
  return points;
}
