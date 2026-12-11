# 🛡️ Security Policy

BudgetGraph OS is engineered with a **Zero-Trust & Privacy-First** philosophy. Financial data and wealth records represent sensitive personal information, and our security architecture is designed to protect user confidentiality, data integrity, and authentication resilience both online and offline.

---

## 📌 Supported Versions

We provide security patches, dependency vulnerability remediation, and architectural hardening for the following releases:

| Version / Branch | Supported          | Security Status                   |
| ---------------- | ------------------ | --------------------------------- |
| `0.7.x` / `main` | :white_check_mark: | Active Security Updates & Patches |
| `< 0.7.0`        | :x:                | Deprecated / Upgrade Recommended  |

---

## 🔐 Architectural Security Highlights

1. **Hardware-Bound Biometrics (WebAuthn / FIDO2 Passkeys)**:
   - Passwordless authentication leveraging strict user verification (`userVerification: "required"`) via Touch ID, Face ID, Windows Hello, or hardware security keys (YubiKey).
   - Private keys never leave the secure enclave of the user's physical device.
   - Server-side single-use anti-replay challenges (`webauthn_challenges`) paired with domain-separated HMAC-SHA256 `HttpOnly` session cookies (`SESSION_SECRET`) and server-side session revocation (`jti`).
   - Resistant to credential stuffing, brute force, replay, and phishing attacks.

2. **Offline-First Cryptography (PBKDF2 + SHA-256)**:
   - Offline authentication verifies PIN codes locally inside Web Crypto API.
   - Key derivation utilizes **PBKDF2 with HMAC-SHA256 (600,000 iterations)** with a cryptographically secure 16-byte random salt (OWASP 2023+ recommendation).
   - Atomic PostgreSQL-backed rate limiting (`increment_auth_rate_limit` RPC) with per-IP and global lockout plus offline progressive lockout prevent brute-force attempts.

3. **Hardened Content Security Policy & Perimeter Defense**:
   - Strict Content Security Policy (`connect-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`) with zero `'unsafe-eval'` dynamic script execution.
   - Origin / `Sec-Fetch-Site` verification and CSRF blocking on state-modifying requests (`POST`, `PATCH`, `DELETE`), with `Cache-Control: no-store` on API responses.
   - Constant-work, constant-time string comparisons (`timingSafeEqual`) across all API tokens, session cookies, and authentication payloads to defend against timing attacks.

4. **Spreadsheet & Formula Injection Protection**:
   - Universal sanitization of dangerous formula prefixes (`=`, `+`, `-`, `@`, `|`, `\t`, `\r`, `\n`, BOM `\uFEFF`) in Excel exports, bank statements (Monobank, PrivatBank), and REIT investment reports (Inzhur).

5. **Database Isolation & Single-Tenant Default-Deny RLS**:
   - Designed as a single-tenant personal finance OS where all Supabase PostgreSQL tables enforce **Row Level Security (RLS) with default-deny policies** (`lockdown_rls.sql`), completely blocking direct `anon` and `authenticated` PostgREST access.
   - All data access is strictly mediated by authenticated Next.js API Route Handlers using server-only service-role credentials, Zod schema validation, and parameterized queries (with `.ilike()` wildcard escaping).
   - Receipt attachments are stored in a private Supabase Storage bucket (`receipts`) served only through authenticated API endpoints.

6. **Zero PII Exposure in Demo Mode**:
   - The interactive demo environment (`/?demo=true`) operates strictly on lazy-loaded, synthetic mock datasets in memory.
   - No production database, user credentials, or real banking transactions are ever exposed or queried in demo mode.

7. **Telegram Bot Full-Duplex Webhook Security**:
   - Webhook ingress is fail-closed and validates `X-Telegram-Bot-Api-Secret-Token` and `TELEGRAM_CHAT_ID` on every incoming request using constant-time comparison.
   - All AI-generated and user-supplied text rendered in Telegram HTML mode is sanitized via `escapeHtml` before formatting.

8. **Automated Static & Dynamic Quality Assurance**:
   - 538 automated unit and integration tests across 55 test suites run in isolated Vitest v5 worker threads.
   - Continuous verification of cryptographic auth, WebAuthn anti-replay, rollback safety, cascade soft-deletes, formula sanitization, and transaction parsing algorithms.

---

## 🚨 Reporting a Vulnerability

We deeply appreciate the efforts of security researchers and community members who practice **Responsible & Coordinated Vulnerability Disclosure**.

If you discover a security vulnerability or potential exposure in BudgetGraph OS, **please do not disclose it publicly** (e.g., via public GitHub Issues, discussions, or social media).

### How to Report:

1. **GitHub Security Advisory (Recommended)**:
   - Navigate to the **[Security tab](https://github.com/mindeclipse/Budget_graphAI/security)** in this repository.
   - Click **"Report a vulnerability"** to initiate a private security advisory report.

2. **Direct Email Contact**:
   - Send an encrypted or direct email to: **[yukhval@gmail.com](mailto:yukhval@gmail.com)**
   - Subject line: `[SECURITY] Vulnerability Report: BudgetGraph OS`

### What to Include in Your Report:

To help us investigate and patch the issue as quickly as possible, please provide:

- A clear description of the vulnerability and its potential impact.
- Step-by-step reproduction instructions or a minimal Proof of Concept (PoC).
- Affected endpoints, components, or client-side hooks.
- Suggested remediations or fixes, if known.

---

## ⏱️ Response & Disclosure Timeline

We take security reports with high urgency and follow this response framework:

- **Initial Acknowledgment**: Within **24–48 hours** of report receipt.
- **Triage & Impact Assessment**: Within **3–5 business days**.
- **Remediation & Patching**: High/Critical vulnerabilities are prioritized for immediate remediation in `main`.
- **Public Disclosure**: Coordinated after the fix is merged and deployed, crediting the reporter (unless anonymity is requested).

---

## 🛠️ Security Best Practices for Self-Hosting

When deploying your own instance of BudgetGraph OS:

- **Environment Variables**: Never commit `.env.local` or push secret keys to version control.
- **Enforce HTTPS**: WebAuthn Passkeys and Service Worker Progressive Web App (PWA) capabilities strictly require a secure HTTPS context.
- **Rotate Secrets**: Ensure `SESSION_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, and `CRON_SECRET` are generated using cryptographically random high-entropy strings (≥ 32 bytes), and set `APP_URL` to your canonical HTTPS origin.
- **Supabase Policies**: Verify all database migration scripts in `supabase/migrations/` have been executed with RLS enabled on all public tables.

---

<div align="center">
  <sub>BudgetGraph OS — Built on transparency, privacy, and mathematical rigor.</sub>
</div>
