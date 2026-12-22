import type { OrderStatus, RestaurantDoc } from '../types';

const EARTH_RADIUS_KM = 6371;
const IST_OFFSET_MIN = 330; // Asia/Kolkata is UTC+05:30 (no DST)

export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

export function getSpeedKmph(): number {
  const raw = Number(process.env.SPEED_KMPH ?? 20);
  return Number.isFinite(raw) && raw > 0 ? raw : 20;
}

export function getSimSpeed(): number {
  const raw = Number(process.env.SIM_SPEED ?? 1);
  return Number.isFinite(raw) && raw > 0 ? raw : 1;
}

export function computeEtaMin(
  maxPrepMin: number,
  userLat: number,
  userLng: number,
  restLat: number,
  restLng: number,
  speedKmph = getSpeedKmph(),
): number {
  const distKm = haversineKm(userLat, userLng, restLat, restLng);
  const travelMin = Math.ceil((distKm / speedKmph) * 60);
  return Math.max(1, maxPrepMin + travelMin);
}

function parseHhMm(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

export function isRestaurantOpen(
  restaurant: Pick<RestaurantDoc, 'opensAt' | 'closesAt' | 'isOpenOverride'>,
  now: Date,
): boolean {
  if (restaurant.isOpenOverride !== null) {
    return restaurant.isOpenOverride;
  }
  if (!restaurant.opensAt || !restaurant.closesAt) {
    return false;
  }

  const utcMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  const istMinutes = (utcMinutes + IST_OFFSET_MIN) % (24 * 60);

  const openMin = parseHhMm(restaurant.opensAt);
  const closeMin = parseHhMm(restaurant.closesAt);

  if (openMin === closeMin) return true;
  if (openMin < closeMin) {
    // Same-day window: open inclusive, close exclusive
    return istMinutes >= openMin && istMinutes < closeMin;
  }
  // Cross-midnight window (e.g. 18:00-02:00)
  return istMinutes >= openMin || istMinutes < closeMin;
}

export interface TimelineStep {
  status: Exclude<OrderStatus, 'CANCELLED'>;
  at: string;
}

export function buildOrderTimeline(
  placedAt: Date,
  etaMin: number,
  prepTimeMin: number,
  simSpeed = getSimSpeed(),
): TimelineStep[] {
  const acceptedMin = 1;
  const preparingMin = 3;
  const outMin = Math.max(4, prepTimeMin);
  const deliveredMin = Math.max(etaMin, outMin + 2);

  const toIso = (simMin: number) =>
    new Date(placedAt.getTime() + (simMin / simSpeed) * 60_000).toISOString();

  return [
    { status: 'PLACED', at: toIso(0) },
    { status: 'ACCEPTED', at: toIso(acceptedMin) },
    { status: 'PREPARING', at: toIso(preparingMin) },
    { status: 'OUT_FOR_DELIVERY', at: toIso(outMin) },
    { status: 'DELIVERED', at: toIso(deliveredMin) },
  ];
}

export function computeOrderStatus(
  placedAt: Date,
  now: Date,
  etaMin: number,
  prepTimeMin: number,
  cancelledAt: Date | null,
  simSpeed = getSimSpeed(),
): OrderStatus {
  if (cancelledAt !== null) return 'CANCELLED';

  const elapsedRealMin = Math.max(0, (now.getTime() - placedAt.getTime()) / 60_000);
  const elapsedSimMin = elapsedRealMin * simSpeed;

  const outMin = Math.max(4, prepTimeMin);
  const deliveredMin = Math.max(etaMin, outMin + 2);

  if (elapsedSimMin >= deliveredMin) return 'DELIVERED';
  if (elapsedSimMin >= outMin) return 'OUT_FOR_DELIVERY';
  if (elapsedSimMin >= 3) return 'PREPARING';
  if (elapsedSimMin >= 1) return 'ACCEPTED';
  return 'PLACED';
}
