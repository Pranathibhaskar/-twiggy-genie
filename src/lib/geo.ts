export type LatLng = {
  lat: number;
  lng: number;
};

const EARTH_RADIUS_KM = 6371;

const CITY_COORDS: Record<string, { canonical: string; lat: number; lng: number }> = {
  bengaluru: { canonical: "Bengaluru", lat: 12.9716, lng: 77.5946 },
  bangalore: { canonical: "Bengaluru", lat: 12.9716, lng: 77.5946 },
  mumbai: { canonical: "Mumbai", lat: 19.076, lng: 72.8777 },
  bombay: { canonical: "Mumbai", lat: 19.076, lng: 72.8777 },
  delhi: { canonical: "Delhi", lat: 28.6139, lng: 77.209 },
  new_delhi: { canonical: "Delhi", lat: 28.6139, lng: 77.209 },
  hyderabad: { canonical: "Hyderabad", lat: 17.385, lng: 78.4867 },
  chennai: { canonical: "Chennai", lat: 13.0827, lng: 80.2707 },
  madras: { canonical: "Chennai", lat: 13.0827, lng: 80.2707 },
  pune: { canonical: "Pune", lat: 18.5204, lng: 73.8567 },
};

export function normalizeCityName(city: string): string {
  const key = city.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return CITY_COORDS[key]?.canonical ?? city.trim();
}

export function defaultCoordsForCity(city: string): LatLng {
  const key = city.trim().toLowerCase().replace(/[\s-]+/g, "_");
  const found = CITY_COORDS[key];
  return found ? { lat: found.lat, lng: found.lng } : { lat: 12.9716, lng: 77.5946 };
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/** Great-circle distance between two points in kilometres. */
export function haversineKm(from: LatLng, to: LatLng): number {
  const dLat = toRadians(to.lat - from.lat);
  const dLng = toRadians(to.lng - from.lng);
  const lat1 = toRadians(from.lat);
  const lat2 = toRadians(to.lat);

  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;

  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function roundKm(distanceKm: number): number {
  return Math.round(distanceKm * 100) / 100;
}

/** Travel ETA: kitchen prep plus at least 5 minutes of transit. */
export function etaMinutes(prepMinutes: number, distanceKm: number): number {
  return prepMinutes + Math.max(5, Math.round(distanceKm * 3.5));
}
