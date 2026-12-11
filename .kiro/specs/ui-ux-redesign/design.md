# KMZPro UI/UX Redesign — Design Document

## Overview

KMZPro adalah PWA FTTH toolkit monolith (1 file `index.html` ≈ 300 KB, 7369 baris) dengan 8 tab fungsional. Aplikasi ini sudah berjalan dengan baik secara fungsional, namun tampilan visualnya belum mencapai potensi premiumnya. Redesign ini memperhalus setiap lapisan visual dan interaksi tanpa menyentuh logika bisnis atau API backend.

**Prinsip desain:**
1. **Depth** — hierarki visual yang jelas lewat elevasi, blur, dan warna
2. **Motion** — micro-interaction yang terasa responsif tanpa mengganggu
3. **Density** — informasi padat tapi tidak sesak; whitespace strategis
4. **Consistency** — satu design token system dipakai di semua komponen

---

## Audit Kondisi Saat Ini

### Masalah Struktural
| Area | Masalah |
|---|---|
| Tab navigation (desktop) | `flex-wrap` menyebabkan tab bisa patah ke baris kedua di layar medium; tidak ada overflow scroll |
| Tab navigation (mobile) | Bottom nav 7 item dalam `grid-template-columns: repeat(7, 1fr)` terlalu sempit di layar 360px; label terpotong |
| Cards | Semua card memiliki `border-radius: 14px` dan `padding: 20px` yang seragam — tidak ada hierarki kedalaman |
| Dropzone | Styling terlalu minimal; tidak ada animasi saat hover/drag |
| Buttons | `btn-primary` dan `btn-success` tidak memiliki hover state yang eksplisit |
| KPI grid | `.kpi` cards terasa flat, hanya background color berbeda |
| Form inputs | Tidak ada floating label atau visual grouping yang baik |
| Tables | Tidak ada row-striping alternatif; header sticky terasa terputus dari body |
| Alert box | `display: none / block` tanpa transisi |
| Loading state | Tidak ada skeleton loader atau progress indicator |
| Color system | `--surface-2: #273549` terlalu mirip dengan `--surface: #1e293b` di layar OLED |
| Typography | Font size range terlalu lebar (0.6rem s/d 1.5rem) tanpa skala yang konsisten |

### Potensi yang Belum Tergali
- Logo/brand icon bagus (SVG gradient) tapi brand header bisa lebih impactful
- Sudah ada `backdrop-filter: blur` di header dan bottom-nav — bisa diperluas ke cards
- Color palette (sky blue `#38bdf8`, green `#22c55e`) sudah on-brand tapi belum digunakan maksimal sebagai accent

---

## Architecture

Karena seluruh UI berada dalam satu `public/index.html`, semua perubahan dilakukan dalam file tersebut. Strategi:

```
index.html
├── <style> (CSS variables + component styles)   ← Semua token & komponen diupdate di sini
├── <body> markup                                 ← Tambah class baru, ubah struktur minor
└── <script> (JS interaksi)                       ← Tambah transisi, loading state, animasi
```

---

## Design Decisions

### 1. Design Token System (CSS Variables)

Token lama diperluas dengan skala yang lebih presisi:

```css
:root {
  /* Surfaces — lebih terdifferensiasi */
  --bg:        #090f1f;        /* lebih gelap untuk OLED */
  --surface:   #111827;        /* primary card */
  --surface-2: #1a2438;        /* nested/inner */
  --surface-3: #1e2d45;        /* hover state */
  --surface-glass: rgba(17, 24, 39, 0.72); /* glassmorphism */

  /* Borders */
  --border:    #1f2d45;
  --border-2:  #2d3f5c;        /* stronger border */
  --border-focus: #38bdf8;

  /* Text scale */
  --text:      #f0f6ff;
  --text-2:    #94a3b8;        /* muted */
  --text-3:    #4d6584;        /* disabled/placeholder */

  /* Accent */
  --primary:   #38bdf8;
  --primary-dark: #0ea5e9;
  --primary-glow: rgba(56, 189, 248, 0.20);
  --primary-border: rgba(56, 189, 248, 0.35);
  --success:   #22c55e;
  --success-glow: rgba(34, 197, 94, 0.18);
  --warning:   #f59e0b;
  --danger:    #ef4444;

  /* Radius scale */
  --r-sm:  6px;
  --r-md:  10px;
  --r-lg:  14px;
  --r-xl:  18px;
  --r-pill: 999px;

  /* Shadow / elevation scale */
  --shadow-sm: 0 2px 8px rgba(0, 0, 0, 0.35);
  --shadow-md: 0 6px 20px rgba(0, 0, 0, 0.45);
  --shadow-lg: 0 16px 40px rgba(0, 0, 0, 0.55);
  --shadow-glow: 0 0 24px var(--primary-glow);

  /* Transition */
  --t-fast:   0.1s ease;
  --t-base:   0.18s ease;
  --t-slow:   0.28s ease;
}
```

### 2. App Header — Brand Refresh

**Sekarang:** flat, tidak ada depth cue selain `border-bottom`.

**Redesign:**
- Gradient `border-bottom` dari `--primary` ke transparent (arah kiri-kanan)
- Brand name menggunakan `letter-spacing: -0.02em` untuk tampilan lebih tight
- Tambah subtle `text-shadow: 0 0 24px rgba(56,189,248,0.4)` pada `KMZPro`
- `suite-pill` → warna gradient border animasi (keyframe shimmer 3s)
- Header background lebih gelap: `rgba(9, 15, 31, 0.90)` dengan blur lebih kuat `blur(20px)`

```mermaid
graph LR
    subgraph Header
        A[Brand Icon\nGlow Shadow] --> B[KMZPro + Suite Pill\nShimmer Animate]
        B --> C[Subtitle\nHide on mobile]
        D[Offline Badge] --> E[Install Button\nGradient + Glow]
    end
```

### 3. Tab Navigation — Desktop

**Sekarang:** `flex-wrap` dengan styled buttons di dalam container `border-radius: 12px`.

**Redesign:**
- Container: `overflow-x: auto`, `scrollbar-width: none` (no wrap, horizontal scroll jika overflow)
- Background: `rgba(9, 15, 31, 0.6)` dengan `backdrop-filter: blur(12px)` → terasa seperti glass
- `tab-btn.active`: background linear gradient `135deg, #38bdf8 0%, #0284c7 100%` + `box-shadow: 0 4px 16px rgba(56,189,248,0.35)` + subtle `transform: translateY(-1px)`
- `tab-btn:hover`: `background: var(--surface-glass)` + `color: var(--text)` + `transform: translateY(-1px)` smooth
- Semua transisi: `all var(--t-base)` termasuk transform
- Tab icon: ukuran konsisten `17px × 17px`; aktif icon mendapat `filter: drop-shadow(0 0 6px rgba(8,47,73,0.8))`

### 4. Tab Navigation — Mobile (Bottom Nav)

**Sekarang:** 7 kolom di `grid-template-columns: repeat(7, 1fr)` → terlalu padat di 360px.

**Redesign:**
- Ganti ke `display: flex; overflow-x: auto; scroll-snap-type: x mandatory; scrollbar-width: none`
- Tiap `bottom-nav-btn`: `min-width: 56px; scroll-snap-align: center`
- Active indicator: animated `scale` transform pada dot + `background: var(--primary)` pill melebar
- Background: `rgba(9, 15, 31, 0.95)` + `backdrop-filter: blur(20px)`
- Border top: `border-image: linear-gradient(90deg, transparent, var(--primary-border), transparent) 1`

### 5. Cards — Hierarki Elevasi

**Sekarang:** Satu kelas `.card` untuk semua container.

**Redesign — 3 level:**

| Level | Class | Penggunaan | Style |
|---|---|---|---|
| L1 | `.card` | Container utama per tab | `bg: var(--surface)`, `border: 1px solid var(--border-2)`, `box-shadow: var(--shadow-md)` |
| L2 | `.card-inner` | Nested content, opsi box | `bg: var(--surface-2)`, `border: 1px solid var(--border)` |
| L3 | `.card-glass` | KPI, stat panels | `bg: var(--surface-glass)`, `backdrop-filter: blur(8px)`, `border: 1px solid var(--primary-border)` |

`.card` mendapat subtle left accent: `border-left: 2px solid transparent` yang menjadi `border-left-color: var(--primary)` pada hover via `transition`.

### 6. Dropzone — Animated & Polished

**Sekarang:** Hanya `border: 2px dashed` dengan `.dragover` state.

**Redesign:**
```
Normal state:
  - Background: animated gradient shimmer sangat halus (opacity 0.03 → 0.07)
  - Border: dashed 2px var(--border-2)
  - Icon upload: 48px SVG dengan warna var(--text-3)

Hover state:
  - Border: solid 2px var(--primary-border) dengan transition
  - Background: rgba(56,189,248,0.05)
  - Icon: transform scale(1.08)

Dragover state (class .dragover):
  - Border: solid 2px var(--primary)
  - Background: rgba(56,189,248,0.10)
  - Pulse animation: keyframe 1.5s ease-in-out

File loaded state:
  - Border: solid 2px var(--success) (green)
  - Background: rgba(34,197,94,0.07)
  - File name + size badge (baru)
  - Checkmark icon animation (scale 0 → 1, 0.2s)
```

### 7. Buttons — States & Micro-interaction

Semua button mendapat:
- `letter-spacing: 0.01em`
- `transition: all var(--t-base)` (termasuk `box-shadow` dan `transform`)
- `:active`: `transform: scale(0.96)` (dari 0.98 → lebih obvious)

```css
.btn-primary {
  background: linear-gradient(135deg, #38bdf8, #0ea5e9);
  color: #04111f;
  box-shadow: 0 4px 14px rgba(56,189,248,0.25);
}
.btn-primary:hover:not(:disabled) {
  box-shadow: 0 6px 22px rgba(56,189,248,0.42);
  transform: translateY(-1px);
}

.btn-success {
  background: linear-gradient(135deg, #22c55e, #16a34a);
  color: #031a0d;
  box-shadow: 0 4px 14px rgba(34,197,94,0.22);
}
.btn-success:hover:not(:disabled) {
  box-shadow: 0 6px 22px rgba(34,197,94,0.38);
  transform: translateY(-1px);
}

.btn-secondary {
  background: var(--surface-2);
  border: 1px solid var(--border-2);
  color: var(--text-2);
}
.btn-secondary:hover:not(:disabled) {
  border-color: var(--border-focus);
  color: var(--text);
  background: var(--surface-3);
}
```

### 8. Form Inputs & Selects

**Redesign:**
- Height konsisten `40px` (dari berbagai padding ad-hoc)
- Background: `var(--bg)` → `var(--surface-2)` (lebih visible di atas card)
- Border: `1px solid var(--border)` → focus: `1px solid var(--primary)` + `box-shadow: 0 0 0 3px var(--primary-glow)`
- Select: custom chevron SVG (replace default browser arrow)
- Label: uppercase `0.74rem` dengan `letter-spacing: 0.06em` dan warna `var(--text-2)` → konsisten di semua form group

### 9. KPI Cards — Glass Stat Cards

**Sekarang:** Flat cards dengan label dan value.

**Redesign:**
```
.kpi (glass card):
  - bg: var(--surface-glass) + backdrop-filter: blur(10px)
  - border: 1px solid var(--border-2)
  - border-top: 2px solid var(--primary) (accent top line)
  - box-shadow: var(--shadow-sm)
  - padding: 16px (dari 14px)

.kpi .label:
  - font: 0.72rem, uppercase, letter-spacing: 0.06em, color: var(--text-2)

.kpi .value:
  - font: 1.6rem, weight: 800 (dari 700)
  - background: linear-gradient(135deg, var(--primary), #7dd3fc)
  - -webkit-background-clip: text; color: transparent  (gradient text untuk angka utama)

.kpi .sub:
  - font: 0.76rem, color: var(--text-3)
```

Tiap KPI mendapat animasi `countUp` saat pertama kali muncul (JS: `requestAnimationFrame`, durasi 600ms).

### 10. Tables — Refined

**Redesign:**
- Header: background `var(--surface-2)` + `border-bottom: 2px solid var(--primary-border)` (lebih bold)
- Row hover: `background: rgba(56,189,248,0.04)` + `transition: background var(--t-fast)`
- Zebra striping: baris genap `background: rgba(255,255,255,0.015)` (sangat subtle)
- Sticky header: tambah `box-shadow: 0 2px 8px rgba(0,0,0,0.5)` agar terasa float di atas rows
- Scrollbar custom (Webkit): `width: 6px`, `background: var(--surface-2)`, thumb `var(--border-2)`
- Empty state: ilustrasi SVG simple + teks "Belum ada data" (gantikan tabel kosong)

### 11. Alert Box — Animated Toast

**Sekarang:** `display: none/block` tanpa transisi.

**Redesign:**
- Wrapper `#alertBox` selalu rendered, menggunakan `opacity` + `max-height` + `transform: translateY(-6px)` untuk show/hide
- Muncul: `max-height: 80px; opacity: 1; transform: none; transition: all 0.25s ease`
- Hilang: `max-height: 0; opacity: 0; transform: translateY(-6px)`
- Auto-dismiss setelah 6 detik untuk pesan info (error tetap butuh klik close)
- Tambah icon (✅ / ❌ / ℹ️) di kiri pesan
- Close button kecil (`×`) di kanan

### 12. Subview Bar — Tab Switcher

**Sekarang:** Plain bar dengan flex layout.

**Redesign:**
- Background: `var(--surface-glass)` + `backdrop-filter: blur(8px)` + `border: 1px solid var(--border)`
- `subview-btn.active`: animated sliding pill background (pseudo-element `::before` yang bergerak)
- Badge pill warna lebih vivid: gradient border `rgba(56,189,248,0.5)`

### 13. Loading State — Skeleton & Spinner

**Baru — ditambahkan:**
- Saat tombol "Proses" diklik: button text berubah ke spinner SVG inline + "Memproses..."
- Button disabled state menggunakan `pointer-events: none` + opacity drop (sudah ada tapi lebih halus)
- Skeleton loader untuk KPI grid: 4 animating shimmer cards muncul selama loading
  ```css
  @keyframes shimmer {
    0%   { background-position: -400px 0; }
    100% { background-position: 400px 0; }
  }
  .skeleton {
    background: linear-gradient(90deg, var(--surface-2) 25%, var(--surface-3) 50%, var(--surface-2) 75%);
    background-size: 800px 100%;
    animation: shimmer 1.5s infinite;
  }
  ```

### 14. Body Background — Deeper Ambiance

**Sekarang:** Dua radial gradient + flat `--bg`.

**Redesign:**
```css
body {
  background:
    radial-gradient(ellipse 900px 500px at 10% -5%, rgba(56,189,248,0.10), transparent 65%),
    radial-gradient(ellipse 600px 400px at 92% 5%, rgba(34,197,94,0.06), transparent 55%),
    radial-gradient(ellipse 500px 300px at 50% 110%, rgba(56,189,248,0.04), transparent 60%),
    var(--bg);
}
```
Tambah satu radial gradient ketiga di bawah tengah untuk memberi "ground glow" yang subtle.

### 15. Scrollbar Custom (Global)

```css
::-webkit-scrollbar { width: 7px; height: 7px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: var(--border-2); border-radius: 999px; }
::-webkit-scrollbar-thumb:hover { background: var(--text-3); }
```

---

## Component Inventory

| Komponen | File | Perubahan |
|---|---|---|
| CSS Variables | `index.html <style>` | Extend token system |
| `.app-header` | `index.html <style>` | Gradient border-bottom, blur stronger |
| `.tabs` | `index.html <style>` | Overflow scroll, glass bg, transform on active |
| `.bottom-nav` | `index.html <style>` | Flex scroll, blur stronger, animated active |
| `.card` | `index.html <style>` | 3-level hierarchy, hover left-border accent |
| `.dropzone` | `index.html <style>` | Shimmer anim, drag states, success state |
| `button` | `index.html <style>` | Gradient backgrounds, hover lift, glow shadow |
| `.form-group` | `index.html <style>` | Consistent height, label style |
| `.kpi` | `index.html <style>` | Glass card, gradient text value, top accent |
| `table` | `index.html <style>` | Zebra, hover, sticky header shadow, scrollbar |
| `#alertBox` | `index.html <style>+<script>` | Animated toast, auto-dismiss |
| `.subview-bar` | `index.html <style>` | Glass bg, sliding pill switcher |
| `.skeleton` | `index.html <style>+<script>` | Shimmer skeleton loader (new) |
| Body bg | `index.html <style>` | Triple radial gradient |
| Scrollbar | `index.html <style>` | Custom webkit scrollbar |
| CountUp | `index.html <script>` | KPI value animation (new) |

---

## Components and Interfaces

### CSS Component API

Semua komponen diekspresikan sebagai CSS classes dalam `<style>` block di `index.html`. Tidak ada JavaScript module boundary baru — interface antar komponen adalah class composition.

| Komponen | Input (class/attribute) | Output (visual state) |
|---|---|---|
| `.card` | `--` / `.card:hover` | Elevated surface / left-border accent |
| `.card-glass` | `--` | Glassmorphism panel |
| `.dropzone` | `.dragover` / `.loaded` | Dashed→solid border, pulse / green border + checkmark |
| `.tab-btn` | `.active` | Gradient bg + lift shadow |
| `.bottom-nav-btn` | `.active` | Pill indicator + color shift |
| `.kpi` | `--` | Glass card dengan gradient text pada `.value` |
| `.btn-primary` | `:hover` / `:disabled` | Lift + glow / opacity 0.45 |
| `.btn-success` | `:hover` / `:disabled` | Lift + green glow / opacity 0.45 |
| `.skeleton` | `--` | Shimmer animation (shimmer keyframe) |
| `#alertBox` | `.error` / `.info` / `.visible` | Red/blue toast + slide-in animation |
| `.subview-btn` | `.active` | Sliding pill background |

### JavaScript Interfaces (Tambahan)

```javascript
// CountUp animation untuk KPI values
function animateCountUp(element, targetValue, duration = 600)
// element: DOM node dengan .kpi .value
// targetValue: number
// duration: ms

// Alert toast helper
function showAlert(message, type = 'info', autoDismiss = true)
// Menggantikan direct style manipulation #alertBox

// Skeleton loader toggle
function showSkeletons(container, count = 4)
function hideSkeletons(container)
```

---

## Data Models

Tidak ada perubahan data model — semua perubahan murni presentational (CSS + minimal JS animasi).

---

## Error Handling

- Alert box tetap mempertahankan `.error` dan `.info` class semantics
- Semua state perubahan CSS adalah additive (tidak menghilangkan class yang sudah ada)
- Fallback: seluruh `backdrop-filter` memiliki `-webkit-backdrop-filter` duplikat untuk Safari

---

## Testing Strategy

Karena ini adalah perubahan UI/UX murni (bukan logika bisnis), strategi pengujian adalah:

1. **Visual regression** — bandingkan screenshot sebelum/sesudah di Chrome, Firefox, Safari iOS
2. **Responsive testing** — cek di 360px (Android budget), 390px (iPhone 14), 768px (iPad), 1280px+ (desktop)
3. **PWA standalone mode** — pastikan `display-mode: standalone` media query masih bekerja
4. **Accessibility** — semua interactive element tetap dapat fokus dengan keyboard; color contrast ratio ≥ 4.5:1
5. **Performance** — pastikan tidak ada layout thrashing dari animasi (gunakan `transform` dan `opacity` only)
6. **Fungsional smoke test** — upload KMZ, proses, download Excel di Tab 1 dan Tab 2 tetap berjalan normal setelah perubahan

---

## Correctness Properties

Perubahan ini adalah visual/presentational (CSS + micro-interaction JS animasi). Property-based testing tidak relevan karena:
- Tidak ada algoritma atau transformasi data baru
- Tidak ada input→output yang dapat di-generate secara arbitrary
- Semua perilaku yang diuji adalah visual state machine (hover, active, dragover)

Pengujian yang tepat adalah visual regression dan smoke test fungsional sebagaimana dijelaskan di Testing Strategy.
