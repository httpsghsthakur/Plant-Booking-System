import { formatInrFromPaise } from './api';

export type UnbookableReason =
  | 'SEASON_PAUSED'
  | 'SEASON_UPCOMING'
  | 'SEASON_CLOSED'
  | 'PRICE_NOT_SET'
  | 'SOLD_OUT';

export interface PlantAvailability {
  unitPricePaise: string | null;
  availableQty: number;
  minBookingQty?: number;
  maxBookingQty?: number;
  currentSeasonStatus?: string | null;
  bookable?: boolean;
  unbookableReason?: UnbookableReason | string | null;
}

export function isVarietyBookable(v: PlantAvailability): boolean {
  if (typeof v.bookable === 'boolean') return v.bookable;
  const price = BigInt(v.unitPricePaise || '0');
  return v.currentSeasonStatus === 'OPEN' && price > 0n && v.availableQty > 0;
}

export function getUnbookableMessage(v: PlantAvailability): string | null {
  if (isVarietyBookable(v)) return null;
  const reason = v.unbookableReason;
  if (reason === 'SEASON_PAUSED' || v.currentSeasonStatus === 'PAUSED') {
    return 'Pre-booking is currently paused by the nursery.';
  }
  if (reason === 'SEASON_UPCOMING' || v.currentSeasonStatus === 'UPCOMING') {
    return 'Pre-booking for this season has not opened yet.';
  }
  if (reason === 'SEASON_CLOSED' || v.currentSeasonStatus === 'CLOSED' || !v.currentSeasonStatus) {
    return 'Pre-booking is currently closed.';
  }
  if (reason === 'PRICE_NOT_SET' || !v.unitPricePaise || BigInt(v.unitPricePaise) <= 0n) {
    return 'Seasonal price has not been published yet.';
  }
  if (reason === 'SOLD_OUT' || v.availableQty <= 0) {
    return 'Sold out — 0 plants remaining for this season.';
  }
  return 'Currently unavailable for reservation.';
}

export function formatOfferPrice(unitPricePaise: string | null): string {
  if (!unitPricePaise || BigInt(unitPricePaise) <= 0n) {
    return 'Price TBD';
  }
  return formatInrFromPaise(unitPricePaise);
}

export function getSeasonBadge(status?: string | null): {
  label: string;
  tone: 'open' | 'paused' | 'closed';
} {
  switch (status) {
    case 'OPEN':
      return { label: 'Pre-Booking Open', tone: 'open' };
    case 'PAUSED':
      return { label: 'Pre-Booking Paused', tone: 'paused' };
    case 'UPCOMING':
      return { label: 'Season Upcoming', tone: 'paused' };
    default:
      return { label: 'Pre-Booking Closed', tone: 'closed' };
  }
}
