// requireValue function pulled from original Node API

export function requireValue(condition, message, status = 422) {
  if (!condition){
    const error = new Error(message);
    error.status = status;
    throw error;
  }
}

// Ensures text field contains valid data
export function text(value, name, max = 100) {
  requireValue(typeof value === 'string' && value.trim().length > 0 && value.length <= max, `${name} is required (maximum ${max} characters).`);
  return value.trim();
}