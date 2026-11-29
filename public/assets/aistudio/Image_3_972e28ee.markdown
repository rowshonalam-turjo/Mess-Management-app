---
name: Obsidian Glass
colors:
  surface: '#0f131c'
  surface-dim: '#0f131c'
  surface-bright: '#353943'
  surface-container-lowest: '#0a0e17'
  surface-container-low: '#181b25'
  surface-container: '#1c1f29'
  surface-container-high: '#262a34'
  surface-container-highest: '#31353f'
  on-surface: '#dfe2ef'
  on-surface-variant: '#bbcabf'
  inverse-surface: '#dfe2ef'
  inverse-on-surface: '#2c303a'
  outline: '#86948a'
  outline-variant: '#3c4a42'
  surface-tint: '#4edea3'
  primary: '#4edea3'
  on-primary: '#003824'
  primary-container: '#10b981'
  on-primary-container: '#00422b'
  inverse-primary: '#006c49'
  secondary: '#b9c8de'
  on-secondary: '#233143'
  secondary-container: '#39485a'
  on-secondary-container: '#a7b6cc'
  tertiary: '#ffb2b7'
  on-tertiary: '#67001b'
  tertiary-container: '#ff7886'
  on-tertiary-container: '#780021'
  error: '#ffb4ab'
  on-error: '#690005'
  error-container: '#93000a'
  on-error-container: '#ffdad6'
  primary-fixed: '#6ffbbe'
  primary-fixed-dim: '#4edea3'
  on-primary-fixed: '#002113'
  on-primary-fixed-variant: '#005236'
  secondary-fixed: '#d4e4fa'
  secondary-fixed-dim: '#b9c8de'
  on-secondary-fixed: '#0d1c2d'
  on-secondary-fixed-variant: '#39485a'
  tertiary-fixed: '#ffdadb'
  tertiary-fixed-dim: '#ffb2b7'
  on-tertiary-fixed: '#40000d'
  on-tertiary-fixed-variant: '#92002a'
  background: '#0f131c'
  on-background: '#dfe2ef'
  surface-variant: '#31353f'
typography:
  display-lg:
    fontFamily: Plus Jakarta Sans
    fontSize: 36px
    fontWeight: '700'
    lineHeight: 44px
    letterSpacing: -0.02em
  display-lg-mobile:
    fontFamily: Plus Jakarta Sans
    fontSize: 28px
    fontWeight: '700'
    lineHeight: 34px
    letterSpacing: -0.02em
  headline-lg:
    fontFamily: Plus Jakarta Sans
    fontSize: 24px
    fontWeight: '600'
    lineHeight: 32px
    letterSpacing: -0.01em
  headline-md:
    fontFamily: Plus Jakarta Sans
    fontSize: 20px
    fontWeight: '600'
    lineHeight: 28px
    letterSpacing: -0.01em
  headline-sm:
    fontFamily: Plus Jakarta Sans
    fontSize: 18px
    fontWeight: '600'
    lineHeight: 24px
  body-lg:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: '400'
    lineHeight: 24px
  body-md:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 20px
  body-sm:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: '400'
    lineHeight: 16px
  counter-xl:
    fontFamily: Inter
    fontSize: 32px
    fontWeight: '700'
    lineHeight: 38px
    letterSpacing: -0.03em
  counter-lg:
    fontFamily: Inter
    fontSize: 22px
    fontWeight: '600'
    lineHeight: 28px
    letterSpacing: -0.02em
  label-lg:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: '600'
    lineHeight: 20px
    letterSpacing: 0.01em
  label-md:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: '500'
    lineHeight: 16px
    letterSpacing: 0.02em
  label-sm:
    fontFamily: Inter
    fontSize: 10px
    fontWeight: '600'
    lineHeight: 14px
    letterSpacing: 0.06em
rounded:
  sm: 0.25rem
  DEFAULT: 0.5rem
  md: 0.75rem
  lg: 1rem
  xl: 1.5rem
  full: 9999px
spacing:
  gutter: 1rem
  gutter-mobile: 0.75rem
  margin: 1.5rem
  margin-mobile: 1rem
  space-xs: 0.25rem
  space-sm: 0.5rem
  space-md: 1rem
  space-lg: 1.5rem
  space-xl: 2rem
---

## Brand & Style

The design system establishes a high-precision, atmospheric mobile-first experience for shared mess and communal meal management. Designed for urban housemates, hostel residents, and rotating meal administrators, the aesthetic balances the disciplined utility of fintech ledgers with the tactile satisfaction of modern translucent surfaces.

The visual style blends **Dark Glassmorphism** with **Neo-Tactile utility**:
- **Atmospheric Depth:** Layered obsidian foundations punctuated by frosted glass overlays, evoking a luminous control center.
- **Instrument Precision:** Financial and meal counters are treated as mission-critical data, using high-visibility emerald accents and structured tabular metrics.
- **Tactile Soft Glows:** Ambient emerald backlights illuminate active balances and confirmed meals, while low-friction frosted panels keep dense accounting readable under variable ambient lighting.
- **Tone:** Authoritative, effortless, transparent, and frictionless.

## Colors

The palette relies on deep oceanic obsidians to minimize eye strain and battery drain on mobile OLED screens, paired with piercing mint-emerald highlights for positive affirmations and settlement states.

- **Primary (`#10B981` / Emerald):** Drives primary confirm buttons, meal attendance check-ins, paid deposit statuses, and active toggles. Complement with `#34D399` for hover/active glow edges and `#059669` for pressed surfaces.
- **Secondary (`#94A3B8` / Cool Slate):** Governs structural framing, inactive navigation labels, micro-dividers, and auxiliary data points. Supported by `#64748B` for subdued metadata.
- **Tertiary (`#F43F5E` / Electric Rose):** Reserved strictly for negative alerts, overdue payments, missed meal drop-offs, and critical system warnings. Accompanied by `#F59E0B` (Amber) for pending approvals, grocery reconciliations, and grace periods.
- **Neutral Foundation (`#090D16` / Deep Obsidian):** Forms the foundational viewport base. Progressive surface tiers rise through `#0D131F` (canvas backdrop) and `#131B2E` (frosted substrate base).
- **Glass Borders & Sheen:** Defined via `rgba(255, 255, 255, 0.08)` for primary boundaries, with specular highlights along top card edges at `rgba(255, 255, 255, 0.14)`.

## Typography

The type system pairs the punchy, modern geometry of **Plus Jakarta Sans** for prominent headers with the rigorous clarity of **Inter** for dense transactional tables, rosters, and operational states.

- **Tabular Numerics:** All currency tallies, daily meal counts, individual balance sheets, and meal rates must force `font-feature-settings: "tnum" 1, "cv05" 1`. This stops visual jitter during dynamic meal counter incrementation.
- **Hierarchy Rules:**
  - `display-lg` & `headline-*` are reserved for current active dates, mess month-end totals, and header titles.
  - `counter-*` styles handle the central interactive counter widgets (e.g., Lunch: [ 0 | 1 | 2 ]).
  - `label-sm` is rendered in uppercase with wide tracking for status tokens (e.g., "SUPER ADMIN", "UNPAID", "OFF-MEAL").

## Layout & Spacing

The layout operates on a strict **4px/8px incremental grid**, optimized for one-thumb mobile control within fixed viewport boundaries:

- **Mobile Viewport Shell:** Constrain main layout to a single-column fluid shell with a max-width of `480px` centered on desktop viewports. Outer canvas margins default to `margin-mobile` (`1rem` / `16px`).
- **Touch Target Integrity:** Every clickable meal toggle, segmented tab, and list action must conform to an absolute minimum touch zone of `44x44px`, maintaining at least `space-xs` (`4px`) between target footprints.
- **Vertical Scannability:** Dashboard sections (Meal Toggles, Expense Feed, Shared Deposit Pool) stack vertically with consistent `space-lg` (`1.5rem` / `24px`) division. Internal list rows within glass panels use `space-md` (`1rem`) vertical padding to optimize data density without visual crowding.
- **Fixed Navigation / Action Bar:** Floating navigation dock fixed at the bottom with safe area insets, elevated over background content with an underlying gradient vignette.

## Elevation & Depth

Visual hierarchy uses a calibrated multi-tier translucent glass model. Depth is established via layered background blurs and micro-highlights rather than heavy, opaque shadows:

- **Canvas Foundation:** Base surface `#090D16` overlaid with two static subtle radial gradients: an emerald tint (`rgba(16, 185, 129, 0.05)`) pinned to the top-right corner, and a deep indigo/slate wash (`rgba(30, 41, 59, 0.15)`) centered mid-screen.
- **Surface Level 1 (Base Cards & Feed Panels):**
  - Background: `rgba(19, 27, 46, 0.65)`
  - Backdrop Filter: `blur(16px) saturate(180%)`
  - Border: `1px solid rgba(255, 255, 255, 0.07)`
  - Shadow: `0 8px 32px 0 rgba(0, 0, 0, 0.36)`
- **Surface Level 2 (Floating Modals, Drawers & Segmented Bars):**
  - Background: `rgba(24, 34, 58, 0.78)`
  - Backdrop Filter: `blur(24px) saturate(190%)`
  - Border: `1px solid rgba(255, 255, 255, 0.12)`
  - Upper Rim Sheen: An inset top border `inset 0 1px 0 0 rgba(255, 255, 255, 0.18)`
  - Shadow: `0 16px 40px -8px rgba(0, 0, 0, 0.5)`
- **Active State Glows (Luminescent Nodes):**
  - Applied to active meal switches and primary action buttons.
  - Box Shadow: `0 0 20px 2px rgba(16, 185, 129, 0.35), 0 4px 12px rgba(0, 0, 0, 0.4)`
- **Warning & Overdue Glows:**
  - Applied to critical balances and payment reminders.
  - Box Shadow: `0 0 18px 1px rgba(244, 63, 94, 0.28)`

## Shapes

The geometric framework applies disciplined, ergonomic curvature:

- **Standard Containers (`roundedness: 2` / `0.5rem` / `8px`):** Used for internal list items, nested input fields, and tabular matrix cells.
- **Compound Glass Cards (`rounded-lg` / `1rem` / `16px`):** Primary enclosure for meal planning cards, user profile balances, and grocery tally blocks.
- **Modal Sheets & Overlays (`rounded-xl` / `1.5rem` / `24px`):** Applied exclusively to the top corners of swipeable bottom sheets and full checkout summaries.
- **Pill Geometry (Full Capsule):** Applied to role badges, segmented controls, quick increment counters `(+/-)`, and primary action buttons to communicate quick tap affordances.

## Components

### Buttons
- **Primary (Confirm / Add Deposit):** Full pill shape. Background is a vibrant linear gradient from `#10B981` to `#059669`. White text (`#FFFFFF`) in `label-lg`, drop shadow with emerald radiance. On active press: scale down to `0.97` with brightness `1.1`.
- **Secondary / Glass Button:** Full pill shape. Background is `rgba(255, 255, 255, 0.06)`, border `1px solid rgba(255, 255, 255, 0.1)`. Text in `#94A3B8`. Hover/active shifts background to `rgba(255, 255, 255, 0.12)` and text to `#F8FAFC`.
- **Danger (Report Absence / Penalty):** Semi-translucent rose fill `rgba(244, 63, 94, 0.12)`, border `1px solid rgba(244, 63, 94, 0.3)`, text in `#F43F5E`.

### Segmented Controls & Pills
- **Container:** Track filled with `rgba(13, 19, 31, 0.8)`, inset border `1px solid rgba(255, 255, 255, 0.05)`, capsule-shaped with `4px` inner padding.
- **Active Indicator:** Smooth sliding pill with background `rgba(255, 255, 255, 0.12)`, border `1px solid rgba(255, 255, 255, 0.16)`, text `#34D399` with font weight `600`.

### Meal Stepper / Counter Widget
- **Layout:** Horizontal compact glass pill housing negative `(-)` stepper, tabular value display, and positive `(+)` stepper.
- **Visuals:** Stepper buttons are `32x32px` circular touch targets with subtle glass surfaces. Inactive meal count displays `#64748B`; non-zero meal count transitions container border to `#10B981` with emerald number glow.

### Badges & Role Indicators
- **Super Admin:** Pill badge, background `rgba(16, 185, 129, 0.15)`, text `#34D399`, border `1px solid rgba(52, 211, 153, 0.3)`.
- **Monthly Admin / Manager:** Pill badge, background `rgba(245, 158, 11, 0.15)`, text `#FBBF24`, border `1px solid rgba(245, 158, 11, 0.3)`.
- **Due / Unpaid:** Capsule badge, background `rgba(244, 63, 94, 0.15)`, text `#FB7185`, border `1px solid rgba(244, 63, 94, 0.3)`.

### Cards & Glass Ledger Rows
- **Member Ledger Row:** Glass surface at Level 1. Features member avatar with glass border, member name and role stack on the left, daily meal pill indicator in the center, and dynamic running balance aligned to the right utilizing `counter-lg` with monospaced tabular figures.
- **Card Separators:** Replaced by empty space (`space-sm`) or delicate dividers: `1px` linear gradient from `transparent` through `rgba(255, 255, 255, 0.08)` to `transparent`.

### Inputs & Date Selection
- **Form Inputs:** Background `rgba(13, 19, 31, 0.6)`, `1px solid rgba(255, 255, 255, 0.09)`, text `#F8FAFC`, placeholder `#64748B`. Focus state triggers border transition to `#10B981` accompanied by `0 0 0 3px rgba(16, 185, 129, 0.15)`.
- **Date Strip:** Horizontal scrolling pill carousel. Active day features frosted glass elevation with an emerald underline dot and bright white headline text.