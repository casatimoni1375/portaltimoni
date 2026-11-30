import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./app/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      fontSize: {
        // Tokens definidos em app/globals.css (mudam sozinhos no celular).
        xs: ["var(--ct-font-caption)", { lineHeight: "1.45" }],
        sm: ["var(--ct-font-body)", { lineHeight: "1.5" }],
        base: ["var(--ct-font-body)", { lineHeight: "1.5" }],
        lg: ["var(--ct-font-subtitle)", { lineHeight: "1.4" }],
        xl: ["var(--ct-font-section-title)", { lineHeight: "1.3" }],
        "2xl": ["var(--ct-font-page-title)", { lineHeight: "1.25" }],
        "3xl": ["var(--ct-font-page-title)", { lineHeight: "1.25" }],
        "4xl": ["var(--ct-font-number)", { lineHeight: "1.1" }],
        "5xl": ["var(--ct-font-number)", { lineHeight: "1.1" }],
      },
    },
  },
  plugins: [],
};

export default config;
