# Requirements Document

## Introduction

KMZPro adalah PWA FTTH toolkit dengan 8 tab fungsional. Aplikasi ini sudah berjalan dengan baik secara fungsional; requirements ini mendefinisikan standar visual dan UX yang harus dipenuhi setelah redesign.

---

## Requirements

### 1. Design Token System

**1.1** WHEN the application renders, THE system SHALL apply a unified CSS variable design token system covering surfaces (4 levels), borders (2 strengths), text (3 weights), accent colors (primary/success/warning/danger with glow variants), radius scale (sm/md/lg/xl/pill), shadow/elevation scale (sm/md/lg/glow), and transition durations (fast/base/slow).

**1.2** WHEN any component references a color or spacing value, THE system SHALL use CSS variables from the token system instead of hard-coded values, ensuring a single source of truth for future theming.

---

### 2. App Header

**2.1** WHEN the page loads, THE app header SHALL display a gradient `border-bottom` running from `var(--primary-border)` at center to transparent at both ends, replacing the flat single-color border.

**2.2** WHEN the app header renders, THE brand name "KMZPro" SHALL have a subtle text-shadow glow (`rgba(56,189,248,0.4)`) and tighter letter-spacing (`-0.02em`) for a premium typographic feel.

**2.3** WHEN the suite pill renders, THE pill SHALL animate with a shimmer keyframe (3s loop) on its border to draw attention without being distracting.

**2.4** WHEN the header renders on mobile (≤768px), THE app subtitle SHALL remain hidden (already implemented) and no layout shift SHALL occur.

---

### 3. Desktop Tab Navigation

**3.1** WHEN the tab container renders, THE tabs container SHALL use `overflow-x: auto` with `scrollbar-width: none` and NO `flex-wrap`, preventing tab wrapping to a second row on medium-width screens.

**3.2** WHEN a tab is active, THE active tab button SHALL display a linear gradient background (`135deg, #38bdf8, #0284c7`), a glow `box-shadow`, and a `transform: translateY(-1px)` lift effect.

**3.3** WHEN a non-active tab is hovered, THE tab button SHALL smoothly transition (`var(--t-base)`) to a glass background and `transform: translateY(-1px)`, then back on mouse-leave.

**3.4** WHEN the tabs container renders, THE container background SHALL use `backdrop-filter: blur(12px)` glassmorphism styling.

---

### 4. Mobile Bottom Navigation

**4.1** WHEN the application renders on mobile (≤768px), THE bottom navigation SHALL use `display: flex` with `overflow-x: auto` and `scroll-snap-type: x mandatory` instead of a 7-column CSS grid, preventing label clipping on 360px screens.

**4.2** WHEN a bottom-nav button is active, THE active indicator SHALL be an animated pill that scales smoothly from dot to pill, using `var(--primary)` color.

**4.3** WHEN the bottom-nav renders, THE container background SHALL apply `backdrop-filter: blur(20px)` and the top border SHALL use a gradient from transparent to `var(--primary-border)` to transparent.

---

### 5. Card Hierarchy

**5.1** WHEN cards are used, THE system SHALL provide three card levels: `.card` (primary container), `.card-glass` (stat/KPI panels with glassmorphism), maintaining visual depth hierarchy.

**5.2** WHEN a `.card` is hovered, THE card SHALL show a subtle left-border accent (`border-left-color: var(--primary)`) via CSS transition, providing affordance without distraction.

---

### 6. Dropzone

**6.1** WHEN a dropzone is in its default state, THE dropzone SHALL display an animated shimmer background (opacity 0.03–0.07) and a consistent upload icon.

**6.2** WHEN a user hovers over a dropzone, THE border SHALL transition from dashed `var(--border-2)` to solid `var(--primary-border)` and the icon SHALL scale up by 8%.

**6.3** WHEN a file is being dragged over a dropzone, THE dropzone SHALL display a pulse animation and a solid `var(--primary)` border with `rgba(56,189,248,0.10)` background.

**6.4** WHEN a file has been successfully loaded into a dropzone, THE dropzone border SHALL turn `var(--success)` green and a checkmark icon SHALL animate in (scale 0→1 over 0.2s), indicating success state.

---

### 7. Buttons

**7.1** WHEN a `.btn-primary` button is rendered, THE button SHALL display a linear gradient background (`135deg, #38bdf8, #0ea5e9`) with a glow `box-shadow`.

**7.2** WHEN a `.btn-success` button is rendered, THE button SHALL display a linear gradient background (`135deg, #22c55e, #16a34a`) with a green glow `box-shadow`.

**7.3** WHEN any enabled button is hovered, THE button SHALL lift (`transform: translateY(-1px)`) and increase `box-shadow` intensity, with `var(--t-base)` transition.

**7.4** WHEN any button is pressed (`:active`), THE button SHALL scale down to `transform: scale(0.96)` for tactile feedback.

**7.5** WHEN a `.btn-secondary` button is hovered, THE border SHALL shift to `var(--border-focus)` and text to `var(--text)` with `var(--t-base)` transition.

---

### 8. Form Inputs

**8.1** WHEN form inputs and selects render, THEY SHALL have a consistent height of `40px` and use `var(--surface-2)` background (not `var(--bg)`).

**8.2** WHEN a form input or select receives focus, THE element SHALL display `border-color: var(--primary)` and `box-shadow: 0 0 0 3px var(--primary-glow)`.

**8.3** WHEN form labels render, THEY SHALL be uppercase, `0.74rem`, `letter-spacing: 0.06em`, and `color: var(--text-2)` consistently across all form groups.

---

### 9. KPI Cards

**9.1** WHEN KPI cards render, THE `.kpi` class SHALL use glassmorphism styling (`var(--surface-glass)` + `backdrop-filter: blur(10px)`) with a `border-top: 2px solid var(--primary)` accent line.

**9.2** WHEN KPI value text renders, THE `.kpi .value` SHALL display using gradient text (`linear-gradient(135deg, var(--primary), #7dd3fc)` via `-webkit-background-clip: text`) for the primary numeric values.

**9.3** WHEN KPI data is first rendered after a successful analysis, THE numeric values SHALL animate from 0 to their final value using a countUp animation over 600ms.

---

### 10. Tables

**10.1** WHEN table rows render, THE even rows SHALL have a very subtle zebra background (`rgba(255,255,255,0.015)`) and hover rows SHALL transition to `rgba(56,189,248,0.04)`.

**10.2** WHEN the table header is sticky and content is scrolled, THE `thead` SHALL display a `box-shadow: 0 2px 8px rgba(0,0,0,0.5)` to visually separate it from scrolling rows.

**10.3** WHEN a table has no data, THE table SHALL display an SVG empty-state illustration with a descriptive "Belum ada data" message instead of an empty `<tbody>`.

---

### 11. Alert Box

**11.1** WHEN an alert is shown, THE alert box SHALL animate in using CSS transitions on `opacity`, `max-height`, and `transform: translateY` (no abrupt `display: none/block` swap).

**11.2** WHEN an info-type alert is shown, THE alert SHALL automatically dismiss after 6 seconds with a fade-out animation.

**11.3** WHEN an error-type alert is shown, THE alert SHALL remain visible until the user clicks a close button (×).

**11.4** WHEN any alert renders, THE alert SHALL include a type icon (✅ for info, ❌ for error) on the left side of the message.

---

### 12. Loading State

**12.1** WHEN a processing button is clicked and awaiting an API response, THE button text SHALL change to an inline spinner SVG + "Memproses..." and the button SHALL be disabled.

**12.2** WHEN analysis results are loading, THE KPI grid area SHALL display skeleton shimmer placeholder cards (animated shimmer keyframe) until real data arrives.

---

### 13. Background & Global Polish

**13.1** WHEN the page background renders, THE body SHALL use three radial gradients (top-left primary, top-right success, bottom-center subtle primary) over `var(--bg)` for depth.

**13.2** WHEN any scrollable container renders, THE `::-webkit-scrollbar` SHALL be styled: 7px wide, transparent track, `var(--border-2)` thumb with `border-radius: 999px`.

**13.3** WHEN the subview-bar tab switcher renders, THE active button SHALL use an animated sliding pill indicator (CSS `::before` pseudo-element) instead of a static background color swap.

---

## Glossary

| Term | Definition |
|---|---|
| **Design Token** | CSS custom property (variable) yang menyimpan nilai desain seperti warna, spasi, radius, dan transisi |
| **Glassmorphism** | Efek visual yang menggabungkan background semi-transparan dengan `backdrop-filter: blur()` |
| **Micro-interaction** | Animasi atau transisi kecil yang memberikan feedback visual pada aksi pengguna (hover, click, drag) |
| **Skeleton Loader** | Placeholder animasi berbentuk block abu-abu yang muncul saat konten sedang dimuat |
| **CountUp** | Animasi angka yang bergerak dari 0 ke nilai target saat pertama kali ditampilkan |
| **KPI Card** | Kartu statistik kecil yang menampilkan metrik ringkasan (jumlah pole, panjang kabel, dll) |
| **Dropzone** | Area upload file yang mendukung drag-and-drop |
| **Tab Navigation** | Navigasi utama antar 8 fitur aplikasi (desktop: horizontal tab bar; mobile: bottom nav) |
| **Bottom Nav** | Navigasi bawah layar yang muncul di tampilan mobile (≤768px) |
| **Subview Bar** | Switcher "Alat / Cara Penggunaan" di dalam masing-masing tab |
| **PWA** | Progressive Web App — aplikasi web yang dapat diinstal di device seperti native app |
| **FTTH** | Fiber To The Home — teknologi jaringan serat optik hingga ke rumah pelanggan |
