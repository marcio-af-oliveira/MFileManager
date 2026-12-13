export const clampPercent = (value: number): number =>
  Math.max(0, Math.min(100, Math.round(value * 100) / 100));

export const nowIso = (): string => new Date().toISOString();
