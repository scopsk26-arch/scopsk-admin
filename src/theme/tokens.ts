/**
 * ScopsK Admin design tokens.
 * Mirrors scopsk-app/src/theme/colors.ts and typography.
 * CSS variables in styles.css are what the UI renders.
 */
export const respyTokens = {
  light: {
    brand: "#c6a15b",
    brandForeground: "#18231f",
    sage: "#4f534e",
    clay: "#c6a15b",
    cream: "#fbf6ec",
    forest: "#0b2b2d",
    background: "#f7f2e8",
    foreground: "#18231f",
    card: "#ffffff",
    secondary: "#f3e6c8",
    muted: "#ebe4d6",
    mutedForeground: "#4f534e",
    accent: "#f3e6c8",
    border: "#e4dccb",
    input: "#d9d0c0",
    ring: "#c6a15b",
    destructive: "#dc2626",
    warning: "#b45309",
    success: "#16a34a",
  },
  dark: {
    brand: "#c6a15b",
    brandForeground: "#18231f",
    sage: "#a9b7a2",
    clay: "#c6a15b",
    cream: "#f7f2e8",
    forest: "#f7f2e8",
    background: "#0b2b2d",
    foreground: "#f7f2e8",
    card: "#153e32",
    secondary: "#153e32",
    muted: "#153e32",
    mutedForeground: "#a9b7a2",
    accent: "#1d4a3c",
    border: "rgba(247,242,232,0.14)",
    input: "rgba(247,242,232,0.16)",
    ring: "#c6a15b",
    destructive: "#dc2626",
    warning: "#fef3c7",
    success: "#22c55e",
  },
  radius: {
    sm: "0.5rem",
    md: "0.75rem",
    lg: "1rem",
    xl: "1.25rem",
  },
  spacing: { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, xxxl: 32 },
  typography: {
    display: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
    body: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
    mono: '"JetBrains Mono", ui-monospace, monospace',
  },
  shadow: {
    soft: "0 1px 2px 0 rgb(0 0 0 / 0.04)",
    elevated: "0 6px 16px -8px rgb(10 10 10 / 0.12)",
    brand: "0 8px 20px -8px rgb(11 43 45 / 0.28)",
  },
} as const;

export type RespyTokens = typeof respyTokens;

/** @deprecated Use respyTokens */
export const nexoraTokens = respyTokens;
/** @deprecated Use RespyTokens */
export type NexoraTokens = RespyTokens;
