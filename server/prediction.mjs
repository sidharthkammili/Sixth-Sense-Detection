// Ordinary least squares per hour: occupancy = intercept + slope * elapsed days.
// Separate hourly models preserve time-of-day patterns without extra dependencies.
export function linearFit(points, targetX) {
  if (points.length < 3) return null;
  const n = points.length;
  const meanX = points.reduce((sum, p) => sum + p.x, 0) / n;
  const meanY = points.reduce((sum, p) => sum + p.y, 0) / n;
  const sxx = points.reduce((sum, p) => sum + (p.x - meanX) ** 2, 0);
  if (sxx === 0) return null;
  const slope = points.reduce((sum, p) => sum + (p.x - meanX) * (p.y - meanY), 0) / sxx;
  const intercept = meanY - slope * meanX;
  const residualSum = points.reduce((sum, p) => sum + (p.y - intercept - slope * p.x) ** 2, 0);
  const variance = residualSum / (n - 2);
  const criticalValues = [0, 12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.160, 2.145, 2.131, 2.120, 2.110, 2.101, 2.093, 2.086, 2.080, 2.074, 2.069, 2.064, 2.060, 2.056, 2.052, 2.048, 2.045, 2.042];
  const df = n - 2;
  // The df=30 value is conservative for larger samples.
  const t = criticalValues[Math.min(df, 30)];
  const predicted = intercept + slope * targetX;
  const width = t * Math.sqrt(variance * (1 + 1 / n + (targetX - meanX) ** 2 / sxx));
  return { predicted, lower: predicted - width, upper: predicted + width, slope, intercept, samples: n };
}

export function forecast(readings, targetTime = Date.now() + 86_400_000) {
  const origin = readings.length ? Date.parse(readings[0].captured_at) : targetTime;
  const grouped = new Map();
  for (const r of readings) {
    if (r.count === null || r.count === undefined) continue;
    const date = new Date(r.captured_at);
    const hour = date.getUTCHours();
    const day = Math.floor((date.getTime() - origin) / 86_400_000);
    const key = `${hour}:${day}`;
    const bucket = grouped.get(key) ?? { hour, x: day, sum: 0, n: 0 };
    bucket.sum += r.count;
    bucket.n += 1;
    grouped.set(key, bucket);
  }
  const targetDay = Math.floor((targetTime - origin) / 86_400_000);
  let errorSum = 0, evaluated = 0, coverage = 0;
  const slots = Array.from({ length: 24 }, (_, hour) => {
    const points = [...grouped.values()].filter(p => p.hour === hour).sort((a, b) => a.x - b.x).map(p => ({ x: p.x, y: p.sum / p.n }));
    // Chronological holdout: earlier days train, later days test. Never random-split time series.
    const split = Math.floor(points.length * 0.8);
    if (split >= 3) {
      for (const p of points.slice(split)) {
        const heldout = linearFit(points.slice(0, split), p.x);
        if (heldout) {
          errorSum += Math.abs(Math.max(0, heldout.predicted) - p.y);
          coverage += p.y >= heldout.lower && p.y <= heldout.upper ? 1 : 0;
          evaluated++;
        }
      }
    }
    const fit = linearFit(points, targetDay);
    return { hour, expected: fit ? Math.max(0, fit.predicted) : null, lower: fit ? Math.max(0, fit.lower) : null, upper: fit ? Math.max(0, fit.upper) : null, samples: points.length };
  });
  return { slots, target_date: new Date(targetTime).toISOString().slice(0, 10), time_zone: 'UTC', interval_level: 0.95, model: 'Hourly linear regression', evaluated_samples: evaluated, holdout_mae: evaluated ? errorSum / evaluated : null, interval_coverage: evaluated ? coverage / evaluated : null };
}
