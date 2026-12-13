import type { Config } from "tailwindcss";

export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        surface: "#f6efe5",
        panel: "#fffaf3",
        ink: "#1c1a17",
        muted: "#7d766d",
        accentSky: "#0ea5e9",
        accentEmerald: "#10b981",
        accentAmber: "#f59e0b",
        accentViolet: "#8b5cf6",
        accentRose: "#f43f5e",
        accentCyan: "#06b6d4",
        accentTeal: "#14b8a6",
        accentIndigo: "#6366f1"
      },
      boxShadow: {
        pop: "0 12px 40px rgba(13, 9, 2, 0.18)"
      },
      keyframes: {
        rise: {
          "0%": { opacity: "0", transform: "translateY(12px)" },
          "100%": { opacity: "1", transform: "translateY(0px)" }
        }
      },
      animation: {
        rise: "rise 380ms ease-out"
      },
      fontFamily: {
        display: ["Space Grotesk", "Trebuchet MS", "Verdana", "sans-serif"],
        body: ["IBM Plex Sans", "Segoe UI", "Tahoma", "sans-serif"]
      }
    }
  },
  plugins: []
} satisfies Config;
