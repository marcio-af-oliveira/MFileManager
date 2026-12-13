import type { AccentColor } from "@mfm/shared";

export const accentClassMap: Record<AccentColor, string> = {
  sky: "bg-accentSky",
  emerald: "bg-accentEmerald",
  amber: "bg-accentAmber",
  violet: "bg-accentViolet",
  rose: "bg-accentRose",
  cyan: "bg-accentCyan",
  teal: "bg-accentTeal",
  indigo: "bg-accentIndigo"
};

export const accentTextClassMap: Record<AccentColor, string> = {
  sky: "text-accentSky",
  emerald: "text-accentEmerald",
  amber: "text-accentAmber",
  violet: "text-accentViolet",
  rose: "text-accentRose",
  cyan: "text-accentCyan",
  teal: "text-accentTeal",
  indigo: "text-accentIndigo"
};
