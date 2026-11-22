import type { SensorReading } from '@ssd/contracts';

/** Decode building-centered meter coordinates from normalized and legacy readings. */
export function parseReadingPositions(value: string): SensorReading['positions'] {
  const parsed: unknown = JSON.parse(value);
  if (!Array.isArray(parsed)) {
    throw new Error('Invalid reading positions: expected an array');
  }

  return parsed.flatMap((entry): SensorReading['positions'] => {
    if (
      typeof entry === 'object' && entry !== null &&
      'x' in entry && 'y' in entry &&
      typeof entry.x === 'number' && Number.isFinite(entry.x) &&
      typeof entry.y === 'number' && Number.isFinite(entry.y)
    ) {
      return [[entry.x, entry.y]];
    }

    if (
      Array.isArray(entry) && entry.length >= 2 &&
      typeof entry[0] === 'number' && Number.isFinite(entry[0]) &&
      typeof entry[1] === 'number' && Number.isFinite(entry[1])
    ) {
      return [[entry[0], entry[1]]];
    }

    return [];
  });
}
