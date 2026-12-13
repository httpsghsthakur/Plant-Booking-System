import { copy } from '../i18n/copy';
import { formatInrFromPaise } from './api';

export type UnbookableReason =
  'SEASON_PAUSED' | 'SEASON_UPCOMING' | 'SEASON_CLOSED' | 'PRICE_NOT_SET' | 'SOLD_OUT';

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
    return copy('Pre-booking is currently paused by the nursery.', 'नर्सरी ने प्री-बुकिंग रोक दी है।');
  }
  if (reason === 'SEASON_UPCOMING' || v.currentSeasonStatus === 'UPCOMING') {
    return copy('Pre-booking for this season has not opened yet.', 'इस सत्र की प्री-बुकिंग अभी शुरू नहीं हुई।');
  }
  if (reason === 'SEASON_CLOSED' || v.currentSeasonStatus === 'CLOSED' || !v.currentSeasonStatus) {
    return copy('Pre-booking is currently closed.', 'प्री-बुकिंग अभी बंद है।');
  }
  if (reason === 'PRICE_NOT_SET' || !v.unitPricePaise || BigInt(v.unitPricePaise) <= 0n) {
    return copy('Seasonal price has not been published yet.', 'सत्र की कीमत अभी उपलब्ध नहीं है।');
  }
  if (reason === 'SOLD_OUT' || v.availableQty <= 0) {
    return copy('Sold out — 0 plants remaining for this season.', 'इस सत्र के सभी पौधे बिक गए हैं।');
  }
  return copy('Currently unavailable for reservation.', 'आरक्षण अभी उपलब्ध नहीं है।');
}

export function formatOfferPrice(unitPricePaise: string | null): string {
  if (!unitPricePaise || BigInt(unitPricePaise) <= 0n) {
    return copy('Price TBD', 'कीमत तय होना बाकी');
  }
  return formatInrFromPaise(unitPricePaise);
}

export function getSeasonBadge(status?: string | null): {
  label: string;
  tone: 'open' | 'paused' | 'closed';
} {
  switch (status) {
    case 'OPEN':
      return { label: copy('Pre-Booking Open', 'प्री-बुकिंग खुली'), tone: 'open' };
    case 'PAUSED':
      return { label: copy('Pre-Booking Paused', 'प्री-बुकिंग स्थगित'), tone: 'paused' };
    case 'UPCOMING':
      return { label: copy('Season Upcoming', 'आगामी सत्र'), tone: 'paused' };
    default:
      return { label: copy('Pre-Booking Closed', 'प्री-बुकिंग बंद'), tone: 'closed' };
  }
}
