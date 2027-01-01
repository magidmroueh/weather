import type { Units } from '@weather/shared';

export function formatTemp(tempC: number, units: Units): string {
  if (units === 'imperial') {
    const f = Math.round(tempC * (9 / 5) + 32);
    return `${f}°F`;
  }
  return `${Math.round(tempC)}°C`;
}

export function formatWindSpeed(kph: number, units: Units): string {
  if (units === 'imperial') {
    const mph = Math.round(kph * 0.621371);
    return `${mph} mph`;
  }
  return `${Math.round(kph)} kph`;
}

export function formatDistance(metres: number, units: Units): string {
  if (units === 'imperial') {
    const miles = metres / 1609.344;
    return miles < 0.2 ? `${Math.round((metres * 3.28084) / 50) * 50} ft` : `${miles.toFixed(1)} mi`;
  }
  return metres < 1000 ? `${Math.round(metres / 10) * 10} m` : `${(metres / 1000).toFixed(1)} km`;
}
