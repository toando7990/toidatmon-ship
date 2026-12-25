// AdminShell — khung trang quản trị AnaShop (/admin/*, /enterprise/
// management): cột menu bên trái chia nhóm (máy tính), menu trượt từ trái
// (điện thoại), thanh trên cùng có vị trí trang + "Trang đặt hàng" + "Đăng
// xuất". Thay thanh menu ngang cũ (~20 mục, tràn màn hình).
//
// Nhóm "Cửa hàng" áp dụng cho cửa hàng đang mở theo địa chỉ trang (tên miền
// con hoặc /<slug>/…) — đổi cửa hàng = tải lại đúng trang đó dưới cửa hàng khác.

import { TdmIcon } from "@/components/TdmLogo";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useAuth } from "@/hooks/useAuth";
import { useTenants } from "@/hooks/useQueries";
import { useTenant } from "@/hooks/useTenant";
import { useCanister } from "@/lib/canister";
import { listPartnerApplications } from "@/lib/partner-applications";
import { hasSelfApi, listAllChanges } from "@/lib/partner-self";
import { partnerPath, resolveTenant, stripPartnerPrefix } from "@/lib/tenant";
import { cn } from "@/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  BarChart3,
  Building2,
  ChevronRight,
  ChevronsUpDown,
  ClipboardList,
  ExternalLink,
  FileDiff,
  Layers,
  LifeBuoy,
  LogOut,
  type LucideIcon,
  Menu,
  MonitorCog,
  Percent,
  Search,
  ServerCog,
  Settings2,
  Store,
  Truck,
  Wallet,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";

interface AdminItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Đường dẫn khác cũng tính là đang ở mục này (link cũ). */
  alias?: string[];
  badgeKey?: "applications" | "changes";
}
interface AdminGroup {
  id: "partners" | "money" | "ops" | "system";
  title: string;
  items: AdminItem[];
}

// Giai đoạn 3: /admin chỉ còn việc của SÀN. Danh mục sản phẩm, chi nhánh, máy cửa hàng,
// khuyến mại riêng, báo cáo của từng thương hiệu do đối tác tự làm ở
// /quan-ly; sàn làm thay qua "Hỗ trợ đối tác". Các trang cũ (/admin/menu,
// /admin/restaurants, /admin/devices, /enterprise/management) vẫn mở được
// bằng đường dẫn nhưng không còn trong menu.
export const ADMIN_GROUPS: AdminGroup[] = [
  {
    id: "partners",
    title: "Đối tác",
    items: [
      { to: "/admin/partners", label: "Đối tác", icon: Building2 },
      {
        to: "/admin/partner-applications",
        label: "Đơn đăng ký",
        icon: ClipboardList,
        badgeKey: "applications",
      },
      {
        to: "/admin/yeu-cau-thay-doi",
        label: "Yêu cầu thay đổi",
        icon: FileDiff,
        badgeKey: "changes",
      },
      { to: "/admin/ho-tro-doi-tac", label: "Hỗ trợ đối tác", icon: LifeBuoy },
    ],
  },
  {
    id: "money",
    title: "Tiền",
    items: [
      { to: "/admin/doi-soat", label: "Đối soát & trả tiền", icon: Wallet },
      {
        to: "/admin/khuyen-mai",
        label: "Khuyến mại chung (sàn tài trợ)",
        icon: Percent,
        alias: [
          "/admin/promotions",
          "/admin/registration-promo",
          "/admin/sales-promo",
          "/admin/theo-doi-km",
        ],
      },
    ],
  },
  {
    id: "ops",
    title: "Vận hành sàn",
    items: [
      { to: "/admin/analytics", label: "Báo cáo toàn sàn", icon: BarChart3 },
      { to: "/admin/nhom-mon", label: "Nhóm sản phẩm chung", icon: Layers },
      { to: "/admin/giao-hang", label: "Giao hàng", icon: Truck },
      { to: "/admin/thiet-bi-san", label: "Thiết bị sàn", icon: MonitorCog },
    ],
  },
  {
    id: "system",
    title: "Hệ thống",
    items: [
      { to: "/admin/cai-dat", label: "Cài đặt nền tảng", icon: Settings2 },
      { to: "/admin", label: "Canister & VPS", icon: ServerCog },
    ],
  },
];

/** Đường dẫn trong app (bỏ tiền tố /<slug> khi cửa hàng lấy từ đường dẫn). */
export function appPath(pathname: string): string {
  const t = resolveTenant();
  return t.source === "path" ? stripPartnerPrefix(pathname, t.slug) : pathname;
}

/** Trang hiện tại có thuộc khung quản trị không. */
export function isAdminShellPath(rawPathname: string): boolean {
  const pathname = appPath(rawPathname);
  return (
    pathname === "/admin" ||
    pathname.startsWith("/admin/") ||
    pathname.startsWith("/enterprise/management")
  );
}

function isActive(item: AdminItem, pathname: string): boolean {
  const paths = [item.to, ...(item.alias ?? [])];
  return paths.some((p) =>
    p === "/admin"
      ? pathname === "/admin"
      : pathname === p || pathname.startsWith(`${p}/`),
  );
}

function norm(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/đ/gi, "d")
    .toLowerCase();
}

/** Mở cùng trang quản trị dưới cửa hàng khác. */
function switchStore(slug: string, routerPath: string) {
  // 1 tên miền duy nhất: trang của thương hiệu là /<slug>/...
  window.location.assign(`/${slug}${routerPath}`);
}

function StoreSwitcher({ compact }: { compact?: boolean }) {
  const { tenant } = useTenant();
  const { data: tenants } = useTenants(false);
  const router = useRouterState();
  const [open, setOpen] = useState(false);
  const name = tenant?.name ?? "Chưa chọn cửa hàng";
  return (
    <span className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={`Đổi cửa hàng đang quản lý (${name})`}
        className={cn(
          "focus-ring flex max-w-[11rem] items-center gap-1 rounded-full bg-secondary px-2 py-0.5 text-[11.5px] font-bold text-secondary-foreground transition-smooth hover:bg-secondary/80",
          compact && "max-w-[13rem]",
        )}
        data-ocid="admin_shell.store_switcher"
      >
        <Store className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span className="truncate">{name}</span>
        <ChevronsUpDown className="h-3 w-3 shrink-0" aria-hidden="true" />
      </button>
      {open && (
        <div className="absolute right-0 top-7 z-50 max-h-72 w-60 overflow-auto rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-elevated">
          {(tenants ?? []).map((t) => (
            <button
              key={t.tenantId}
              type="button"
              onClick={() => {
                setOpen(false);
                if (t.tenantId !== tenant?.tenantId) {
                  switchStore(t.slug, appPath(router.location.pathname));
                }
              }}
              className={cn(
                "focus-ring flex w-full flex-col items-start rounded-lg px-2.5 py-2 text-left transition-smooth hover:bg-muted",
                t.tenantId === tenant?.tenantId && "bg-muted",
              )}
            >
              <span className="text-sm font-semibold">
                {t.name}
                {!t.active && (
                  <span className="ml-1 text-xs font-normal text-muted-foreground">
                    (tạm dừng)
                  </span>
                )}
              </span>
              <span className="text-xs text-muted-foreground">
                {partnerPath(t.slug)}
              </span>
            </button>
          ))}
        </div>
      )}
    </span>
  );
}

function AdminNav({
  onNavigate,
  searchRef,
}: {
  onNavigate?: () => void;
  searchRef?: React.RefObject<HTMLInputElement | null>;
}) {
  const router = useRouterState();
  const pathname = appPath(router.location.pathname);
  const [q, setQ] = useState("");
  const { actor, isFetching } = useCanister();
  const pendingQ = useQuery({
    queryKey: ["admin-shell", "pendingApplications"],
    queryFn: async () => {
      if (!actor) return 0;
      try {
        return (await listPartnerApplications(actor, "pending")).length;
      } catch {
        return 0;
      }
    },
    enabled: !!actor && !isFetching,
    staleTime: 60_000,
  });
  const changesQ = useQuery({
    queryKey: ["admin-shell", "pendingChanges"],
    queryFn: async () => {
      if (!actor || !hasSelfApi(actor)) return 0;
      try {
        return (await listAllChanges(actor)).filter(
          (r) => r.status === "pending",
        ).length;
      } catch {
        return 0;
      }
    },
    enabled: !!actor && !isFetching,
    staleTime: 60_000,
  });
  const badges = {
    applications: pendingQ.data ?? 0,
    changes: changesQ.data ?? 0,
  };

  const nq = norm(q.trim());
  const groups = ADMIN_GROUPS.map((g) => ({
    ...g,
    items: nq ? g.items.filter((i) => norm(i.label).includes(nq)) : g.items,
  })).filter((g) => g.items.length > 0);

  return (
    <nav aria-label="Menu quản trị" data-ocid="admin_shell.nav">
      <label className="mb-1 flex h-10 items-center gap-2 rounded-md border border-input bg-card px-2.5 text-sm text-muted-foreground transition-smooth focus-within:border-primary focus-within:ring-2 focus-within:ring-ring/30">
        <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
        <input
          ref={searchRef}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setQ("");
          }}
          placeholder="Tìm chức năng…"
          aria-label="Tìm chức năng"
          className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground"
          data-ocid="admin_shell.search"
        />
        {!onNavigate && (
          <kbd className="hidden rounded-md border bg-card px-1.5 text-[11px] lg:inline">
            Ctrl K
          </kbd>
        )}
      </label>
      {groups.map((g) => (
        <div key={g.id} className="mt-3">
          <div className="flex items-center justify-between gap-2 px-2.5 pb-1">
            <span className="text-[11.5px] font-extrabold uppercase tracking-wider text-muted-foreground">
              {g.title}
            </span>
            {g.id === "money" && <StoreSwitcher compact={!!onNavigate} />}
          </div>
          {g.items.map((item) => {
            const on = isActive(item, pathname);
            const Icon = item.icon;
            const badge = item.badgeKey ? badges[item.badgeKey] : 0;
            return (
              <Link
                key={item.to}
                to={item.to}
                onClick={onNavigate}
                aria-current={on ? "page" : undefined}
                data-ocid={`admin_shell.link.${item.to.replace(/\//g, "_")}`}
                className={cn(
                  "focus-ring relative flex min-h-[44px] items-center gap-2.5 rounded-md px-2.5 text-sm font-semibold transition-smooth md:min-h-[38px]",
                  on
                    ? "bg-sidebar-accent text-primary before:absolute before:-left-3 before:bottom-2 before:top-2 before:w-1 before:rounded-r-full before:bg-accent"
                    : "text-sidebar-foreground hover:bg-muted",
                )}
              >
                <Icon
                  className={cn(
                    "h-[18px] w-[18px] shrink-0",
                    on ? "text-primary" : "text-muted-foreground",
                  )}
                  aria-hidden="true"
                />
                <span className="flex-1 truncate">{item.label}</span>
                {badge > 0 && (
                  <span className="num flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-bold text-primary-foreground">
                    {badge}
                  </span>
                )}
              </Link>
            );
          })}
        </div>
      ))}
      {groups.length === 0 && (
        <p className="px-2.5 py-3 text-sm text-muted-foreground">
          Không có chức năng khớp “{q}”.
        </p>
      )}
    </nav>
  );
}

export function AdminShell({ children }: { children: ReactNode }) {
  const router = useRouterState();
  const navigate = useNavigate();
  const { clear } = useAuth();
  const [open, setOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const pathname = appPath(router.location.pathname);

  const current = useMemo(() => {
    for (const g of ADMIN_GROUPS) {
      const item = g.items.find((i) => isActive(i, pathname));
      if (item) return { group: g.title, label: item.label };
    }
    return { group: "Quản trị", label: "" };
  }, [pathname]);

  useEffect(() => {
    document.documentElement.classList.add("tdm-theme");
    return () => document.documentElement.classList.remove("tdm-theme");
  }, []);

  // Ctrl/⌘ K → ô tìm chức năng (máy tính).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function logout() {
    clear();
    void navigate({ to: "/" });
  }

  return (
    <div
      className="flex min-h-screen flex-col bg-background"
      data-ocid="admin_shell"
    >
      <header className="app-header shadow-subtle">
        <div className="flex h-14 items-center gap-3 px-3 md:h-[60px] md:px-5">
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label="Mở menu quản trị"
            className="icon-btn-bordered md:hidden"
            data-ocid="admin_shell.menu_button"
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
          </button>
          <Link
            to="/admin"
            className="focus-ring hidden items-center gap-2 rounded-lg md:flex"
          >
            <TdmIcon className="h-8 w-8" />
            <span className="font-display text-[17px] font-bold text-primary">
              AnaShop
            </span>
            <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-bold text-secondary-foreground">
              Quản trị
            </span>
          </Link>
          <div className="min-w-0 flex-1 md:ml-6">
            <p className="section-label text-[11px] md:hidden">
              {current.group}
            </p>
            <p className="truncate font-display text-base font-bold md:hidden">
              {current.label}
            </p>
            <p
              className="hidden items-center gap-1.5 text-sm text-muted-foreground md:flex"
              data-ocid="admin_shell.breadcrumb"
            >
              {current.group}
              {current.label && (
                <>
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  <b className="text-foreground">{current.label}</b>
                </>
              )}
            </p>
          </div>
          <a
            href="/"
            className="btn btn-outline hidden h-10 min-h-0 md:inline-flex"
          >
            <ExternalLink className="h-4 w-4" aria-hidden="true" />
            Trang đặt hàng
          </a>
          <button
            type="button"
            onClick={logout}
            className="btn btn-ghost-destructive hidden h-10 min-h-0 md:inline-flex"
            data-ocid="nav.logout_button"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            Đăng xuất
          </button>
          <TdmIcon className="h-8 w-8 md:hidden" />
        </div>
      </header>

      <div className="flex flex-1">
        <aside className="sticky top-[60px] hidden h-[calc(100vh-60px)] w-[260px] shrink-0 overflow-y-auto border-r border-sidebar-border bg-sidebar px-3 py-3.5 md:block">
          <AdminNav searchRef={searchRef} />
        </aside>
        <main className="min-w-0 flex-1 pb-safe" data-ocid="page.main">
          {children}
        </main>
      </div>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="left"
          className="pt-safe pb-safe w-[86%] max-w-sm overflow-y-auto bg-sidebar p-3"
        >
          <SheetTitle className="mb-2 flex items-center gap-2 px-1 pt-1">
            <TdmIcon className="h-8 w-8" />
            <span className="font-display text-lg font-bold text-primary">
              AnaShop
            </span>
          </SheetTitle>
          <AdminNav onNavigate={() => setOpen(false)} />
          <div className="mt-4 border-t border-border pt-2">
            <a
              href="/"
              className="focus-ring flex min-h-[44px] items-center gap-2.5 rounded-md px-2.5 text-sm font-semibold transition-smooth hover:bg-muted"
            >
              <ExternalLink
                className="h-[18px] w-[18px] text-muted-foreground"
                aria-hidden="true"
              />
              Về trang đặt hàng
            </a>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                logout();
              }}
              className="focus-ring flex min-h-[44px] w-full items-center gap-2.5 rounded-md px-2.5 text-sm font-semibold transition-smooth hover:bg-destructive/10 hover:text-destructive"
            >
              <LogOut
                className="h-[18px] w-[18px] text-muted-foreground"
                aria-hidden="true"
              />
              Đăng xuất
            </button>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
