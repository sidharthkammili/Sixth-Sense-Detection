// requireValue function pulled from original Node API

export function requireValue(condition, message, status = 422) {
  if (!condition){
    const error = new Error(message);
    error.status = status;
    throw error;
  }
}