const parseDuration = (value: string): number => {
  const trimmed = value.trim();
  const match = trimmed.match(/^(\d+)([smhd])$/i);
  if (!match) {
    const asNumber = Number(trimmed);
    return Number.isFinite(asNumber) && asNumber > 0 ? asNumber : 7 * 24 * 60 * 60 * 1000;
  }

  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();

  const unitMs: Record<string, number> = {
    s: 1000,
    m: 60_000,
    h: 3_600_000,
    d: 86_400_000
  };

  return amount * unitMs[unit];
};

export const getSessionTtlMs = (): number => parseDuration(process.env.SESSION_TTL ?? "7d");
