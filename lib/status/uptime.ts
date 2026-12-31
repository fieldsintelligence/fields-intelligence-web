// One decimal, truncated toward zero, never rounded up. 99.96 -> 99.9, 100 -> 100.
// Daily bars and the all-time label both use this so a downtime cannot display as 100.0.
export function truncateUptimePercent(value: number): number {
  if (!Number.isFinite(value)) return value;
  const scaled = value * 10;
  return Math.trunc(scaled + Math.sign(scaled) * 1e-8) / 10;
}
