import type { Config } from "tailwindcss";

export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      // Every color is a token defined in src/theme/tokens.css. Opacity modifiers do not apply to these.
      colors: {
        bg: "var(--bg)",
        surface: "var(--surface)",
        "surface-elevated": "var(--surface-elevated)",
        overlay: "var(--overlay)",
        border: "var(--border)",
        "border-strong": "var(--border-strong)",
        text: "var(--text)",
        muted: "var(--text-muted)",
        primary: "var(--primary)",
        "primary-contrast": "var(--primary-contrast)",
        link: "var(--link)",
        success: "var(--success)",
        warning: "var(--warning)",
        danger: "var(--danger)",
        info: "var(--info)"
      },
      borderColor: {
        DEFAULT: "var(--border)"
      },
      boxShadow: {
        pop: "0 12px 40px var(--shadow)"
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
