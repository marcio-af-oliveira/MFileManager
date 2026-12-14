import type { CSSProperties } from "react";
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

export const DEFAULT_STORAGE_ACCENT = "#38bdf8";

export const resolveAccentColor = (accent: AccentColor): string => {
  const normalized = String(accent ?? "").trim();
  if (/^#[0-9a-fA-F]{6}$/.test(normalized)) {
    return normalized;
  }
  return legacyAccentHex[normalized] ?? legacyAccentHex.sky;
};

// Panel surface the storage contour sits on (matches --surface-elevated in theme/tokens.css).
const PANEL_SURFACE = "#1f1f1f";

// WCAG 2.1 non-text contrast (1.4.11): a contour must reach 3:1 against its surface.
const MIN_CONTOUR_CONTRAST = 3;

const channelToLinear = (value: number): number => {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

export const relativeLuminance = (hex: string): number => {
  const n = parseInt(resolveAccentColor(hex).slice(1), 16);
  return 0.2126 * channelToLinear((n >> 16) & 255) + 0.7152 * channelToLinear((n >> 8) & 255) + 0.0722 * channelToLinear(n & 255);
};

export const contrastRatio = (a: string, b: string): number => {
  const [lighter, darker] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (lighter + 0.05) / (darker + 0.05);
};

// CSS variables for one storage. Used by the `accent-contour` class in styles.css.
export const accentVars = (accent: AccentColor): CSSProperties => {
  const color = resolveAccentColor(accent);
  const onAccent = contrastRatio(color, "#ffffff") >= contrastRatio(color, "#111827") ? "#ffffff" : "#111827";
  return {
    "--accent": color,
    "--accent-soft": `${color}1f`,
    "--accent-contrast": onAccent
  } as CSSProperties;
};

// Returns a warning when the accent would be too faint on the panel, otherwise null.
export const accentContrastWarning = (accent: AccentColor): string | null => {
  const color = resolveAccentColor(accent);
  if (contrastRatio(color, PANEL_SURFACE) >= MIN_CONTOUR_CONTRAST) {
    return null;
  }
  return "Low contrast on the panel. Choose a stronger color so the storage contour stays visible.";
};
