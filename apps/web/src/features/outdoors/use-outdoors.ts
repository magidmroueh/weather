import { useQuery } from '@tanstack/react-query';
import type { Location } from '@weather/shared';
import { fetchOutdoorForecast } from './forecast';
import type { LatLon } from './geo';
import { fetchNearbyPlaces } from './osm';
import { findSunnySpots } from './sunny-spots';
import { suggestWalk } from './walk';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** The free map server rate-limits bursts, so give it time to recover. */
const patientRetry = { retry: 2, retryDelay: (n: number) => 5000 * (n + 1) };

/** Rounded to ~100 m so an exact home address is never sent to the map services. */
function roughly({ lat, lon }: Location): LatLon {
  return { lat: Number(lat.toFixed(3)), lon: Number(lon.toFixed(3)) };
}

export function useOutdoors(location: Location) {
  const at = roughly(location);
  const key = [at.lat, at.lon] as const;

  const places = useQuery({
    queryKey: ['outdoors', 'places', ...key],
    queryFn: () => fetchNearbyPlaces(at),
    staleTime: DAY,
    gcTime: DAY,
    refetchOnWindowFocus: false,
    ...patientRetry,
  });
  const forecast = useQuery({
    queryKey: ['outdoors', 'forecast', ...key],
    queryFn: () => fetchOutdoorForecast(at),
    staleTime: 20 * MINUTE,
  });
  const spots = useQuery({
    queryKey: ['outdoors', 'spots', ...key, forecast.dataUpdatedAt],
    queryFn: () => findSunnySpots(places.data!, forecast.data!),
    enabled: !!places.data && !!forecast.data,
    refetchOnWindowFocus: false,
    ...patientRetry,
  });
  const walk = useQuery({
    queryKey: ['outdoors', 'walk', ...key],
    queryFn: () => suggestWalk(places.data!),
    enabled: !!places.data,
    staleTime: DAY,
    gcTime: DAY,
    refetchOnWindowFocus: false,
    ...patientRetry,
  });

  return { at, places, forecast, spots, walk };
}
