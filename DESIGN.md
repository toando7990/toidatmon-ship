# Design Brief

## Direction
Tôi Đặt Món — multi-partner Vietnamese food ordering platform (UI tiếng Việt); brand pages at `toidatmon.vn/<slug>`, plus platform home, partner console `/quan-ly`, staff `/san`, admin `/admin/*`.

## Tone
AnaShop — a clean commerce console in the AnaSystem family: confident blue for action, navy for weight, pale-blue accents, white paper surfaces.

## Differentiation
One brand system everywhere — blue #2563EB drives every action, pale blue marks every "active/selected" state (chips, nav indicator, counts).

## Color Palette
| Token | OKLCH light | OKLCH dark | Role |
| --- | --- | --- | --- |
| background | 0.975 0.008 100 | 0.17 0.012 60 | Warm paper / warm charcoal |
| foreground | 0.235 0.028 60 | 0.94 0.01 95 | Deep brown ink |
| card / popover | 1 0 0 | 0.21 0.014 60 | Surfaces |
| primary | 0.546 0.215 262.9 (#2563EB) | 0.68 0.16 258 | Xanh dương AnaSystem — CTAs, active text, focus ring |
| accent | 0.932 0.032 255.6 (#DBEAFE) | 0.75 0.12 235 | Xanh nhạt — fills only; text on it = navy 0.346 |
| secondary | 0.966 0.016 262.8 | 0.27 0.04 260 | Blue-tint surface, navy text |
| muted | 0.955 0.008 95 | 0.25 0.012 60 | Quiet fills, table headers, skeleton |
| success / warning / info / destructive | 0.52 0.13 152 / 0.77 0.15 72 / 0.5 0.12 240 / 0.55 0.2 22 | brighter | Status only |
| border / input | 0.905 / 0.88 | 0.31 / 0.34 | Hairlines |

- Contrast: white on blue ≈ 5.2:1; navy on pale blue ≈ 10:1. Never put pale-blue text on light surfaces, never white text on pale blue.
- Legacy classes `.bbh-order-theme/.bbh-verify-theme/.bbh-enterprise-theme/.tdm-theme` now inherit `:root` (no overrides). `--tdm-red/--tdm-lime/--tdm-lime-soft/--tdm-olive` are oklch aliases.
- Tenant `--brand-*` default to unified tokens; partners override only on `.brand-scope`.

## Typography
- Display: Space Grotesk — headings (h1–h4 auto), KPI values, prices (`.num` = tabular figures)
- Body: Plus Jakarta Sans — all UI text. Mono: JetBrains Mono — order IDs, codes, slugs
- No serif anywhere (Tailwind `font-display` fallback is sans-serif)
- Scale: page h1 `text-2xl md:text-3xl font-bold`, section h2 `text-lg font-semibold`, label `.section-label`, body `text-sm`/`text-base`

## Elevation & Depth
Borders first, warm-tinted shadows second: `shadow-subtle` (header), `shadow-panel` (cards), `shadow-panel-hover`, `shadow-elevated` (dialogs/sheets), `shadow-bar` (bottom bars), `shadow-cta` (primary floating cart), `shadow-qr`.

## Shape & Spacing Scale
- Radius: `rounded-sm` 8px chips-in-inputs, `rounded-md` 10px buttons/inputs, `rounded-lg` 12px small cards/logo slot, `rounded-xl` 16px cards/KPI/toolbars, `rounded-2xl` 20px state cards/sheets, `rounded-full` pills/chips/avatars
- Spacing: page `px-4 sm:px-6` (`.page-container`), card `p-4`, section gap `space-y-6`, table rows `py-2.5`
- Touch targets ≥ 44px (`.tap-target`); buttons h-10 default, h-11 on mobile primary

## Structural Zones
| Zone | Background | Border | Notes |
| --- | --- | --- | --- |
| Header | `bg-card` (`.app-header` / `.brand-header`) | `border-b` | Sticky, safe-top; menu = icon button `.icon-btn` on mobile |
| Content | `bg-background` | — | Cards `bg-card`; alternate sections `bg-muted/40` |
| Sidebar (admin/console desktop) | `bg-sidebar` | `border-r` | Active item `bg-sidebar-accent` + primary text |
| Bottom nav (mobile) | `bg-card` `.bottom-nav` | `border-t` + `shadow-bar` | Active `.bottom-nav-item-active`: primary text + blue top bar |
| Fixed action/cart bar | `bg-card` `.fixed-bar` or `bg-primary` CTA | `border-t` | Sits above nav with `.bottom-above-nav` |
| Footer | `bg-muted/50` `.brand-footer` | `border-t` | Compact |

## Component Patterns
- Buttons: primary `bg-primary text-primary-foreground rounded-md hover:bg-primary/90`; secondary `bg-secondary text-secondary-foreground`; outline `border bg-card`; pale blue only for "selected/new" accents. Busy → `.is-busy` + spinner, disabled → `opacity-50`
- Focus: `ring-2 ring-ring ring-offset-2` (`.focus-ring`) on every interactive element
- Inputs: `h-10 rounded-md border-input bg-card`, focus `border-primary ring-ring/30`
- Switches: checked `bg-primary`, unchecked `bg-input`
- Cards: `.surface-card` (+ `.surface-card-hover`); KPI `.ent-kpi`; toolbar `.ent-toolbar`
- Chips: `.chip` / `.chip-active` (pale-blue fill, navy text). Badges: `badge-success/warning/info/destructive/brand/lime` on `ent-pill`
- Tables: `.ent-th` (muted header), `.ent-td`, `.ent-table-row`; numbers `.num`, IDs `font-mono`
- Skeleton: `.skeleton`, `.skeleton-text`, `.skeleton-title`, `.skeleton-circle`, inside `.skeleton-card` — replaces every "Đang tải…"
- State screens (sign-in, no-access, empty, error, partner notice): `.state-screen > .state-card` (or `.state-inline`) → `.state-icon[-muted|-warning|-destructive|-success]` → `.state-title` → `.state-desc` → `.state-actions` (primary + outline)

## Mobile
- `--header-h` 3.5rem, `--bottom-nav-h` 4rem, `--fixed-bar-h` 4.5rem, `--safe-bottom/--safe-top` from env()
- Offsets: `.pb-bottom-nav`, `.pb-fixed-bar`, `.pb-fixed-stack`, `.pb-safe`, `.pt-safe`, `.top-header`
- Never stack two fixed bars without `.bottom-above-nav` + `.pb-fixed-stack`

## Motion
- Entrance `fade-rise` 200ms, `kpi-in` 300ms, `row-in` 250ms, sheets `sheet-up` 220ms
- Hover/press `transition-smooth` 200ms; skeleton `shimmer` 1.4s (off for reduced motion)
- OTP error `otp-shake`; success `pulse-soft`

## Constraints
- Vietnamese UI; keep all routes, copy and features; no new features or backend changes
- Token-only styling; no raw hex/rgb in components; no gradients beyond `bg-gradient-primary` on hero CTA
- Status colors are functional only; primary blue never used for errors in place of `destructive`

## Signature Detail
The "active bar" — a 4px pill marking the selected bottom-nav tab, chip and accent rule — the one bright note against disciplined blue, navy and white.
