import type { AccentColor } from "@mfm/shared";

const legacyAccentHex: Record<string, string> = {
  sky: "#38bdf8",
  emerald: "#10b981",
  amber: "#f59e0b",
  violet: "#8b5cf6",
  rose: "#f43f5e",
  cyan: "#06b6d4",
  teal: "#14b8a6",
  indigo: "#6366f1"
};

export const resolveAccentColor = (accent: AccentColor): string => {
  const normalized = String(accent ?? "").trim();
  if (/^#[0-9a-fA-F]{6}$/.test(normalized)) {
    return normalized;
  }
  return legacyAccentHex[normalized] ?? legacyAccentHex.sky;
};
