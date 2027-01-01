import type { LatLon } from './geo';

const RAD = Math.PI / 180;

export interface SunPosition {
  /** Degrees above the horizon. */
  altitude: number;
  /** Radians clockwise from north. */
  azimuth: number;
}

/** Low-precision solar position (~0.1°, ignores refraction). */
export function sunPosition(epochMs: number, { lat, lon }: LatLon): SunPosition {
  const days = epochMs / 86_400_000 - 10_957.5; // since J2000
  const meanAnomaly = (357.529 + 0.98560028 * days) * RAD;
  const meanLongitude = 280.459 + 0.98564736 * days;
  const eclipticLon =
    (meanLongitude + 1.915 * Math.sin(meanAnomaly) + 0.02 * Math.sin(2 * meanAnomaly)) * RAD;
  const obliquity = (23.439 - 0.00000036 * days) * RAD;

  const declination = Math.asin(Math.sin(obliquity) * Math.sin(eclipticLon));
  const rightAscension = Math.atan2(
    Math.cos(obliquity) * Math.sin(eclipticLon),
    Math.cos(eclipticLon),
  );
  const siderealTime = (280.46061837 + 360.98564736629 * days + lon) * RAD;
  const hourAngle = siderealTime - rightAscension;
  const phi = lat * RAD;

  const altitude = Math.asin(
    Math.sin(phi) * Math.sin(declination) +
      Math.cos(phi) * Math.cos(declination) * Math.cos(hourAngle),
  );
  const azimuth = Math.atan2(
    -Math.sin(hourAngle),
    Math.tan(declination) * Math.cos(phi) - Math.sin(phi) * Math.cos(hourAngle),
  );
  return { altitude: altitude / RAD, azimuth };
}
