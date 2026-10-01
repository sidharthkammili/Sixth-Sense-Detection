import test from 'node:test';
import assert from 'node:assert/strict';
import { linearFit, forecast } from '../server/prediction.mjs';
test('ordinary least squares recovers a known linear trend', () => {
  const fit = linearFit([0, 1, 2, 3, 4].map(x => ({ x, y: 2 * x + 3 })), 5);
  assert.equal(fit.predicted, 13); assert.equal(fit.slope, 2); assert.equal(fit.lower, 13); assert.equal(fit.upper, 13);
});
test('insufficient or constant-x samples do not produce a fabricated forecast', () => {
  assert.equal(linearFit([{ x: 0, y: 1 }, { x: 1, y: 2 }], 2), null);
  assert.equal(linearFit([{ x: 0, y: 1 }, { x: 0, y: 2 }, { x: 0, y: 3 }], 2), null);
  assert.equal(forecast([]).holdout_mae, null);
  assert.ok(forecast([]).slots.every(s => s.expected === null));
});
test('hourly forecast uses chronological holdout and reports genuine computed error', () => {
  const readings = Array.from({ length: 10 }, (_, day) => ({ captured_at: new Date(Date.UTC(2026, 0, day + 1, 12)).toISOString(), count: day * 2 + 3 }));
  const result = forecast(readings, Date.UTC(2026, 0, 11, 12));
  assert.equal(result.slots[12].expected, 23); assert.equal(result.evaluated_samples, 2); assert.equal(result.holdout_mae, 0); assert.equal(result.interval_coverage, 1);
});
