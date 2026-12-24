<div align="center">

# 🏛️ BudgetGraph OS

### _Autonomous Personal Finance & Wealth Operating System_

[![Next.js](<https://img.shields.io/badge/Next.js-16.5.1_(Turbopack_+_React_Compiler)-21262d?style=for-the-badge&logo=next.js&logoColor=white&labelColor=161b22>)](https://nextjs.org/)
[![React](https://img.shields.io/badge/React-19.2-21262d?style=for-the-badge&logo=react&logoColor=61dafb&labelColor=161b22)](https://react.dev/)
[![TypeScript](<https://img.shields.io/badge/TypeScript-5.9.3_(Strict)-21262d?style=for-the-badge&logo=typescript&logoColor=3178c6&labelColor=161b22>)](https://www.typescriptlang.org/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4.0-21262d?style=for-the-badge&logo=tailwindcss&logoColor=38bdf8&labelColor=161b22)](https://tailwindcss.com/)
[![Supabase](https://img.shields.io/badge/Supabase-PostgreSQL_RLS_+_Storage-21262d?style=for-the-badge&logo=supabase&logoColor=3ecf8e&labelColor=161b22)](https://supabase.com/)
[![Google Gemini](https://img.shields.io/badge/Google_Gemini-3.6_%7C_4_Hydrogen_%7C_3.8_%7C_3.5_Lite-21262d?style=for-the-badge&logo=googlegemini&logoColor=a855f7&labelColor=161b22)](https://ai.google.dev/)
[![WebAuthn](https://img.shields.io/badge/WebAuthn-FIDO2_%7C_Passkeys-21262d?style=for-the-badge&logo=fido&logoColor=60a5fa&labelColor=161b22)](https://fidoalliance.org/)
[![Vitest](<https://img.shields.io/badge/Vitest-657_Passed_(70_Suites)-21262d?style=for-the-badge&logo=vitest&logoColor=4ade80&labelColor=161b22>)](https://vitest.dev/)
[![Playwright](<https://img.shields.io/badge/Playwright-42_E2E_Passed_(Desktop_+_Mobile)-21262d?style=for-the-badge&logo=playwright&logoColor=2ead33&labelColor=161b22>)](https://playwright.dev/)
[![PWA](https://img.shields.io/badge/PWA-Offline--First-21262d?style=for-the-badge&logo=pwa&logoColor=fbbf24&labelColor=161b22)](https://web.dev/progressive-web-apps/)

<p align="center">
  <b>A high-performance autonomous financial command center and next-generation Wealth OS.</b><br/>
  Combines passwordless hardware biometrics (FIDO2 / Passkeys), non-linear cycle mathematics (Weighted Burn Rate), automated broker and bank statement reconciliation, inflation defense (Personal CPI), a multimodal AI copilot powered by Google Gemini, and a full-duplex Telegram bot with real-time infographic generation.
</p>

<p align="center">
  <a href="https://budget-graph-ai-w8r2.vercel.app/?demo=true" target="_blank" rel="noopener noreferrer">
    <img src="https://img.shields.io/badge/Live_Demo-Try_BudgetGraph_OS-21262d?style=for-the-badge&logo=vercel&logoColor=0070f3&labelColor=161b22" alt="Try BudgetGraph OS" />
  </a>
</p>

[🚀 Live Demo](https://budget-graph-ai-w8r2.vercel.app/?demo=true) •
[📱 UI Showcase](#-application-showcase) •
[✨ Key Features](#-key-capabilities--engineering-features) •
[📐 Architecture](#-system-architecture) •
[🛡️ Zero-Trust Security](#-zero-trust-security-architecture) •
[🧮 FinTech Engine](#-fintech-engine--algorithms) •
[🤖 AI & Telegram](#-multimodal-ai--telegram-ecosystem) •
[📁 Directory Structure](#-repository-structure) •
[🧪 Testing (657 Unit + 42 E2E)](#-testing--quality-assurance) •
[📡 API Reference](#-key-api-endpoints) •
[🚀 Quick Start](#-quick-start)

---

</div>

## 📌 Executive Summary

Most personal finance trackers suffer from three fundamental structural flaws:

1. **Calendar Naivety:** They measure cashflow rigidly from the 1st to the 31st of the month, ignoring real-world paycheck cycles and spending elasticity (weekdays vs. weekends).
2. **Network Dependency & Latency:** Adding expenses at a point-of-sale checkout or in an offline environment (subway, airplane, underground parking) is slow or outright fails.
3. **Security Compromises:** Storing plaintext passwords on centralized servers, requesting excessive bank API permissions, and leaving financial telemetry vulnerable to third-party exfiltration.

**BudgetGraph OS** is engineered to modern enterprise FinTech standards:

- **Zero-Trust Security:** Hardware FIDO2 authentication (Face ID / Touch ID) with server-side single-use anti-replay challenges, domain-separated HMAC-SHA256 `HttpOnly` sessions (`SESSION_SECRET`), client-side PBKDF2 (600,000 iterations) offline PIN cryptography, atomic PostgreSQL rate limiting, and a strict Content Security Policy.
- **Offline-First Resilience:** Seamless operation without internet access via a 3-tier Native Service Worker (`v7`), background sync queue with mutex protection, and TanStack Query v5 optimistic mutations.
- **Non-Linear Financial Mathematics:** Weighted Burn Rate modeling, Personal CPI tracking via the Laspeyres index formula, Cost-Per-Use (CPU) asset amortization, and penny-accurate (0.01 ₴) transaction split validation.
- **Unified Financial Brain & Multimodal AI:** Single-pass server context hub (`src/lib/ai-context/`) feeding **8 read-only Gemini Function Calling tools** and a resilient multi-model cascade (`gemini-3.6-flash` → `gemini-4-hydrogen` → `gemini-3.8-flash` → `gemini-3.5-flash-lite`) with Health/Cooldown tracking, `thoughtSignature`-safe failover, receipt OCR via Web Share Target API, and Telegram voice transcription.
- **Automated Multi-Source Reconciliation:** High-performance parsers for bank statements (Monobank, PrivatBank) with noise-stripping and REIT broker reports (Inzhur) with bi-directional transfer deduplication.
- **Interactive In-Memory Sandbox:** Instant zero-setup evaluation populated with realistic financial records (Inzhur REIT distributions, OVDP bonds, Monobank/PrivatBank transactions, and Gemini AI audits) with zero database mutations.

---

## 📱 Application Showcase

<div align="center">
  <img src="docs/screenshots/desktop-hero.png" alt="BudgetGraph OS Desktop Dashboard" width="900" style="border-radius: 8px; border: 1px solid #30363d;" />
  <p><em>Executive Analytics Dashboard: Real-Time Pacing Engine, Burn-Rate Forecasting Curve & Daily Cashflow Dynamics</em></p>
</div>

<br />

<div align="center">
  <table border="0" style="border: none; width: 100%; max-width: 900px;">
    <tr style="border: none;">
      <td width="50%" align="center" valign="top" style="border: none; padding: 8px;">
        <p><b>🤖 AI Co-Pilot (Gemini) & Subscription Radar</b></p>
        <img src="docs/screenshots/desktop-ai-radar.png" alt="AI Financial Co-Pilot & Subscription Radar" style="border-radius: 8px; border: 1px solid #30363d; width: 100%;" />
        <p><sub><em>Personal CPI, recurring subscription leak detection, and conversational AI advisor</em></sub></p>
      </td>
      <td width="50%" align="center" valign="top" style="border: none; padding: 8px;">
        <p><b>💎 Wealth Management & Capital OS</b></p>
        <img src="docs/screenshots/desktop-wealth.png" alt="Wealth Management & Goals" style="border-radius: 8px; border: 1px solid #30363d; width: 100%;" />
        <p><sub><em>Multi-asset portfolio (Inzhur, OVDP), multi-currency vaults, and Cost-Per-Use (CPU)</em></sub></p>
      </td>
    </tr>
  </table>
</div>

<br />

<div align="center">
  <img src="docs/screenshots/desktop-history.png" alt="Transaction Intelligence & History" width="900" style="border-radius: 8px; border: 1px solid #30363d;" />
  <p><b>🔍 Transaction Intelligence & Context Tags</b></p>
  <p><sub><em>Fuzzy search, itemized receipt splitting, and context hashtags (#trip, #weekend)</em></sub></p>
</div>

<br />

<div align="center">
  <img src="docs/screenshots/mobile-pwa.png" alt="BudgetGraph OS Mobile PWA" width="280" style="border-radius: 16px; border: 1px solid #30363d;" />
  <p><b>📱 Mobile-First PWA Experience</b></p>
  <p><sub><em>Gesture-driven bottom sheets, iOS Safe Area insets, 3-tier Service Worker caching, and full offline resilience</em></sub></p>
</div>

---

## 🌟 Key Capabilities & Engineering Features

### 🛡️ 1. Bank-Grade Security (Zero-Trust)

- **Hardware Biometrics WebAuthn (Passkeys):** Passwordless authentication via Face ID, Touch ID, or hardware security keys (YubiKey) with `userVerification: "required"` and server-side single-use anti-replay challenges (`webauthn_challenges`).
- **Domain-Separated Session Tokens:** `HttpOnly` cookies signed with a dedicated `SESSION_SECRET`, strict token type verification, and server-side revocation (`jti`) on logout.
- **Clone Detection Counter:** Validates the monotonic hardware signature counter on authenticators to defend against replay and cloned key attacks.
- **Offline PIN Cryptographic Engine (`src/lib/offline-pin.ts`):** Client-side authentication via PBKDF2 (600,000 SHA-256 iterations with cryptographic salt). Features an automatic tamper-evident counter that triggers a 5-minute lockout after 5 consecutive failed attempts.
- **Constant-Time Operations:** Protects against timing attacks via constant-work `timingSafeEqual` across all token, webhook, and PIN verifications.
- **Atomic PostgreSQL Rate Limiting:** Enforces per-IP and global PIN lockout via atomic `increment_auth_rate_limit` RPC, plus sliding-window rate limits with `Retry-After` headers.
- **Strict Content Security Policy (CSP):** `connect-src 'self'`, `frame-ancestors 'none'`, and `object-src 'none'` with zero `'unsafe-eval'`, plus `Cache-Control: no-store` on API responses and private Supabase Storage for receipts.

### 🧮 2. Non-Linear Financial Mathematics & Behavioral Finance

- **Cycle-First Architecture (`src/lib/cycle-utils.ts`):** Budgets are synchronized with dynamic paycheck cycles (e.g., 10th to 9th of next month) rather than artificial calendar boundaries.
- **Weighted Pacing & Burn Rate Simulator (`src/lib/weighted-pacing.ts`):**

  <p align="center">
    <img src="docs/assets/formula-burn-rate.svg" alt="Weighted Burn Rate Formula" width="620" />
  </p>

  Incorporates weekend spending elasticity (`w_weekday = 1.0`, `w_weekend = 1.35`) to produce an achievable, realistic daily allowance curve.

- **Personal CPI (Personal Inflation Index) (`src/lib/personal-cpi.ts`):** Calculates a Laspeyres-weighted consumer basket inflation rate across expenditure categories compared to previous cycles.
- **Subscription Leak Radar (`src/lib/subscription-radar/`):** Automated recurring expense detector analyzing cadence intervals and merchant signatures to surface forgotten subscriptions.
- **Wishlist & Extended Cooling Radar (`src/components/dashboard/wishlist/`):** Behavioral defense against impulsive spending. Features configurable cooling buffers (default 14 days, up to 180 days), target price milestones, manual price revision history tracking, and direct linking to targeted savings goals.
- **Cost-Per-Use (CPU) Tracker (`src/components/dashboard/modals/AddCostPerUseModal.tsx`):** Quantifies return on investment for major purchases (electronics, gear, clothing) by amortizing cost over usage frequency and ownership lifespan.
- **Runway & Emergency Fund Simulator:** Calculates financial runway reserves (months of baseline survival upon unexpected income cessation).
- **Penny-Accurate Transaction Split (`src/components/split-transaction/index.tsx`):** Distributes itemized receipts across budget envelopes with exact penny balance enforcement (0.01 ₴).
- **Smart Round-Up ("Spare Change Vaults") (`src/lib/roundup-utils.ts`):** Virtual coin round-ups (to the nearest 10, 50, or 100 ₴) accelerating targeted savings goals.

### 🤖 3. Unified Financial Brain & Multimodal AI Partner (Google Gemini)

- **Unified Financial Context Hub (`src/lib/ai-context/`):** Single-pass parallel Supabase loader serving **Web AI Chat**, **Web AI Analyze**, and **Telegram AI Assistant** with 1-to-1 mathematical parity against UI components (`CapitalYieldMetrics`, `useBudgetMetrics`, `AssetAllocationCard`). Injects a compact Master Executive Snapshot inside `<financial_data>` delimiters (prompt-injection hardened, live-DB-over-memory priority, 5-minute historical burn TTL cache, and full Zero-Trust Demo Mode isolation).
- **Resilient Multi-Model Cascade & Cooldown Registry (`src/lib/gemini.ts`, `src/lib/gemini-health.ts`):**
  - Primary analytical & classification intelligence: `gemini-3.6-flash` (Fast, accurate structured JSON & Ukrainian financial coaching).
  - Next-gen & deep reasoning fallback: `gemini-4-hydrogen` → `gemini-3.8-flash`.
  - High-quota emergency safety net (500 RPD): `gemini-3.5-flash-lite`.
  - Automatic cooldown tracking (5m on `429`, 60s on `503`/timeout), native `AbortSignal.timeout` + total deadline budget, `thinkingConfig` tuning across all endpoints, and `thoughtSignature`-safe cross-model tool result preservation.
- **Web Share Target Receipt OCR (`/share-target`):** Share photos of paper receipts or bank PDFs directly from the native iOS/Android system share sheet — Gemini Vision extracts merchant name, date, currency, total, line items, and assigns categories instantly.
- **8 Read-Only Gemini Function Calling Tools (`src/components/AIAnalysisDrawer.tsx`, `src/lib/ai-tools/`):** Deep on-demand auditing across every block of the app — investment portfolio & rebalancing gaps (`get_portfolio_and_yield_details`), savings goals & monthly targets (`get_savings_goals_details`), budget limits & Personal CPI (`get_budget_and_categories_details`), Wishlist price drops & Cost-per-Use ROI (`get_wishlist_and_assets_roi`), 180-day subscriptions & coupon calendar (`get_subscriptions_and_calendar`), full-history transaction search by merchant/category/`#tag`/type (`search_transactions_history`), multi-cycle & Net Worth trends (`get_cycle_history_trend`), and 3-scenario capital projection & cushion stress-test (`simulate_capital_projection`) — paired with transparent tool/model/latency badges and persistent user memory (`ai_memories`).
- **Feedback-Driven Telegram Digests (`src/lib/telegram-digest/`):** Concise weekly spending digests and strategic monthly Cycle Summaries featuring a dedicated **Capital & Prospects** block (`net_worth_snapshots` delta, asset/currency allocation, passive income coverage, Runway), tag-safe 4096-char HTML formatting, and inline `👍 / 👎` feedback buttons that adapt future AI insights.
- **Apple Shortcuts Instant Classifier (`/api/classify`):** Low-latency edge route processing transaction push notifications from Apple Pay in under 400ms.

### 📲 4. Full-Duplex Telegram Bot & Mobile Integrations

- **Interactive Telegram Webhook (`/api/webhooks/telegram`):** Inline keyboard actions, rapid expense input, real-time category balance checks, and **Smart Receipt Attachment & Anti-Duplicate Matching** (attaches photo/PDF receipts to existing transactions by caption intent or ±48h duplicate detection via `telegram_pending_actions` + private `receipts` Storage bucket).
- **Two-Phase AI Write Proposals (`propose_transaction_edit`, `propose_reimbursement_offset`, `propose_transaction_delete`):** Telegram AI safely proposes edits, soft-deletes, and shared-bill reimbursement offsets with mandatory inline button confirmation (`consume_telegram_pending_action` RPC), while Web AI (`/api/ai/chat`) remains strictly read-only.
- **Transaction Amount Editing & Reimbursement Offsets (`/api/transactions/reimbursement`):** Edit transaction amounts in PWA & Telegram with split-transaction conflict guards (`409`), automatic amortization recalculation, roundup synchronization, and reversible shared-bill offsets (`metadata.reimbursement` / `reimbursement_for`).
- **Natural Language & Voice Parser:** Transcribes voice notes and parses free-form text (e.g., _"Coffee 85 snacks"_) via heuristics and Gemini models.
- **"What-If" Simulations, `/forecast` & Runway Queries:** Simulates discretionary purchases, runs instant 12-month 3-scenario capital projections & 6-month cushion stress-tests (`/forecast`), and answers natural-language portfolio questions via Gemini Function Calling.
- **Dynamic Image Generator (`src/lib/dashboard-image/generator.tsx`):** Renders crisp serverless visual financial dashboard cards (SVG/Canvas) dispatched directly in Telegram digests.
- **Native iOS Scriptable Widget (`public/scripts/budgetgraph-widget.js`):** Small and medium desktop glanceable widgets for iPhone home screens consuming `/api/widget/summary` with instant offline caching and Bearer token authentication.
- **Full-System Resilient Backups (`/api/backup`, `/api/backup/telegram`):** Complete state export & restore across all 10 domain entities (including transactions, investments, and calendar events) with automated Telegram delivery.

### 🏦 5. Wealth OS & Intelligent Reconciliation

- **Multi-Asset Ledger:** Real Estate (Inzhur REITs), Ukrainian Treasury Bonds (OVDP), Global Equities, Crypto, Cash, and Multi-Currency Bank Accounts.
- **Inzhur REIT Import & Reconciliation:** Parses broker Excel/CSV exports and deduplicates transfers against bank checking accounts to prevent double-counting.
- **Sanitized Bank Statement Parsers:** Tokenizes PDF/CSV statements from Monobank and PrivatBank, stripping terminal noise (terminal IDs, city tags, transaction timestamps, EDRPOU) and neutralizing **CSV Formula Injection** (`=`, `@`, `+`, `-`).
- **Monobank Webhook Integration (`/api/webhooks/monobank`):** Real-time Monobank transaction ingestion with automatic MCC categorization and merchant normalization.

### 🗓️ 6. Financial Calendar & Proactive Event Radar

- **Interactive Horizon Timeline (`src/components/dashboard/modals/FinancialCalendarModal.tsx`):** Triggered instantly from the "X days left" badge on the Monthly Budget card.
- **Dynamic Cycle Boundaries (`src/lib/cycle-utils.ts`):** Projects nominal 1-month cycle end dates with automatic day-by-day extension if an active cycle remains unclosed, visually separating active from inactive dates.
- **Cross-Domain Asset Synchronization:** Mappings for recurring subscriptions, bond maturity dates (OVDP), term deposit returns, and recurring Inzhur REIT dividends (10th of every month).
- **Custom Financial Events (CRUD):** User-defined milestones with completion tracking, category tags, and database persistence in Supabase with RLS.
- **Proactive Telegram Alert Radar (`/api/cron/calendar-alerts`):** Automated morning cadence scanning horizons of `0 (today) -> 1 -> 3 -> 7` days, with selective muting for channels with native push notifications.

### ⚡ 7. Offline-First PWA & Mobile Ergonomics

- **3-Tier Native Service Worker (`public/sw.js`):**
  - `Network-Only`: For sensitive biometric routes, PIN verification, and exports.
  - `Network-First with Cache Fallback`: For live transaction ledgers and financial queries.
  - `Stale-While-Revalidate`: For static JavaScript and CSS Next.js chunks.
- **Background Sync Queue (`src/lib/offline-queue.ts`):** Records offline transactions in `localStorage` (`budget_offline_transaction_queue`) via TanStack Query `networkMode: "always"` and transparently replays them with mutex protection upon network recovery.
- **Mobile Ergonomics & Accessibility:** All 21 modals and drawers share a unified `<ModalShell>` with WCAG 2.1 AA focus-trap, nested scroll lock, native Bottom Sheet adaptation adhering to `env(safe-area-inset-bottom)`, custom `<ConfirmDialog>` (zero native `alert`/`confirm`), and interactive PWA update prompts.

---

## 📐 System Architecture

### 1. High-Level System Topology

```mermaid
flowchart TD
    subgraph ClientLayer ["Client Layer (PWA / iOS / Android / Desktop)"]
        UI["Next.js 16 App Router\n(React 19 + Tailwind CSS v4)"]
        SW["Native Service Worker (sw.js)\n(3-Tier Cache Strategy)"]
        OfflineQueue["Offline Queue\n(Optimistic Mutations Sync)"]
        Biometrics["WebAuthn Sensor\n(Face ID / Touch ID / FIDO2)"]
    end

    subgraph SecurityBoundary ["Next.js Server API & Security Perimeter (Zero-Trust)"]
        Proxy["Proxy / Middleware\n(CSRF, Origin & Header Guard)"]
        HMACGuard["HMAC Session Guard\n(SESSION_SECRET + Persistent jti Revocation)"]
        RateLimiter["Atomic PostgreSQL +\nSliding Window Rate Limiter"]
        InputSanitizer["Zod Validation &\nFormula Injection Sanitizer"]
    end

    subgraph ProcessingEngines ["Core Business Engines & Analytics"]
        PacingEngine["Weighted Burn Rate &\nCycle Pacing Engine"]
        StatementParsers["Bank & Broker Parsers\n(Monobank, Privat, Inzhur)"]
        Reconciler["Deduplication &\nReconciliation Service"]
        CanvasGen["Dynamic Financial Card\nImage Generator (SVG/Canvas)"]
    end

    subgraph ExternalEcosystem ["External Services & Artificial Intelligence"]
        GeminiCascade["Google Gemini AI Cascade\n(3.6-Flash ➔ 4-Hydrogen ➔ 3.8-Flash ➔ 3.5-Lite)"]
        SupabaseDB[("Supabase PostgreSQL\n(Row Level Security + Storage)")]
        MonobankAPI["Monobank Webhook &\nCurrency Exchange API"]
        TelegramAPI["Telegram Bot API\n(Interactive Digest & Alerts)"]
    end

    UI <--> SW
    SW <--> OfflineQueue
    UI <--> Biometrics
    UI <--> Proxy
    Proxy --> HMACGuard
    HMACGuard --> RateLimiter
    RateLimiter --> InputSanitizer
    InputSanitizer --> PacingEngine
    InputSanitizer --> StatementParsers
    StatementParsers --> Reconciler
    Reconciler --> SupabaseDB
    PacingEngine --> SupabaseDB
    InputSanitizer --> GeminiCascade
    InputSanitizer --> CanvasGen
    CanvasGen --> TelegramAPI
    MonobankAPI --> Proxy
    TelegramAPI <--> Proxy
```

---

### 2. Zero-Trust WebAuthn & Offline PIN Handshake

```mermaid
sequenceDiagram
    autonumber
    actor User as User
    participant Browser as PWA Client
    participant Server as Next.js API
    participant Auth as WebAuthn Authenticator
    participant DB as Supabase PostgreSQL

    alt Online Authentication via Passkeys (WebAuthn)
        User->>Browser: Selects "Sign in with Face ID / Touch ID"
        Browser->>Server: GET /api/auth/webauthn/login (Request Challenge)
        Server->>DB: Persists single-use challenge (webauthn_challenges, TTL 5m)
        Server-->>Browser: Returns Challenge + Sealed Challenge ID Cookie
        Browser->>Auth: navigator.credentials.get({ challenge })
        Auth-->>Browser: Signed Hardware Assertion (Signature + AuthenticatorData)
        Browser->>Server: POST /api/auth/webauthn/login (Verify Assertion)
        Note over Server: Atomically consumes single-use DB challenge (Anti-Replay)<br/>Verifies signature, origin, userVerification & counter
        Server->>DB: Updates authenticator monotonic counter
        Server-->>Browser: Sets HttpOnly SameSite=Strict HMAC Session Cookie (jti)
        Browser-->>User: Instant Dashboard Access
    else Offline Authentication (Offline PIN)
        User->>Browser: Enters 4-digit PIN
        Browser->>Browser: Reads local salt and hash from secure storage
        Browser->>Browser: Derives PBKDF2(PIN, salt, 600k, SHA-256)
        alt Hash Matches
            Browser->>Browser: Resets failure counter, unlocks local state
            Browser-->>User: Access granted to offline dashboard
        else Hash Mismatch
            Browser->>Browser: Increments failed attempt counter
            Note over Browser: If failed attempts >= 5 ➔ 5-minute lockout
            Browser-->>User: PIN Error / Lockout countdown timer
        end
    end
```

---

### 3. Transaction Ingestion & Reconciliation Pipeline

```mermaid
flowchart LR
    A[Transaction Sources] -->|Monobank Webhook| B(Ingestion Gateway)
    A -->|Apple Shortcuts API| B
    A -->|Bank PDF/CSV Import| B
    A -->|Inzhur REIT Excel| B
    A -->|Receipt Camera / Share| B
    A -->|Telegram Voice / Text| B

    B --> C{Validation & Sanitization}
    C -->|Excel Formulas & XSS| D[Sanitizer: Strip Injection]
    C -->|Zod Schema| E[Strict Type Validator]

    D --> F[AI Entity Extraction & MCC Mapping]
    E --> F
    F --> G{Reconciliation Engine}
    G -->|Inter-account Transfer Detected| H[Mark as Non-budget Transfer]
    G -->|Unique Transaction| I[Supabase DB: INSERT with RLS]
    I --> J[Background Cache Invalidation / Broadcast]
```

---

## 🛠️ Technology Stack & Engineering Rationale

| Component                   | Technology                     | Version         | Engineering Rationale                                                                                       |
| :-------------------------- | :----------------------------- | :-------------- | :---------------------------------------------------------------------------------------------------------- |
| **Framework**               | **Next.js (App Router)**       | `16.5.1`        | Server Actions, Route Handlers, Turbopack build pipeline, zero Express overhead.                            |
| **UI Library**              | **React**                      | `19.2.8`        | Latest React engine with native concurrent features and high-efficiency rendering.                          |
| **Language**                | **TypeScript**                 | `5.9.3`         | Strict mode (`strict: true`), zero untyped `any`, end-to-end type safety from schema to UI.                 |
| **Styling**                 | **Tailwind CSS**               | `v4.0`          | High-performance Rust-based engine, zero runtime CSS footprint, and clean design tokens.                    |
| **Database**                | **Supabase (PostgreSQL)**      | `Latest`        | Row Level Security (RLS), soft-delete triggers, and composite B-Tree indexes for fast queries.              |
| **Artificial Intelligence** | **Google GenAI SDK**           | `@google/genai` | Native integration with Gemini 3.6 / 4 Hydrogen / 3.8 / 3.5 Lite cascade, structured outputs.               |
| **Biometrics**              | **SimpleWebAuthn**             | `v14.0`         | Comprehensive FIDO2/WebAuthn Level 3 implementation for passwordless biometric login.                       |
| **Server State**            | **TanStack React Query**       | `v5.102`        | Optimistic UI updates, `networkMode: "always"` offline mutations, smart cache invalidation.                 |
| **Data Visualization**      | **Recharts**                   | `v3.10`         | Declarative financial charts with smooth animations and responsive interactive tooltips.                    |
| **Spreadsheet Parsing**     | **SheetJS (`xlsx`)**           | `v0.20.3`       | High-speed client/server parsing of complex banking statements and broker spreadsheets.                     |
| **Unit & Integration**      | **Vitest**                     | `v5.1.2`        | Ultra-fast ESM test runner with native TypeScript support. **657 tests (70 suites) pass in ~8s**.           |
| **Browser E2E Testing**     | **Playwright**                 | `v1.66`         | Real Chromium verification on Desktop (`1440×900`) & Mobile PWA (`390×844` touch). **42 tests in ~12s**.    |
| **Code Formatting**         | **Prettier + Tailwind Plugin** | `v3.9`          | Automated code alignment and utility class sorting enforced via GitHub Actions CI (`npm run format:check`). |

---

## 📁 Repository Structure

The codebase is organized around a **Domain-Driven Modular Architecture** ensuring strict separation of concerns:

```text
budget-pwa/
├── .github/                      # CI/CD pipelines (GitHub Actions)
│   └── workflows/ci.yml          # Prettier, ESLint, TypeScript, Vitest, Build & Playwright E2E
├── e2e/                          # 7 Playwright E2E specs (42 tests: Desktop + Mobile PWA)
│   ├── helpers.ts                # Auth helpers, API mocks, console/runtime error assertions
│   ├── 01-security-headers-and-api.spec.ts
│   ├── 02-auth-pin-and-session.spec.ts
│   ├── 03-demo-mode-overview.spec.ts
│   ├── 04-wealth-tab-and-modals.spec.ts
│   ├── 05-history-filters-and-transactions.spec.ts
│   ├── 06-authenticated-crud-and-confirm-dialog.spec.ts
│   └── 07-advanced-flows-offline-split-cycle-ai.spec.ts
├── playwright.config.ts          # Dual-viewport Chromium config & isolated E2E_TEST_ENV
├── public/                       # Static assets, PWA icons, and Service Worker
│   ├── sw.js                     # 3-tier Native Service Worker with offline caching
│   └── manifest.json             # Web App Manifest
├── src/
│   ├── __tests__/                # 70 test suites (657 unit and integration tests)
│   │   ├── ai-chat.test.ts
│   │   ├── bank-statement-parser.test.ts
│   │   ├── behavioral-finance.test.ts
│   │   ├── burn-rate-cycle.test.ts
│   │   ├── offline-pin-security.test.ts
│   │   ├── personal-cpi.test.ts
│   │   ├── reimbursement-and-amount-edit.test.ts
│   │   ├── telegram-ai-write-proposals.test.ts
│   │   ├── telegram-receipt-matching.test.ts
│   │   ├── telegram-webhook.test.ts
│   │   ├── wishlist-price-tracking.test.ts
│   │   └── weighted-pacing.test.ts
│   ├── app/                      # Next.js 16 App Router
│   │   ├── api/                  # 38 modular REST & Webhook endpoints
│   │   │   ├── ai/               # /analyze, /chat (Function Calling), /memories (CRUD)
│   │   │   ├── analytics/        # /personal-cpi
│   │   │   ├── auth/             # /auth, /webauthn/login, /webauthn/register
│   │   │   ├── backup/           # /backup, /backup/telegram (Automated JSON exports)
│   │   │   ├── cron/             # /recurring, /digest, /pacing-alerts, /calendar-alerts
│   │   │   ├── transactions/     # /transactions, /split, /reimbursement, /restore, /import-csv, /import-inzhur
│   │   │   ├── webhooks/         # /monobank, /telegram
│   │   │   ├── wishlist/         # /wishlist (Impulse defense & manual price history)
│   │   │   └── widget/           # /widget/summary (Native iOS Scriptable widget)
│   │   ├── share-target/         # PWA Web Share Target receipt upload screen
│   │   ├── layout.tsx            # Root shell with PWA metadata and theme providers
│   │   └── page.tsx              # Primary executive financial dashboard
│   ├── components/               # Modular UI Component library
│   │   ├── ai-drawer/            # AI Financial Advisor, chat stream, prompt chips
│   │   ├── auth/                 # WebAuthn biometric screens & numeric PIN keypad
│   │   ├── bank-statement/       # File drag-and-drop & parsing preview modals
│   │   ├── dashboard/            # Analytics widgets and dashboard cards
│   │   │   ├── budget-summary/   # Hero summary metrics and pacing indicators
│   │   │   ├── burn-rate/        # Burn Rate trajectory curves & daily bars
│   │   │   ├── category-breakdown/# Category progress bars & limit modals
│   │   │   ├── investments/      # Capital allocation, yield metrics, asset breakdown
│   │   │   ├── mom-comparison/   # Month-over-month trends and Personal CPI
│   │   │   ├── savings-goals/    # Savings vaults and deposit dialogs
│   │   │   ├── subscription-radar/# Recurring subscription leak detector
│   │   │   └── wishlist/          # Cooling radar and price tracking cards
│   │   ├── merchant-rules/       # Custom merchant auto-categorization rules
│   │   ├── split-transaction/    # Multi-category receipt splitting interface
│   │   └── ui/                   # ModalShell (WCAG focus-trap), ConfirmDialog, skeletons
│   ├── constants/                # Domain constants (categories, icons, color palettes)
│   ├── hooks/                    # Custom React hooks
│   │   ├── auth/                 # usePinAuth, useWebAuthn
│   │   ├── finance-queries/      # TanStack Query selectors & cache keys
│   │   ├── transaction-mutations/# Optimistic mutation handlers & offline queue
│   │   └── useBudgetMetrics.ts   # Core aggregated cycle mathematics coordinator
│   ├── lib/                      # Core business logic and infrastructure services
│   │   ├── ai-context/           # Unified Financial Context Hub (parallel loader, sanitizer, formatter)
│   │   ├── ai-tools/             # 8 read-only Gemini Function Calling tools, resilient runner & 3-scenario simulator
│   │   ├── gemini-health.ts      # Model health & cooldown registry (429/503/timeout failover)
│   │   ├── ai-memory.ts          # Persistent AI user memory & digest feedback loop service
│   │   ├── wealth-snapshot.ts    # Net Worth snapshot & historical delta service
│   │   ├── bank-statement/       # Bank statement tokenizers, cleaners, and parsers
│   │   ├── bot/                  # Telegram bot commands, callbacks, receipt-matcher & pending-actions
│   │   ├── dashboard-image/      # Serverless infographic card generator (SVG/Canvas)
│   │   ├── financial-ai-assistant/# Gemini prompt definitions and report generators
│   │   ├── inzhur/               # Inzhur REIT statement parser and reconciliation
│   │   ├── pacing/               # Weighted pacing calculations and simulators
│   │   ├── transactions/         # Reversible reimbursement offsets & shared-bill logic
│   │   ├── date-kyiv.ts          # Timezone-independent Europe/Kyiv date & month range helpers
│   │   ├── demo-data.ts          # Realistic mock dataset for interactive demo mode
│   │   ├── offline-pin.ts        # PBKDF2 (600k) cryptographic offline access engine
│   │   ├── offline-queue.ts      # Offline localStorage synchronization queue with mutex
│   │   ├── personal-cpi.ts       # Laspeyres basket inflation index algorithm
│   │   ├── rate-limiter.ts       # In-memory sliding window rate limiter
│   │   ├── receipt-storage.ts    # Private Supabase Storage receipts bucket & base64 stripping
│   │   ├── receipt-validation.ts # Magic-bytes verification (PDF/PNG/JPEG/WEBP) & XSS shield
│   │   ├── roundup-utils.ts      # Spare change coin round-up calculations
│   │   ├── session.ts            # Web Crypto HMAC cryptographic session tokens
│   │   └── validations.ts        # Zod validation schemas across all entities
│   ├── proxy.ts                  # Reverse-proxy boundary and security headers
│   └── types/                    # Domain TypeScript types (Finance, AI, DB, Auth)
└── supabase/
    └── migrations/               # 19 production SQL migrations (RLS, indexes, soft-delete, revoked_sessions, net_worth_snapshots, ai_memories, ai_digest_history, telegram_pending_actions, atomic RPC)
```

---

## 🛡️ Zero-Trust Security Architecture

| Security Layer                        | Implementation Details                                                                                                      |
| :------------------------------------ | :-------------------------------------------------------------------------------------------------------------------------- |
| **FIDO2 / Hardware Security**         | Passwordless login via biometric sensors and hardware security keys (SimpleWebAuthn v14, `userVerification: "required"`).   |
| **Single-Use Anti-Replay Challenges** | WebAuthn login/registration challenges are persisted in `webauthn_challenges` and atomically consumed once (TTL 5m).        |
| **Persistent Session Revocation**     | Domain-separated `SESSION_SECRET` HMAC cookies (`HttpOnly`, `SameSite=Strict`) with `jti` revocation in `revoked_sessions`. |
| **Clone Attack Prevention**           | Authenticator monotonic counter verification prevents replay attacks and cloned credentials.                                |
| **Cryptographic Offline PIN**         | Client-side PBKDF2 (600,000 SHA-256 iterations, OWASP 2023+) with 5-minute lockout after 5 consecutive failures.            |
| **Constant-Time Verification**        | Prevents timing attacks across all tokens, webhooks, and PIN secrets via `crypto.timingSafeEqual`.                          |
| **Atomic PostgreSQL Rate Limiter**    | Per-IP & global PIN lockout via atomic `increment_auth_rate_limit` RPC, plus sliding-window API throttling.                 |
| **Strict Content Security Policy**    | Header directive `connect-src 'self'` blocks token exfiltration by malicious third-party scripts.                           |
| **CSV / Formula Injection Shield**    | Sanitizes dangerous spreadsheet formula prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`) in all exports.                           |
| **Database Row Level Security**       | 100% of Supabase tables are locked down with RLS; access is only granted to validated sessions.                             |
| **10-Day Trash / Soft Delete**        | Defends against accidental data loss with a 10-day quarantine retention window and 1-click restore.                         |

---

## 🧪 Testing & Quality Assurance

BudgetGraph OS enforces a **two-layer automated testing pyramid** combining fast server/math unit & integration tests (**657 Vitest tests across 70 suites**) with full-browser end-to-end verification (**42 Playwright E2E tests across Desktop Chromium & Mobile PWA**):

```bash
# Run unit & integration test suite (657 tests / 70 suites)
npm test

# Run full browser E2E suite (42 tests: Desktop 1440×900 + Mobile PWA 390×844)
npm run test:e2e

# Open interactive Playwright UI Runner for step-by-step trace debugging
npm run test:e2e:ui

# Verify strict ESLint (--max-warnings=0, React Compiler rules) & TypeScript typing (0 errors)
npm run lint
npx tsc --noEmit

# Verify code style with Prettier
npm run format:check

# Production build via Next.js Turbopack
npm run build
```

### 1. Unit & Integration Test Suites (Vitest — 70 Suites / 657 Tests)

- **Cryptography & Security:** Validates PBKDF2 offline PIN hashing, brute-force lockout thresholds, WebAuthn assertion verification, HMAC session security, and persistent session revocation (`offline-pin-security.test.ts`, `webauthn-speed-security.test.ts`).
- **Financial Calculus:** Weighted Burn Rate modeling, Personal CPI inflation indexing, dynamic cycle end-date calculations, penny-accurate transaction splits, and round-up savings rules (`burn-rate-cycle.test.ts`, `weighted-pacing.test.ts`, `personal-cpi.test.ts`, `cycle-utils.test.ts`, `split-cascade-rollback.test.ts`).
- **Behavioral Finance & Wishlist:** Validates 6-month extended cooling buffers, manual price update actions, savings goal linking, and impulse purchase protection schemas (`wishlist-price-tracking.test.ts`, `behavioral-finance.test.ts`).
- **Investment Portfolio & OVDP Bonds:** Validates bond coupon payout schedules, face value isolation (1 000 ₴/bond), dynamic received-coupon P&L calculation, maturity auto-archiving, and 30-7-3-1 day reminder cadence (`investments-helpers.test.ts`, `calendar-alerts-cron.test.ts`, `capital-transactions.test.ts`).
- **Capital Transactions & Dual-Mode Flow:** Validates bond coupon inflows, dividend payouts, broker transfers reconciliation, zero living burn-rate distortion, and dual-mode transaction drawer mechanics (`capital-transactions.test.ts`, `inzhur-import.test.ts`).
- **Financial Calendar & Alerts:** Cross-domain event aggregation, maturity date projections, auto-extension mechanics, and proactive Telegram radar scheduling (`calendar-events.test.ts`, `calendar-alerts-cron.test.ts`).
- **Parsers & Ingestion:** Statement parsing for PrivatBank, Monobank, and Inzhur REIT reports, formula injection defense, and noise stripping (`bank-statement-parser.test.ts`, `inzhur-import.test.ts`, `receipt-pdf-import.test.ts`).
- **Telegram Webhook & Unified AI:** Command parsing, callback query dispatch, infographic canvas rendering, Unified Financial Context Hub, model health cooldown & `thoughtSignature`-safe runner, Demo Mode isolation, persistent AI memory & digest feedback loop, Net Worth snapshots, and 8 Gemini Function Calling tools (`telegram-webhook.test.ts`, `unified-ai-context.test.ts`, `gemini-health-runner.test.ts`, `ai-endpoints-phase4.test.ts`, `ai-chat.test.ts`, `ai-memory.test.ts`, `ai-tools.test.ts`, `wealth-snapshot.test.ts`, `financial-ai-assistant.test.ts`).
- **Accessibility & UI Contracts:** Validates `<ModalShell>` WCAG 2.1 AA focus-trap behavior, nested scroll locking, and mobile bottom bar ergonomics (`modal-shell-focus-trap.test.ts`, `mobile-bottom-bar.test.ts`).
- **Fuzzing & Boundary Testing:** Randomized property-based testing across edge-case financial numbers and date boundaries (`financial-fuzz.test.ts`).

### 2. Browser End-to-End & Security Suite (Playwright — 7 Specs / 42 Tests)

Every E2E spec executes in real Chromium against a production Next.js build (`next start -p 3005`) across two form factors simultaneously:

- **`desktop-chromium`** (`1440×900`, `uk-UA` locale, `Europe/Kyiv` timezone)
- **`mobile-pwa`** (`390×844`, `Pixel 7` profile, `isMobile: true`, `hasTouch: true`)

#### Isolation & Zero-Production-Data Guarantees

- **Isolated `E2E_TEST_ENV`:** Defined in `playwright.config.ts` with mock credentials and local mock Supabase endpoint (`http://localhost:3005/e2e-mock-supabase`). Tests **never** touch production Supabase, Telegram, Monobank, or Gemini APIs.
- **Deterministic API Interception:** Authenticated UI flows use `page.route()` mocks with payload recorders (`e2e/helpers.ts`) to assert exact request contracts while isolating Service Worker interception (`serviceWorkers: "block"` for mocked CRUD/offline flows, `serviceWorkers: "allow"` for the dedicated SW lifecycle test).
- **Zero-Noise Assertions:** Every browser test attaches `createErrorTracker(page)` to fail immediately on any uncaught `pageerror`, `console.error`, or native `window.alert` / `window.confirm` dialog.

#### Breakdown of the 7 E2E Spec Files (21 Scenarios × 2 Viewports = 42 Tests)

| Spec File                                          | Scenarios (×2 Viewports) | Coverage & Security / UX Assertions                                                                                                                                                                                                                                                                                                                                                                                                                  |
| :------------------------------------------------- | :----------------------: | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `01-security-headers-and-api.spec.ts`              |       7 (14 tests)       | Strict CSP, HSTS, `X-Frame-Options`, `nosniff`, absent `X-Powered-By`, `/sw.js` (`no-cache` + isolated CSP), `/manifest.json` (`share_target`), `401 + no-store` on private APIs, CSRF `403` on cross-origin mutations, `/share-target` OS Share exemption (`303`), fail-closed Telegram/Monobank webhooks & `/api/classify` (`401`).                                                                                                                |
| `02-auth-pin-and-session.spec.ts`                  |       3 (6 tests)        | Unauthenticated `/` renders PIN lock screen with zero financial data leakage; invalid PIN rejection without session cookie; valid PIN login sets `HttpOnly` + `SameSite=Strict` cookie, persists across page reload, and clears cleanly on logout.                                                                                                                                                                                                   |
| `03-demo-mode-overview.spec.ts`                    |       2 (4 tests)        | `?demo=true` loads with 0 console errors, renders key pacing metrics, switches tabs on Desktop & Mobile, and verifies `<ModalShell>` WCAG 2.1 AA focus-trap (`Tab` cycling & `Escape` dismissal) on the AI Financial Analyst drawer.                                                                                                                                                                                                                 |
| `04-wealth-tab-and-modals.spec.ts`                 |       1 (2 tests)        | Wealth OS tab rendering (savings goals, investments, wishlist) and modal open/close lifecycle without layout or runtime errors.                                                                                                                                                                                                                                                                                                                      |
| `05-history-filters-and-transactions.spec.ts`      |       1 (2 tests)        | History tab transaction list, search & filter controls, `<TransactionActionSheet>` inspection, and keyboard `Escape` dismissal.                                                                                                                                                                                                                                                                                                                      |
| `06-authenticated-crud-and-confirm-dialog.spec.ts` |       3 (6 tests)        | Authenticated expense creation via `CreateTransactionDrawer` (verifies `POST /api/transactions` payload + optimistic UI); savings goal & wishlist deletion via custom dark `<ConfirmDialog>` (asserts zero native `window.confirm`); real browser Service Worker (`/sw.js`) registration lifecycle.                                                                                                                                                  |
| `07-advanced-flows-offline-split-cycle-ai.spec.ts` |       4 (8 tests)        | **Offline Mode** (`context.setOffline(true)` → TanStack Query `networkMode: "always"` enqueues expense into `budget_offline_transaction_queue` in `localStorage` & recovers online); **Split Transaction** (`SplitTransactionModal` → `POST /api/transactions/split`); **New Cycle** (`NewCycleModal` validation without `window.alert` → `POST /api/cycles`); **Financial Calendar & AI Advisor** (`ModalShell` + live `POST /api/ai/chat` dialog). |

#### Continuous Integration (`.github/workflows/ci.yml`)

GitHub Actions runs four gated stages on every push and pull request to `main`:

1. **`code-quality`** — `npm audit --audit-level=high`, Prettier format check, ESLint (`--max-warnings=0`, React Compiler rules), TypeScript `tsc --noEmit`.
2. **`test`** — Full Vitest unit & integration suite (657 tests across 70 suites).
3. **`build`** — Production Next.js Turbopack build verification.
4. **`e2e`** — Installs Playwright Chromium, builds with `E2E_TEST_ENV`, and executes all 42 Desktop + Mobile E2E tests (uploading HTML report artifacts on failure).

---

## 📡 Key API Endpoints

| Route                             |               Method                | Purpose                                          | Security & Architecture                             |
| :-------------------------------- | :---------------------------------: | :----------------------------------------------- | :-------------------------------------------------- |
| `/api/auth`                       |               `POST`                | Authenticate using PIN code                      | Constant-time comparison, Rate limited              |
| `/api/auth/webauthn/login`        |           `GET` / `POST`            | WebAuthn challenge generation & verification     | Single-use DB anti-replay challenge, Counter check  |
| `/api/auth/webauthn/register`     |           `GET` / `POST`            | Register a new FIDO2 biometric device            | Session required, WebAuthn registration verify      |
| `/api/classify`                   |               `POST`                | Sub-second categorizer for Apple Shortcuts       | Bearer secret, AI Rate limiter, Gemini fallback     |
| `/api/ai/analyze`                 |               `POST`                | Comprehensive cycle & wealth financial audit     | Session token, Unified Context, Cooldown cascade    |
| `/api/ai/chat`                    |               `POST`                | Conversational financial copilot session         | Session token, Unified Brain + 8 Function Tools     |
| `/api/ai/memories`                | `GET` / `POST` / `PATCH` / `DELETE` | Persistent AI memory & personal financial rules  | Session required, Zod validation, `no-store`, RLS   |
| `/api/transactions`               | `GET` / `POST` / `PATCH` / `DELETE` | Ingest, edit amount/metadata, and manage records | Zod validation, Split guard, Optimistic cache sync  |
| `/api/transactions/reimbursement` |               `POST`                | Apply or revert shared-bill reimbursement offset | Session required, Audit trail, Reversible           |
| `/api/transactions/split`         |               `POST`                | Split a transaction across multiple categories   | Penny balance exact match verification (0.01 ₴)     |
| `/api/transactions/restore`       |               `POST`                | Restore a transaction from the soft-delete trash | 10-day safety retention window                      |
| `/api/transactions/import-csv`    |               `POST`                | Ingest and parse bank statements                 | Memory stream, CSV injection sanitizer              |
| `/api/transactions/import-inzhur` |               `POST`                | Ingest Inzhur REIT investment reports            | Reconciliation engine, Deduplication                |
| `/api/calendar/events`            | `GET` / `POST` / `PATCH` / `DELETE` | Cross-domain calendar events aggregation & CRUD  | Session required, Zod schema validation, RLS        |
| `/api/cron/calendar-alerts`       |                `GET`                | Morning Telegram radar for upcoming maturities   | Vercel Cron Secret, Proactive cadence engine        |
| `/api/webhooks/monobank`          |               `POST`                | Official Monobank webhook integration            | Signature verification, Auto-classification         |
| `/api/webhooks/telegram`          |               `POST`                | Full-duplex Telegram bot interaction             | Secret token header guard, Canvas generator         |
| `/api/recurring/radar`            |                `GET`                | Automated subscription leak detection            | Transaction signature pattern engine                |
| `/api/cron/recurring`             |                `GET`                | Recurring billing execution & 10-day trash purge | Vercel Cron Secret (`Bearer`), Idempotent per-cycle |
| `/api/cron/pacing-alerts`         |           `GET` / `POST`            | Friday weekend radar & Monday reset alerts       | Cron secret or session, Proactive alert engine      |
| `/api/cron/digest`                |                `GET`                | Sunday weekly digest & end-of-cycle summary      | Cron secret or session, Canvas graph dispatch       |
| `/api/wishlist`                   | `GET` / `POST` / `PATCH` / `DELETE` | Cooling-off impulse defense & price tracking     | Session required, Zod schema validation, RLS        |
| `/api/cost-per-use`               | `GET` / `POST` / `PATCH` / `DELETE` | Cost-Per-Use asset amortization & usage logging  | Session required, Zod schema validation, RLS        |
| `/api/widget/summary`             |                `GET`                | Glanceable data for native iOS Scriptable widget | Bearer secret or session token, In-memory cache     |
| `/api/backup`                     |           `GET` / `POST`            | Full-system JSON state export & batch restore    | Session required, Chunked batches (250 items)       |
| `/api/backup/telegram`            |               `POST`                | Automated backup JSON dispatch to Telegram       | Cron secret or session, 30s cooldown, Document API  |

---

## 🚀 Quick Start

### 🎮 Interactive Demo Sandbox (Zero Setup Required)

#### 🌐 Option A: Instant Web Access (Zero Installation)

Explore the deployed production build instantly in your browser:  
👉 **[https://budget-graph-ai-w8r2.vercel.app/?demo=true](https://budget-graph-ai-w8r2.vercel.app/?demo=true)**

#### 💻 Option B: Local 60-Second Run

Want to run and inspect the sandbox locally?

```bash
# 1. Clone the repository and install dependencies
git clone https://github.com/mindeclipse/Budget_graphAI.git
cd Budget_graphAI
npm ci --legacy-peer-deps

# 2. Launch development server
npm run dev
```

Open **[http://localhost:3000/?demo=true](http://localhost:3000/?demo=true)** or click **"✨ Спробувати Демо-режим"** at the bottom of the authentication lock screen.

- **Pre-populated Dataset:** Realistic multi-asset portfolios (Inzhur REIT distributions, OVDP bonds, multi-currency vaults), categorized bank statements, recurring subscription radars, and dynamic pacing burn curves.
- **Zero-Risk & Offline:** Runs entirely in-memory with client-side state caching. No database mutations or cloud credentials needed.

---

### 🛠️ Production Setup (With Cloud Backend)

Follow these steps to deploy BudgetGraph OS with your own private Supabase database and external API integrations:

#### Prerequisites

- **Node.js:** version `22.x` or higher
- **npm:** version `10.x` or higher
- A **Supabase** account (PostgreSQL) and a **Google Gemini API** key

#### 1. Environment Configuration

Create a `.env.local` file in the root directory:

```env
# Supabase Database Configuration
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key

# Application Access & Session Cryptography
APP_ACCESS_PIN=1234
APP_API_SECRET=your-32-byte-secret-key-for-shortcuts-and-widgets
SESSION_SECRET=your-distinct-32-byte-secret-key-for-hmac-sessions
APP_URL=https://your-domain.vercel.app
NEXT_PUBLIC_APP_URL=https://your-domain.vercel.app

# Google Gemini API
GEMINI_API_KEY=your-gemini-api-key

# Telegram Bot Integration (Optional)
TELEGRAM_BOT_TOKEN=your-telegram-bot-token
TELEGRAM_CHAT_ID=your-telegram-chat-id
TELEGRAM_WEBHOOK_SECRET=your-webhook-secret

# Monobank Integration (Optional)
MONOBANK_TOKEN=your-monobank-personal-token
MONOBANK_WEBHOOK_SECRET=your-monobank-webhook-secret

# Cron Tasks Secret
CRON_SECRET=your-cron-secret-key
```

#### 2. Database Setup

Apply the 19 SQL migration scripts located in `supabase/migrations/` in chronological order (`YYYYMMDDHHMMSS_*.sql`) using the Supabase SQL Editor or Supabase CLI to set up schemas, RLS policies, `revoked_sessions`, `webauthn_challenges`, `net_worth_snapshots`, `ai_memories`, `ai_digest_history`, `telegram_pending_actions`, atomic balance RPCs, and performance indexes.

#### 3. Launch Development Server

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

> [!TIP]
> **Interactive Demo Mode:**  
> BudgetGraph OS includes an offline demo mode for instant testing without configuring a database. Navigate to [http://localhost:3000/?demo=true](http://localhost:3000/?demo=true) or click **"Спробувати Демо-режим"** on the authentication screen to explore fully populated charts, budgets, subscriptions, and investments.

---

## 👨‍💻 Author & Engineering Contacts

Designed and engineered as a showcase of modern mission-critical web software architecture: from low-level Web Crypto and non-linear algorithms to fluid mobile UX, offline resilience, and generative AI synergy.

- **Lead Engineer:** Yurii Khval ([@mindeclipse](https://github.com/mindeclipse))
- **Email:** [yukhval@gmail.com](mailto:yukhval@gmail.com)
- **LinkedIn:** [linkedin.com/in/mindeclipse](https://www.linkedin.com/in/mindeclipse/)

---

<div align="center">
  <sub>Crafted with mathematical rigor, uncompromising privacy standards, and passion for elegant code.</sub>
</div>
