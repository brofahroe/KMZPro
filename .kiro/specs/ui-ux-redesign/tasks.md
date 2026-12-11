# Implementation Plan: KMZPro UI/UX Redesign

## Overview

Implementasi redesign visual dan UX KMZPro secara bertahap dalam satu file `public/index.html`. Semua perubahan bersifat presentational (CSS + micro-interaction JS) tanpa menyentuh logika bisnis atau API backend. Urutan wave mengikuti dependency: token system harus selesai sebelum komponen, komponen statik sebelum komponen interaktif, interaktif sebelum animasi global.

## Tasks

- [x] 1.1 Replace existing `:root` CSS variables block with the extended token set: 4 surface levels (`--bg`, `--surface`, `--surface-2`, `--surface-3`, `--surface-glass`), 2 border strengths, 3 text levels, glow/border variants for primary and success, radius scale (sm/md/lg/xl/pill), shadow/elevation scale (sm/md/lg/glow), and transition duration tokens (fast/base/slow)
  _Requirements: 1.1_

- [x] 1.2 Audit all hard-coded color and spacing values in the `<style>` block and replace them with the corresponding CSS variable references
  _Requirements: 1.2_

- [x] 2.1 Replace the flat `border-bottom` on `.app-header` with a gradient border-bottom via pseudo-element or `border-image` running from transparent → `var(--primary-border)` → transparent
  _Requirements: 2.1_

- [x] 2.2 Add `letter-spacing: -0.02em` and `text-shadow: 0 0 24px rgba(56,189,248,0.4)` to the brand name "KMZPro" in `.app-header h1`
  _Requirements: 2.2_

- [x] 2.3 Add a 3s shimmer keyframe animation (`@keyframes suite-shimmer`) to the `.suite-pill` border-color for a subtle animated glow effect
  _Requirements: 2.3_

- [x] 2.4 Update header background to `rgba(9,15,31,0.90)` with `backdrop-filter: blur(20px)` and `-webkit-backdrop-filter: blur(20px)`
  _Requirements: 2.1_

- [x] 3.1 Change `.tabs` from `flex-wrap: wrap` to `overflow-x: auto; scrollbar-width: none; flex-wrap: nowrap` to prevent wrapping on medium screens
  _Requirements: 3.1_

- [x] 3.2 Apply glassmorphism to `.tabs` container: `background: rgba(9,15,31,0.6)` and `backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px)`
  _Requirements: 3.4_

- [x] 3.3 Update `.tab-btn.active` to use gradient background (`135deg, #38bdf8, #0284c7`), glow `box-shadow`, and `transform: translateY(-1px)`
  _Requirements: 3.2_

- [x] 3.4 Add `.tab-btn:hover:not(.active)` with glass background, `color: var(--text)`, `transform: translateY(-1px)`, using `transition: all var(--t-base)`
  _Requirements: 3.3_

- [x] 4.1 Replace `grid-template-columns: repeat(7, 1fr)` with `display: flex; overflow-x: auto; scroll-snap-type: x mandatory; scrollbar-width: none` on `.bottom-nav`
  _Requirements: 4.1_

- [x] 4.2 Set `min-width: 56px; scroll-snap-align: center` on each `.bottom-nav-btn`
  _Requirements: 4.1_

- [x] 4.3 Redesign `.bottom-nav-btn.active` indicator from a static pseudo-element line to a smooth scaling pill animation via CSS `transform: scaleX`
  _Requirements: 4.2_

- [x] 4.4 Update bottom-nav background to `rgba(9,15,31,0.95)` with `backdrop-filter: blur(20px)` and replace flat `border-top` with a gradient `border-image`
  _Requirements: 4.3_

- [x] 5.1 Update `.card` base styles: `background: var(--surface)`, `border: 1px solid var(--border-2)`, `box-shadow: var(--shadow-md)`, `border-left: 2px solid transparent`
  _Requirements: 5.1_

- [x] 5.2 Add `.card:hover` with `border-left-color: var(--primary)` and `transition: border-left-color var(--t-base)`
  _Requirements: 5.2_

- [x] 5.3 Add `.card-glass` class: `background: var(--surface-glass)`, `backdrop-filter: blur(8px)`, `-webkit-backdrop-filter: blur(8px)`, `border: 1px solid var(--primary-border)`
  _Requirements: 5.1_

**Checkpoint A** — Token, header, tabs, cards selesai. Visual smoke test di browser sebelum lanjut ke komponen interaktif.

- [x] 6.1 Add `@keyframes shimmer-bg` animation (opacity pulse 0.03→0.07) and apply to default dropzone state background
  _Requirements: 6.1_

- [x] 6.2 Add `.dropzone:hover` state: `border-style: solid`, `border-color: var(--primary-border)`, and `transform: scale(1.08)` on dropzone icon
  _Requirements: 6.2_

- [x] 6.3 Update `.dropzone.dragover` with pulse `@keyframes` animation (border-color oscillates) and `background: rgba(56,189,248,0.10)`
  _Requirements: 6.3_

- [x] 6.4 Add `.dropzone.loaded` class (green border, success background, animated checkmark SVG scale 0→1) and update JS file-select/drop handlers to apply this class
  _Requirements: 6.4_

- [x] 7.1 Update `.btn-primary`: gradient background `135deg, #38bdf8, #0ea5e9`; `color: #04111f`; `box-shadow: 0 4px 14px rgba(56,189,248,0.25)`;  `letter-spacing: 0.01em`; `transition: all var(--t-base)`
  _Requirements: 7.1, 7.7_

- [x] 7.2 Add `.btn-primary:hover:not(:disabled)`: `box-shadow: 0 6px 22px rgba(56,189,248,0.42)`; `transform: translateY(-1px)`
  _Requirements: 7.3_

- [x] 7.3 Update `.btn-success`: gradient background `135deg, #22c55e, #16a34a`; `color: #031a0d`; `box-shadow: 0 4px 14px rgba(34,197,94,0.22)`
  _Requirements: 7.2_

- [x] 7.4 Add `.btn-success:hover:not(:disabled)`: `box-shadow: 0 6px 22px rgba(34,197,94,0.38)`; `transform: translateY(-1px)`
  _Requirements: 7.3_

- [x] 7.5 Update global `button:active:not(:disabled)` to `transform: scale(0.96)`
  _Requirements: 7.4_

- [x] 7.6 Update `.btn-secondary:hover:not(:disabled)`: `border-color: var(--border-focus)`, `color: var(--text)`, `background: var(--surface-3)`
  _Requirements: 7.5_

- [x] 8.1 Set consistent height `40px` on all form `input[type="number"]`, `input[type="text"]`, and `select` elements, and update background to `var(--surface-2)`
  _Requirements: 8.1, 8.2_

- [x] 8.2 Standardise all `.form-group label` styles: `font-size: 0.74rem; text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-2)`
  _Requirements: 8.3_

- [x] 8.3 Add custom SVG chevron to all `select` elements via `appearance: none` + `background-image` to replace the default browser arrow
  _Requirements: 8.1_

**Checkpoint B** — Dropzones, buttons, forms selesai. Upload file KMZ di Tab 1 dan verifikasi success state dropzone dan button hover states.

- [x] 9.1 Apply glassmorphism to `.kpi`: `background: var(--surface-glass)`, `backdrop-filter: blur(10px)`, `border-top: 2px solid var(--primary)`, `box-shadow: var(--shadow-sm)`
  _Requirements: 9.1_

- [x] 9.2 Apply gradient text to `.kpi .value`: `background: linear-gradient(135deg, var(--primary), #7dd3fc)`, `-webkit-background-clip: text`, `-webkit-text-fill-color: transparent`, `font-weight: 800`
  _Requirements: 9.2_

- [x] 9.3 Write `animateCountUp(element, target, duration = 600)` JS helper using `requestAnimationFrame` and wire it to all `.kpi .value` elements after each successful API response
  _Requirements: 9.3_

- [x] 10.1 Add CSS zebra striping: `tbody tr:nth-child(even) { background: rgba(255,255,255,0.015); }` and update `tbody tr:hover` to `rgba(56,189,248,0.04)` with `transition: background var(--t-fast)`
  _Requirements: 10.1_

- [x] 10.2 Add `box-shadow: 0 2px 8px rgba(0,0,0,0.5)` to `thead th` sticky header
  _Requirements: 10.2_

- [x] 10.3 Add SVG empty-state block (simple illustration + "Belum ada data" text) rendered as a full-width `<tr>` inside `<tbody>` when table has no rows; update all JS table-population functions to show/hide it
  _Requirements: 10.3_

- [x] 10.4 Style `.table-wrap` scrollbar: `::-webkit-scrollbar` `width/height: 6px`, transparent track, `var(--border-2)` thumb with `border-radius: 999px`
  _Requirements: 13.2_

- [x] 11.1 Restyle `#alertBox` to always be rendered using CSS transitions on `opacity`, `max-height` (0→80px), and `transform: translateY(-6px→0)` with `.visible` class as trigger
  _Requirements: 11.1_

- [x] 11.2 Add a close button (`×`) inside `#alertBox` wired to remove the `.visible` class
  _Requirements: 11.3_

- [x] 11.3 Write `showAlert(message, type, autoDismiss)` JS helper, wire it to replace all existing `alertBox.style.display` calls, and implement 6s auto-dismiss for `info` type
  _Requirements: 11.2, 11.3_

- [x] 11.4 Prefix alert messages with type icon (✅ for `info`, ❌ for `error`) in the `showAlert` helper
  _Requirements: 11.4_

**Checkpoint C** — KPI cards, tables, alerts selesai. Full Tab 1 workflow: upload → proses → verifikasi countUp animation dan alert toast.

- [x] 12.1 Write `setButtonLoading(btn, isLoading, text = 'Memproses...')` JS helper with inline spinner SVG; apply to all analysis and export buttons (`btnAnalyze`, `btnMfPreview`, `btnCleanPreview`, etc.)
  _Requirements: 12.1_

- [x] 12.2 Add `.skeleton` CSS class with `@keyframes shimmer` (sliding gradient `var(--surface-2) → var(--surface-3) → var(--surface-2)`, 800px width, 1.5s infinite)
  _Requirements: 12.2_

- [x] 12.3 Write `showSkeletons(container, count)` and `hideSkeletons(container)` JS helpers; call `showSkeletons` at start of each analysis and `hideSkeletons` just before rendering real KPI data
  _Requirements: 12.2_

- [x] 13.1 Update `body` background to three radial gradients: top-left (primary 10%), top-right (success 6%), bottom-center (primary 4%), over `var(--bg)`
  _Requirements: 13.1_

- [x] 13.2 Add global `::-webkit-scrollbar` rules (7px, transparent track, `var(--border-2)` thumb, `border-radius: 999px`) to the `<style>` block
  _Requirements: 13.2_

- [x] 13.3 Redesign `.subview-bar` active switcher to use a sliding pill via CSS `::before` pseudo-element on `.subview-switch`, positioned absolutely and updated via JS `click` handler
  _Requirements: 13.3_

**Checkpoint D** — Semua komponen selesai. Full regression test: 8 tab, mobile bottom nav (360px viewport), PWA install prompt, download Excel Tab 1 & CSV Tab 2.

## Notes

- Semua perubahan ada dalam satu file `public/index.html` — tidak ada file baru yang dibuat.
- Urutan implementasi mengikuti dependency: token (1.x) harus ada sebelum komponen apa pun menggunakannya.
- Gunakan `transform` dan `opacity` untuk semua animasi agar tidak trigger layout reflow.
- Setiap `backdrop-filter` wajib disertai `-webkit-backdrop-filter` untuk Safari/iOS.
- Simpan backup `index.html` atau commit git sebelum mulai wave pertama.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2"] },
    { "id": 1, "tasks": ["2.1", "2.2", "2.3", "2.4", "3.1", "3.2", "3.3", "3.4", "4.1", "4.2", "4.3", "4.4", "5.1", "5.2", "5.3"] },
    { "id": 2, "tasks": ["6.1", "6.2", "6.3", "6.4", "7.1", "7.2", "7.3", "7.4", "7.5", "7.6", "8.1", "8.2", "8.3"] },
    { "id": 3, "tasks": ["9.1", "9.2", "9.3", "10.1", "10.2", "10.3", "10.4", "11.1", "11.2", "11.3", "11.4"] },
    { "id": 4, "tasks": ["12.1", "12.2", "12.3", "13.1", "13.2", "13.3"] }
  ]
}
```
