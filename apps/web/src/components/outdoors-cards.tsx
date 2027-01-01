import type { ReactNode } from 'react';
import type { Location, Units } from '@weather/shared';
import { Button } from '~/components/ui/button';
import { Chip } from '~/components/ui/chip';
import { MaskIcon } from '~/components/ui/mask-icon';
import { Skeleton } from '~/components/loading-skeleton';
import { bestWalkHour, type OutdoorForecast, type TimeWindow } from '~/features/outdoors/forecast';
import { boundsOf, type LatLon } from '~/features/outdoors/geo';
import type { SpotKind, SunnySpot, SunnySpotsResult } from '~/features/outdoors/sunny-spots';
import { useOutdoors } from '~/features/outdoors/use-outdoors';
import type { Walk } from '~/features/outdoors/walk';
import { petIconUrl } from '~/lib/assets';
import { formatDistance, formatTemp } from '~/lib/format';

const linkClass =
  'rounded-sm font-display text-[14px] font-semibold text-[var(--ink)] underline decoration-[var(--color-primary-400)] decoration-2 underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]';

export function OutdoorsCards({ location, units }: { location: Location; units: Units }) {
  const { at, places, forecast, spots, walk } = useOutdoors(location);

  return (
    <>
      <OutdoorCard eyebrow="Nearby" title="Sit in the sun">
        {spots.data && forecast.data ? (
          <SunnySpots result={spots.data} timezone={forecast.data.timezone} units={units} />
        ) : places.isError || forecast.isError || spots.isError ? (
          <LoadError
            message="Couldn't look for sunny spots right now."
            onRetry={() => {
              if (places.isError) places.refetch();
              if (forecast.isError) forecast.refetch();
              if (spots.isError) spots.refetch();
            }}
          />
        ) : (
          <Loading label="Finding sunny spots" />
        )}
      </OutdoorCard>

      <OutdoorCard eyebrow="Nearby" title="A nice walk">
        {walk.data !== undefined ? (
          <WalkSuggestion walk={walk.data} forecast={forecast.data} at={at} units={units} />
        ) : places.isError || walk.isError ? (
          <LoadError
            message="Couldn't plan a walk right now."
            onRetry={() => (places.isError ? places.refetch() : walk.refetch())}
          />
        ) : (
          <Loading label="Planning a walk" />
        )}
      </OutdoorCard>

      <p className="m-0 px-2 text-center font-sans text-[12px] text-[var(--ink-soft)]">
        Places and paths ©{' '}
        <a
          href="https://www.openstreetmap.org/copyright"
          target="_blank"
          rel="noreferrer"
          className="underline"
        >
          OpenStreetMap contributors
        </a>
      </p>
    </>
  );
}

function OutdoorCard({
  eyebrow,
  title,
  children,
}: {
  eyebrow: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section
      className="rounded-[28px] border border-[var(--hairline)] bg-[var(--surface)] p-[18px_20px_20px] shadow-[var(--shadow-md)]"
      aria-label={title}
    >
      <p className="m-0 mb-1 font-sans text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--ink-mute)]">
        {eyebrow}
      </p>
      <h2 className="m-0 mb-3 font-display text-[20px] font-bold tracking-[-0.005em] text-[var(--ink)]">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Message({ children }: { children: ReactNode }) {
  return (
    <p className="m-0 font-sans text-[14px] leading-[1.5] text-[var(--ink-soft)]">{children}</p>
  );
}

function Loading({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="space-y-3">
      <Skeleton className="h-5 w-3/4" />
      <Skeleton className="h-5 w-2/3" />
      <Skeleton className="h-5 w-1/2" />
    </div>
  );
}

function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <>
      <Message>{message}</Message>
      <Button size="sm" onClick={onRetry} className="mt-3">
        Try again
      </Button>
    </>
  );
}

const NO_SPOTS: Record<Exclude<SunnySpotsResult['status'], 'ok'>, string> = {
  'no-sun': 'No real sunshine in the next 24 hours. Check back tomorrow.',
  'no-seats': 'No benches, terraces or parks are mapped within walking distance.',
  'all-shaded': 'The sun will be out, but nearby buildings shade every seat we found.',
};

const SPOT_DETAIL: Record<SpotKind, string> = {
  bench: '',
  cafe: 'Outdoor tables · ',
  open: 'Open park · ',
};

function SunnySpots({
  result,
  timezone,
  units,
}: {
  result: SunnySpotsResult;
  timezone: string;
  units: Units;
}) {
  // A cached answer can outlive the sunshine it describes.
  const spots = result.status === 'ok' ? result.spots.filter((s) => s.sun.end > Date.now()) : [];
  if (result.status !== 'ok') return <Message>{NO_SPOTS[result.status]}</Message>;
  if (!spots.length) return <Message>The sun has moved on from the nearby spots.</Message>;

  return (
    <>
      <ul className="m-0 list-none divide-y divide-[var(--hairline)] p-0">
        {spots.map((s) => (
          <SpotRow key={s.id} spot={s} timezone={timezone} units={units} />
        ))}
      </ul>
      <p className="m-0 mt-3 font-sans text-[12px] leading-[1.45] text-[var(--ink-soft)]">
        Worked out from the forecast and building shadows. Trees aren't included.
      </p>
    </>
  );
}

function SpotRow({ spot, timezone, units }: { spot: SunnySpot; timezone: string; units: Units }) {
  const sunnyNow = spot.sun.start <= Date.now();
  return (
    <li className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
      <MaskIcon
        src={petIconUrl('hot-sun')}
        className="h-7 w-7 flex-shrink-0 text-[var(--color-secondary-500)]"
      />
      <div className="min-w-0 flex-1">
        <a
          href={`https://www.google.com/maps/dir/?api=1&travelmode=walking&destination=${coord(spot.at)}`}
          target="_blank"
          rel="noreferrer"
          className={linkClass}
        >
          {spot.name}
        </a>
        <p className="m-0 mt-1 font-sans text-[13px] text-[var(--ink-soft)]">
          {SPOT_DETAIL[spot.kind]}
          {formatDistance(spot.distanceM, units)} away
        </p>
        <Chip severity={sunnyNow ? 'success' : 'warning'} className="mt-2 tabular-nums">
          {sunLabel(spot.sun, timezone)}
        </Chip>
      </div>
    </li>
  );
}

function WalkSuggestion({
  walk,
  forecast,
  at,
  units,
}: {
  walk: Walk | null;
  forecast: OutdoorForecast | undefined;
  at: LatLon;
  units: Units;
}) {
  if (!walk) return <Message>No parks or green spaces are mapped within walking distance.</Message>;

  const now = Date.now();
  const hour = forecast ? bestWalkHour(forecast, at, now) : null;
  const mapsUrl =
    `https://www.google.com/maps/dir/?api=1&travelmode=walking&origin=${coord(walk.start)}` +
    `&destination=${coord(walk.start)}&waypoints=${walk.stops.map(coord).join('%7C')}`;

  return (
    <>
      <WalkMap walk={walk} />
      <p className="m-0 mt-3 font-display text-[16px] font-bold text-[var(--ink)]">
        Loop through {listNames(walk.through)}
      </p>
      <p className="m-0 mt-1 font-sans text-[14px] leading-[1.5] text-[var(--ink-soft)]">
        {formatDistance(walk.distanceM, units)}, about {walk.durationMin} min.
        {hour && forecast && (
          <>
            {' '}
            Best time: {hour.start <= now ? 'now' : clock(hour.start, forecast.timezone)},{' '}
            {formatTemp(hour.tempC, units)}
            {hour.rainChance >= 40 ? ` with a ${hour.rainChance}% chance of rain.` : '.'}
          </>
        )}
      </p>
      <p className="m-0 mt-3">
        <a href={mapsUrl} target="_blank" rel="noreferrer" className={linkClass}>
          Open in Google Maps
        </a>
      </p>
    </>
  );
}

function WalkMap({ walk }: { walk: Walk }) {
  const b = boundsOf(walk.path);
  const pad = Math.max(b.maxX - b.minX, b.maxY - b.minY) * 0.1;
  const width = b.maxX - b.minX + pad * 2;
  const height = b.maxY - b.minY + pad * 2;
  // SVG y grows downwards, north is up.
  const d = (points: { x: number; y: number }[]) =>
    'M' + points.map((p) => `${p.x.toFixed(0)} ${(-p.y).toFixed(0)}`).join('L');

  return (
    <svg
      viewBox={`${b.minX - pad} ${-b.maxY - pad} ${width} ${height}`}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={`Map of the walk through ${listNames(walk.through)}`}
      className="block h-[200px] w-full rounded-[18px] bg-[var(--surface-sunken)] sm:h-[240px]"
    >
      {walk.greens.map((g) => (
        <path
          key={g.id}
          d={g.rings.map((r) => `${d(r)}Z`).join('')}
          fillRule="evenodd"
          fill="var(--color-success-200)"
        />
      ))}
      <path
        d={d(walk.path)}
        fill="none"
        stroke="var(--color-primary-500)"
        strokeWidth={4}
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
      {/* Zero-length line with a round cap: a dot that keeps its size at any zoom. */}
      {[
        { size: 18, color: 'var(--surface)' },
        { size: 12, color: 'var(--color-primary-700)' },
      ].map(({ size, color }) => (
        <path
          key={size}
          d={`${d(walk.path.slice(0, 1))}h0.01`}
          stroke={color}
          strokeWidth={size}
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </svg>
  );
}

function coord(p: LatLon): string {
  return `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`;
}

function listNames(names: string[]): string {
  if (names.length <= 2) return names.join(' and ');
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
}

function isToday(ms: number, timeZone: string): boolean {
  const day = (t: number) => new Date(t).toLocaleDateString('en-CA', { timeZone });
  return day(ms) === day(Date.now());
}

function clock(ms: number, timeZone: string): string {
  const time = new Date(ms).toLocaleTimeString([], {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
  });
  return isToday(ms, timeZone) ? time : `tomorrow ${time}`;
}

function sunLabel({ start, end }: TimeWindow, timeZone: string): string {
  if (start <= Date.now()) return `Sunny now, until ${clock(end, timeZone)}`;
  const range = new Intl.DateTimeFormat([], {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
  }).formatRange(start, end);
  return `${isToday(start, timeZone) ? 'Sunny' : 'Tomorrow'} ${range}`;
}
