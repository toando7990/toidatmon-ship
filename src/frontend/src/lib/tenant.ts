// Partner (tenant) resolution — multi-partner platform.
//
// A partner (đối tác) owns ONE brand; the brand's page lives at a path on the
// single platform domain: <PARTNER_ROOT_DOMAIN>/<slug> (e.g. shop.anasys.vn/bunbohue65).
// Partners have NO subdomain. Old links on a partner subdomain
// (phoba.toidatmon.vn/...) are redirected to toidatmon.vn/phoba/... by
// legacySubdomainRedirect() before the app renders.
//
// This module MUST NOT throw and MUST NOT leave the app blank: an unknown or
// hidden slug resolves to a not-found state that the app renders as a notice
// page, never as an empty screen.

/** Tên miền duy nhất của nền tảng AnaShop (đổi 1 chỗ này khi chốt tên miền). */
export const PARTNER_ROOT_DOMAIN = "shop.anasys.vn";
/** Tên miền cũ (Tôi Đặt Món) — chỉ để chuyển hướng link cũ. */
export const LEGACY_ROOT_DOMAINS = ["toidatmon.vn", "toidatmon.com"];
/** Tên miền có tên miền con của cửa hàng (link cũ) — chuyển sang đường dẫn trên tên miền chính. */
export const PARTNER_ROOT_DOMAINS = [
  ...LEGACY_ROOT_DOMAINS,
  PARTNER_ROOT_DOMAIN,
];
/**
 * Bật khi tên miền mới đã trỏ DNS và đã gắn vào ứng dụng: mọi truy cập toidatmon.vn/... chuyển
 * sang https://<tên miền mới>/... (giữ nguyên đường dẫn). Để false khi tên miền mới chưa sẵn
 * sàng, nếu không trang cũ sẽ chuyển hướng tới địa chỉ chưa chạy.
 */
export const REDIRECT_LEGACY_DOMAIN = false;

/** Địa chỉ trang của thương hiệu để hiển thị: "toidatmon.vn/bunbohue65". */
export function partnerPath(slug: string, path = ""): string {
  return `${PARTNER_ROOT_DOMAIN}/${slug}${path}`;
}

// Slug shape: lowercase letters, digits and single hyphens. Kept deliberately
// strict so a path segment like "admin" or "assets" is never mistaken for a
// partner slug.
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// Path segments that are app routes, never partner slugs. A path prefix is
// only treated as a partner slug when it is NOT one of these.
const RESERVED_PATH_SEGMENTS = new Set([
  "admin",
  "assets",
  "claim",
  "counter",
  "dang-ky-doi-tac",
  "driver",
  "enterprise",
  "gioi-thieu",
  "history",
  "ordering-partners",
  "profile",
  "quan-ly",
  "san",
  "track",
]);

export type TenantResolutionStatus =
  | "resolved" // a slug was found (hostname or path prefix)
  | "default" // no slug found — draft/preview domain, use the default partner
  | "not-found"; // a slug was found but is malformed / reserved

export interface TenantResolution {
  /** Resolved partner slug, or null when none applies. */
  slug: string | null;
  /** How the slug was found. */
  source: "hostname" | "path" | "none";
  /** Resolution outcome — drives the provider's loading/not-found state. */
  status: TenantResolutionStatus;
}

// Normalize a raw candidate into a valid slug, or null when it cannot be one.
export function normalizeSlug(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const slug = raw.trim().toLowerCase();
  if (slug === "" || !SLUG_PATTERN.test(slug)) return null;
  return slug;
}

// Extract the partner slug from a LEGACY partner subdomain (only used to
// redirect old links). Returns null for the apex domain,
// the www host, Caffeine domains, localhost, and any non-toidatmon host.
export function slugFromHostname(hostname: string): string | null {
  if (typeof hostname !== "string") return null;
  const host = hostname.trim().toLowerCase().split(":")[0];
  if (host === "" || host === "localhost") return null;
  const root = PARTNER_ROOT_DOMAINS.find((d) => host.endsWith(`.${d}`));
  if (!root) return null;
  const sub = host.slice(0, host.length - root.length - 1);
  if (sub === "" || sub === "www") return null;
  // Only a single-label subdomain is a partner (phoba.toidatmon.com). A
  // multi-label host (a.b.toidatmon.com) is not a partner host.
  if (sub.includes(".")) return null;
  return normalizeSlug(sub);
}

// Extract the partner slug from a pathname prefix. Returns null when the first
// segment is empty, reserved, or not a valid slug.
export function slugFromPath(pathname: string): string | null {
  if (typeof pathname !== "string") return null;
  const segments = pathname.split("/").filter((s) => s !== "");
  if (segments.length === 0) return null;
  const first = segments[0].toLowerCase();
  if (RESERVED_PATH_SEGMENTS.has(first)) return null;
  return normalizeSlug(first);
}

// Resolve the current partner from the browser location. Never throws.
export function resolveTenant(
  hostname: string = typeof window !== "undefined"
    ? window.location.hostname
    : "",
  pathname: string = typeof window !== "undefined"
    ? window.location.pathname
    : "/",
): TenantResolution {
  try {
    void hostname; // tên miền con không còn dùng — xem legacySubdomainRedirect
    const fromPath = slugFromPath(pathname);
    if (fromPath) {
      return { slug: fromPath, source: "path", status: "resolved" };
    }
    // No path prefix — platform home / draft domain. Fall back to the default partner so the app still renders.
    return { slug: null, source: "none", status: "default" };
  } catch {
    return { slug: null, source: "none", status: "default" };
  }
}

// Strip a leading partner path prefix from a pathname so the router sees the
// app-relative path. "/phoba/track" -> "/track"; "/phoba" -> "/".
export function stripPartnerPrefix(
  pathname: string,
  slug: string | null,
): string {
  if (!slug) return pathname;
  const prefix = `/${slug}`;
  if (pathname === prefix) return "/";
  if (pathname.startsWith(`${prefix}/`)) {
    return pathname.slice(prefix.length);
  }
  return pathname;
}

/**
 * Link cũ trên tên miền con của cửa hàng (phoba.toidatmon.vn/track) → địa chỉ mới
 * trên tên miền chính (https://toidatmon.vn/phoba/track). null = không cần
 * chuyển hướng.
 */
export function legacySubdomainRedirect(
  hostname: string,
  pathname: string,
  search = "",
  hash = "",
): string | null {
  const host = hostname.trim().toLowerCase().split(":")[0];
  const rest = pathname === "/" ? "" : pathname;
  // Tên miền cũ (toidatmon.vn, www.toidatmon.vn) → tên miền AnaShop, giữ nguyên đường dẫn.
  if (
    REDIRECT_LEGACY_DOMAIN &&
    LEGACY_ROOT_DOMAINS.some((d) => host === d || host === `www.${d}`)
  ) {
    return `https://${PARTNER_ROOT_DOMAIN}${pathname}${search}${hash}`;
  }
  const slug = slugFromHostname(hostname);
  if (!slug) return null;
  const legacy = LEGACY_ROOT_DOMAINS.some((d) => host.endsWith(`.${d}`));
  const root =
    legacy && REDIRECT_LEGACY_DOMAIN
      ? PARTNER_ROOT_DOMAIN
      : (PARTNER_ROOT_DOMAINS.find((d) => host.endsWith(`.${d}`)) ??
        PARTNER_ROOT_DOMAIN);
  return `https://${root}/${slug}${rest}${search}${hash}`;
}
