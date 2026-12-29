export interface BrandMarkProps {
  size?: number;
  variant?: "transparent" | "framed";
  decorative?: boolean;
}

export function BrandMark({
  size = 44,
  variant = "transparent",
  decorative = true,
}: BrandMarkProps) {
  const src =
    variant === "framed"
      ? "/brand/Mourao_Logo_Fundo_Original.png"
      : "/brand/Mourao_Logo_Transparente.png";

  const className =
    variant === "framed" ? "clz-brand-mark clz-brand-mark-framed" : "clz-brand-mark";

  return (
    <img
      src={src}
      width={size}
      height={size}
      decoding="async"
      alt={decorative ? "" : "Brasão Mourão Clareza"}
      aria-hidden={decorative ? true : undefined}
      className={className}
    />
  );
}
