/**
 * Hora de Perú (America/Lima). Perú no usa horario de verano: es UTC-5 todo el año,
 * así que el offset fijo es exacto para el DatePipe.
 */
export const PERU_TIME_ZONE = 'America/Lima';
export const PERU_UTC_OFFSET = '-0500';

const peruHourMinute = new Intl.DateTimeFormat('es-PE', {
  timeZone: PERU_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** Epoch ms -> "HH:mm" en hora de Perú. */
export function peruTime(t: number): string {
  return peruHourMinute.format(t);
}

const peruHourMinuteSecond = new Intl.DateTimeFormat('es-PE', {
  timeZone: PERU_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/** Epoch ms -> "HH:mm:ss" en hora de Perú. */
export function peruTimeSeconds(t: number): string {
  return peruHourMinuteSecond.format(t);
}
