import { cn } from "@/lib/utils";
import logo from "@/assets/brand-logo.png";
import type { BrandLogoVariant } from "@/lib/brand";
import { useTheme } from "@/components/admin/ThemeProvider";

type BrandLogoProps = {
  className?: string;
  imageClassName?: string;
  alt?: string;
  /** onDark keeps the ivory plate so the green wordmark stays readable. */
  variant?: BrandLogoVariant | "auto";
};

export function BrandLogo({
  className,
  imageClassName,
  alt = "SCopsk.ai",
  variant = "auto",
}: BrandLogoProps) {
  const { theme } = useTheme();
  const plated = variant === "onDark" || theme === "dark";

  return (
    <span
      className={cn(
        "flex w-fit max-w-full items-center",
        plated && "rounded-xl bg-[#F7F2E8] px-2.5 py-1.5",
        className,
      )}
    >
      <img
        src={logo}
        alt={alt}
        className={cn("h-12 w-auto max-w-full object-contain object-left", imageClassName)}
      />
    </span>
  );
}
