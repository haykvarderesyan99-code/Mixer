# Mixer — Performance, Optimization & Compatibility Plan

> **Implementation follow-up:** The latest build remains a single ~827 kB minified JavaScript chunk and retains the dynamic-import warning; no bundle optimization was included here. Backend JSON/urlencoded bodies are capped at 1 MB, Socket.IO payloads at 64 KB, AI history at 20 messages/32,000 characters, and image uploads at 10 MB. These are guardrails, not a performance benchmark.

> **Role:** Performance Engineer & Frontend Architect  
> **Date:** November 12, 2026 (source re-validation)  
> **Target Standards:** Web Vitals (LCP < 2.0s, FID < 100ms, CLS < 0.05), WCAG 2.1 AA Compliance

---

## 1. Bundle Size & Code Splitting Optimization

### 1.1 Current Baseline (Audit Finding)
During `npm --prefix frontend run build`:
```
dist/index.html                   0.48 kB │ gzip:   0.31 kB
dist/assets/index-CsDXpDfc.css   53.15 kB │ gzip:   9.25 kB
dist/assets/index-Bm4fCiQh.js   827.20 kB │ gzip: 247.72 kB (LARGE CHUNK WARNING)
```
- **Problem:** The current build confirms all page routes and heavy vendor packages are in a single JavaScript chunk.
- **Impact:** High First Contentful Paint (FCP) and Time to Interactive (TTI), particularly on mobile 3G/4G connections.

### 1.2 Target Code-Splitting Architecture
Implement route-based lazy loading with `React.lazy()` and `Suspense`:

```tsx
// frontend/src/main.tsx
import { lazy, Suspense } from "react";

const App = lazy(() => import("./App"));
const Login = lazy(() => import("../pages/login"));
const Signup = lazy(() => import("../pages/signup"));
const ProfilePage = lazy(() => import("../pages/profile"));
const SettingsPage = lazy(() => import("../pages/settings"));
const FavoritesPage = lazy(() => import("../pages/favorites"));
const BotsPage = lazy(() => import("../pages/bots"));
const AcademyPage = lazy(() => import("../pages/academy"));
const AboutPage = lazy(() => import("../pages/about"));
const NotFound = lazy(() => import("../pages/notfound"));

// Wrap router in <Suspense fallback={<PageSkeleton />}>
```

### 1.3 Expected Impact
- These sizes are **unverified projections**, not acceptance criteria. Rebuild and compare measured initial-route transfer and chunk sizes after implementing route splitting; do not promise a specific reduction in advance.

---

## 2. Database Indexing & Query Latency

### 2.1 Supabase PostgreSQL Indexes
- **Existing Index in Migration 0002:**
  ```sql
  create index if not exists messages_chat_id_created_at_idx
    on public.messages (chat_id, created_at desc)
    where deleted_at is null;
  ```
  *Assessment:* Highly effective partial index for cursor-paginated chat history queries.

- **Candidate Index Review (after schema/query validation):**
  1. `profiles.username` already has a unique constraint and corresponding btree index. The current search uses `%query%` across username and display name, so assess a `pg_trgm` GIN index (and extension availability) using production-like `EXPLAIN (ANALYZE, BUFFERS)` rather than adding an unnecessary prefix btree:
     ```sql
     create extension if not exists pg_trgm;
     create index if not exists idx_profiles_username_trgm 
       on public.profiles using gin (username gin_trgm_ops);
     ```
  2. `chat_members(user_id)` — Candidate index for user inbox lookups; the current primary key begins with `chat_id`, so test this query workload:
     ```sql
     create index if not exists idx_chat_members_user_id 
       on public.chat_members(user_id);
     ```
  3. `posts(created_at desc)` — Add only alongside the not-yet-existing posts schema and after validating feed query patterns:
     ```sql
     create index if not exists idx_posts_created_at 
       on public.posts(created_at desc);
     ```

### 2.2 Pagination Architecture
- `useMessages` already uses timestamp cursor pagination (`created_at < cursor`), but it is not wired into the live chat UI. Use a composite `(created_at, id)` cursor to avoid skipping messages sharing a timestamp. No performance benchmark has been run.

---

## 3. Realtime Connection & Resource Management

### 3.1 Connection Multiplexing
- **Current State:** `CallPanel` and `useSocket` each construct Socket.IO clients; `useMessages` subscribes through the shared Supabase client. `App.tsx` currently does not use either message/chat hook or `useSocket`, so do not optimize those unused paths before selecting and wiring the single production transport.
- **Solution:**
  - Standardize on Supabase Realtime channels. A single WebSocket connection handles presence, broadcast, and database change events simultaneously.
  - Heartbeat interval: 30 seconds to prevent mobile battery drain.
  - Automatically disconnect channels when browser tab is hidden (`visibilitychange` API) or when navigating away from chat view.

---

## 4. Cross-Browser & Mobile/Tablet Compatibility

| Platform / Browser | Status | Verification & Compatibility Considerations |
|---|---|---|
| **Google Chrome / Chromium (Desktop & Android)** | **NOT TESTED** | Source uses WebRTC and MediaRecorder APIs; no device/browser run was performed. |
| **Apple Safari (macOS & iOS)** | **NOT TESTED** | Validate supported recording MIME types and real call behavior; `playsInline` and muted local preview are in source. |
| **Mozilla Firefox** | **NOT TESTED** | No browser compatibility run was performed. |
| **Microsoft Edge** | **NOT TESTED** | No browser compatibility run was performed. |
| **Responsive Mobile Layouts (< 640px)** | **SOURCE REVIEW ONLY** | Tailwind responsive classes exist, but no viewport or device verification was performed. |

---

## 5. Accessibility (a11y) & Keyboard Navigation Plan

1. **Screen Reader Labels:**
   - Voice/video call buttons already have contact-specific `aria-label`s in `ChatWindow.tsx`.
   - Add an accessible name to the ellipsis-only details summary and audit remaining icon-only controls.
2. **Keyboard Trap Prevention:**
   - Conversation options dropdown menu (`details > summary`) must dismiss when `Escape` key is pressed.
3. **WCAG Color Contrast:**
   - Audit muted labels: ensure all `text-slate-500` on `bg-slate-900` meets the minimum 4.5:1 contrast ratio by adjusting to `text-slate-400`.
4. **Form Controls:**
   - Switch buttons in `SettingsPanel.tsx` must include `role="switch"` and `aria-checked={value}`.

---

## 6. SEO, PWA & Indexing Strategy

1. **Public vs Private Boundary:**
   - `/login` and `/signup` are outside the nested `Layout`. `/`, `/about`, `/academy`, `/favorites`, `/bots`, `/profile`, and `/settings` are all children of `Layout`; when Supabase is configured, its effect redirects signed-out visitors to `/login`. Thus `/about` and `/academy` are not currently public to signed-out users.
   - **Private (Noindex / Authenticated):** `/profile`, `/settings`, `/favorites`, `/bots`, direct messages.
   - Enforce `<meta name="robots" content="noindex, nofollow">` on all authenticated views.
2. **Meta Tags & Social Cards:**
   - Update `frontend/index.html` with:
     ```html
     <meta name="description" content="Mixer is a premium social platform combining real-time messaging, communities, creator tools, and AI." />
     <meta property="og:title" content="Mixer — Premium Social Platform" />
     <meta property="og:description" content="Connect, create, and build communities with magnetic design and AI tools." />
     <meta property="og:image" content="/icons.svg" />
     <meta name="twitter:card" content="summary_large_image" />
     ```
3. **PWA Capabilities:**
   - Add `manifest.webmanifest` with theme colors (`#020617`), icons (192px, 512px), and `display: "standalone"`.
   - Register a lightweight service worker for asset caching.

## 7. Source-Validation Notes

- Current measured build (November 12, 2026): `index.html` 0.48 kB; CSS 53.15 kB (9.25 kB gzip); JavaScript 827.20 kB (247.72 kB gzip). Vite/Rolldown reports one chunk over 500 kB and an ineffective dynamic import for `src/api.ts`. TypeScript/build and lint pass; this is not a Web Vitals measurement.
- No browser, assistive-technology, contrast, keyboard, mobile, or Web Vitals test was performed. Earlier “verified” browser claims are withdrawn.
- The message hook uses cursor pagination in code but is not connected to `App.tsx`; the chats hook currently fetches all messages for all of a user's chats without a limit. Fix the data integration and query bounds before using those hooks as performance evidence.
- The “public vs private” boundary is currently a client-side route effect, not an SEO/server rendering strategy. SEO for public profiles/pages requires a deliberate public route boundary and crawlable rendering.
