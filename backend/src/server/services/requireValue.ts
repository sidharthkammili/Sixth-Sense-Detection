import { HttpError } from "../../types/errors/http-error.js";

export function requireValue(
    condition: unknown,
    message: string,
    status = 400
): asserts condition {
    if (!condition) {
        throw new HttpError(status, message);
    }
}

// Ensures text field contains valid data
export function text(value: unknown, name: string, max = 100) {
  requireValue(typeof value === 'string' && value.trim().length > 0 && value.length <= max, `${name} is required (maximum ${max} characters).`);
  return value.trim();
}

export function normalized(value: unknown, name: string) {
  requireValue(typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1, `${name} must be between 0 and 1.`);
  return value;
}

// export function geometry(body) {
//   const x = normalized(body.x, 'x'), y = normalized(body.y, 'y');
//   const width = normalized(body.width, 'width'), height = normalized(body.height, 'height');
//   requireValue(width >= 0.05 && height >= 0.05 && x + width <= 1.000001 && y + height <= 1.000001, 'The room must fit within the floor plan and be at least 5% wide and tall.');
//   return { x, y, width, height };
// }