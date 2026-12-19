import type { ReceptionRating, SettingQuality } from './volley-store';

/** Calidad no equivale a resultado: solo el punto directo cierra este flujo. */
export function receptionFlow(rating: ReceptionRating): { proceed: boolean; quality?: SettingQuality } {
  if (rating === 'overpass') return { proceed: false };
  const quality: Record<Exclude<ReceptionRating, 'overpass'>, SettingQuality> = {
    double_positive: '++', positive: '+', neutral: '!', negative: '-', double_negative: '=',
  };
  return { proceed: true, quality: quality[rating] };
}