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