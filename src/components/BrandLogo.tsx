import Image from "next/image";
import Link from "next/link";

type BrandLogoProps = {
  linkable?: boolean;
  href?: string;
  size?: "sm" | "md" | "lg";
};

const heights = { sm: 48, md: 64, lg: 88 };

export default function BrandLogo({
  linkable = true,
  href = "/estimate",
  size = "md",
}: BrandLogoProps) {
  const h = heights[size];
  const img = (
    <Image
      src="/blue-ocean-logo.png"
      alt="Blue Ocean Window Cleaning"
      width={Math.round(h * 2.4)}
      height={h}
      priority
      unoptimized
      className="h-auto w-auto"
      style={{ maxHeight: h, width: "auto" }}
    />
  );

  if (linkable) {
    return (
      <Link href={href} className="inline-block shrink-0 hover:opacity-90 transition-opacity">
        {img}
      </Link>
    );
  }

  return <div className="inline-block shrink-0">{img}</div>;
}
