// Logo AnaShop: túi mua sắm có quai, chữ "A" khoét ở thân túi — cùng bảng màu AnaSystem.
// Mã hex chỉ dùng cho hình biểu tượng SVG (file gốc: public/brand/anashop-*.svg); khung và chữ
// dùng token bg-primary / text-primary. Tên export giữ nguyên (TdmMark/TdmIcon/TdmLogo) để
// không phải sửa nơi dùng.

import { cn } from "@/lib/utils";
import { useEffect } from "react";

const WHITE = "#FFFFFF";
const BLUE = "#2563EB";

/** Biểu tượng (không nền). `cut` = màu khoét chữ A (màu nền phía sau). */
export function TdmMark({
  className,
  color = WHITE,
  cut = BLUE,
}: {
  className?: string;
  color?: string;
  cut?: string;
}) {
  return (
    <svg
      viewBox="0 0 512 512"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M186 168v-22a70 70 0 0 1 140 0v22"
        fill="none"
        stroke={color}
        strokeWidth="30"
        strokeLinecap="round"
      />
      <path
        fill={color}
        d="M118 168h276a18 18 0 0 1 17.9 16.2l20 214A40 40 0 0 1 392 442H120a40 40 0 0 1-39.9-43.8l20-214A18 18 0 0 1 118 168z"
      />
      <path
        fill={cut}
        d="M256 226c-9 0-16 5-19 13l-50 132a16 16 0 0 0 30 11l11-30h56l11 30a16 16 0 0 0 30-11l-50-132c-3-8-10-13-19-13zm0 54 17 46h-34z"
      />
    </svg>
  );
}

/** Ô biểu tượng app (nền xanh dương bo góc). */
export function TdmIcon({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-[22%] bg-primary",
        className,
      )}
    >
      <TdmMark className="h-[78%] w-[78%]" />
    </span>
  );
}

/** Logo ngang: ô biểu tượng + chữ "AnaShop". */
export function TdmLogo({
  className,
  size = "md",
}: {
  className?: string;
  size?: "sm" | "md";
}) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <TdmIcon className={size === "sm" ? "h-8 w-8" : "h-9 w-9"} />
      <span
        className={cn(
          "font-display font-bold tracking-tight text-primary",
          size === "sm" ? "text-lg" : "text-xl",
        )}
      >
        Ana
        <span className="text-[oklch(var(--secondary-foreground))]">Shop</span>
      </span>
    </span>
  );
}

/** Bật bảng màu AnaShop cho cả trang (kể cả hộp thoại/thông báo nổi). */
export function useTdmTheme() {
  useEffect(() => {
    const el = document.documentElement;
    el.classList.add("tdm-theme");
    return () => el.classList.remove("tdm-theme");
  }, []);
}
