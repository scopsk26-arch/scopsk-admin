/** SCopsk.ai leaf wordmark, served from the admin public folder. */
export const BRAND_LOGOS = {
  onDark: "/brand-logo.png",
  onLight: "/brand-logo.png",
} as const;

export type BrandLogoVariant = keyof typeof BRAND_LOGOS;
