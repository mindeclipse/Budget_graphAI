import { timingSafeEqual } from "./security";

const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 днів

type TokenPurpose = "session" | "webauthn_challenge";

const TOKEN_DOMAIN_PREFIX: Record<TokenPurpose, string> = {
  session: "session:v2:",
  webauthn_challenge: "webauthn_challenge:v2:",
};

// In-memory кеш відкликаних jti + періодична синхронізація з Supabase revoked_sessions
const revokedJtiMap = new Map<string, number>();
const REVOKED_SYNC_TTL_MS = 30_000;
let lastRevokedSyncAt = 0;
let revokedSyncInFlight: Promise<void> | null = null;

function canUseSupabaseRevocation(): boolean {
  return Boolean(
    !process.env.VITEST &&
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
    process.env.SUPABASE_SERVICE_ROLE_KEY
  );
}

async function syncRevokedSessionsIfStale(nowSec: number): Promise<void> {
  if (!canUseSupabaseRevocation()) return;
  if (Date.now() - lastRevokedSyncAt < REVOKED_SYNC_TTL_MS) return;

  if (!revokedSyncInFlight) {
    revokedSyncInFlight = (async () => {
      try {
        const { getSupabaseAdmin } = await import("./supabase-admin");
        const supabase = getSupabaseAdmin();
        const { data, error } = await supabase
          .from("revoked_sessions")
          .select("jti, expires_at")
          .gt("expires_at", new Date(nowSec * 1000).toISOString())
          .order("revoked_at", { ascending: false })
          .limit(1000);

        if (!error && Array.isArray(data)) {
          for (const row of data) {
            if (row.jti && row.expires_at) {
              const expSec = Math.floor(
                new Date(row.expires_at).getTime() / 1000
              );
              if (Number.isFinite(expSec) && expSec > nowSec) {
                revokedJtiMap.set(row.jti, expSec);
              }
            }
          }
        }
        lastRevokedSyncAt = Date.now();
      } catch {
        // Fail-open до застосування міграції revoked_sessions, щоб не блокувати вхід
        lastRevokedSyncAt = Date.now();
      } finally {
        revokedSyncInFlight = null;
      }
    })();
  }

  await revokedSyncInFlight;
}

function cleanupRevokedJtis(nowSec: number): void {
  if (revokedJtiMap.size > 500) {
    for (const [jti, exp] of revokedJtiMap.entries()) {
      if (exp < nowSec) {
        revokedJtiMap.delete(jti);
      }
    }
  }
}

function getSecretKey(): string {
  // Виділений SESSION_SECRET (зворотна сумісність з APP_API_SECRET), але НІКОЛИ не APP_ACCESS_PIN
  const secret = process.env.SESSION_SECRET || process.env.APP_API_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "[Critical Security Error] SESSION_SECRET (or APP_API_SECRET) must be configured in production environment."
      );
    }
    if (process.env.APP_ACCESS_PIN && !process.env.VITEST) {
      console.warn(
        "[Security Warning] SESSION_SECRET is not set; using dev fallback key instead of APP_ACCESS_PIN."
      );
    }
    return "dev_fallback_key_for_testing_purposes_only_32_bytes_min";
  }

  if (process.env.NODE_ENV === "production" && secret.length < 16) {
    throw new Error(
      "[Critical Security Error] SESSION_SECRET must be at least 16 characters long in production."
    );
  }

  return secret;
}

function base64UrlEncode(str: string): string {
  const utf8Bytes = new TextEncoder().encode(str);
  let binary = "";
  for (let i = 0; i < utf8Bytes.length; i++) {
    binary += String.fromCharCode(utf8Bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function base64UrlDecode(str: string): string {
  let base64 = str.replace(/-/g, "+").replace(/_/g, "/");
  while (base64.length % 4) {
    base64 += "=";
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

async function getCryptoKey(): Promise<CryptoKey> {
  const secret = getSecretKey();
  const enc = new TextEncoder();
  return await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

async function signWithDomain(
  purpose: TokenPurpose,
  encodedPayload: string
): Promise<string> {
  const key = await getCryptoKey();
  const signingInput = `${TOKEN_DOMAIN_PREFIX[purpose]}${encodedPayload}`;
  const signatureBytes = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(signingInput)
  );
  return bytesToBase64Url(new Uint8Array(signatureBytes));
}

function generateJti(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return bytesToBase64Url(bytes);
}

export interface SessionPayload {
  typ: "session";
  uid: string;
  jti: string;
  iat: number;
  exp: number;
}

/**
 * Створює криптографічно підписаний HMAC-SHA256 токен сесії з розділенням доменів.
 * Формат токена: <payload_base64url>.<signature_base64url>
 */
export async function createSessionToken(
  userId: string = "owner"
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const payload: SessionPayload = {
    typ: "session",
    uid: userId,
    jti: generateJti(),
    iat: now,
    exp: now + SESSION_TTL_SECONDS,
  };

  const payloadStr = JSON.stringify(payload);
  const encodedPayload = base64UrlEncode(payloadStr);
  const encodedSignature = await signWithDomain("session", encodedPayload);

  return `${encodedPayload}.${encodedSignature}`;
}

/**
 * Відкликає токен сесії миттєво в пам'яті та персистентно в Supabase (викликається при DELETE /api/auth).
 */
export async function revokeSessionToken(token?: string | null): Promise<void> {
  if (!token || typeof token !== "string") return;
  const parts = token.split(".");
  if (parts.length !== 2) return;

  const [encodedPayload, signature] = parts;

  let jti: string | undefined;
  let exp: number | undefined;
  try {
    // 1. Сувора перевірка HMAC-підпису та домену ДО будь-якого запису в пам'ять або БД
    // (захищає таблицю revoked_sessions від неавтентифікованого флуду фейковими jti)
    const expectedSig = await signWithDomain("session", encodedPayload);
    if (!timingSafeEqual(signature, expectedSig)) {
      return;
    }

    const payload = JSON.parse(
      base64UrlDecode(encodedPayload)
    ) as Partial<SessionPayload>;

    if (
      payload.typ !== "session" ||
      typeof payload.jti !== "string" ||
      payload.jti.length === 0 ||
      payload.jti.length > 128 ||
      typeof payload.exp !== "number" ||
      !Number.isFinite(payload.exp)
    ) {
      return;
    }

    const now = Math.floor(Date.now() / 1000);
    if (payload.exp < now) {
      return;
    }

    // Обмежуємо максимальний термін зберігання відкликаного токена стандартним TTL сесії
    jti = payload.jti;
    exp = Math.min(payload.exp, now + SESSION_TTL_SECONDS + 300);

    cleanupRevokedJtis(now);
    revokedJtiMap.set(jti, exp);
  } catch {
    // ignore malformed tokens
    return;
  }

  if (jti && exp && canUseSupabaseRevocation()) {
    try {
      const { getSupabaseAdmin } = await import("./supabase-admin");
      const supabase = getSupabaseAdmin();
      await supabase.from("revoked_sessions").upsert(
        {
          jti,
          expires_at: new Date(exp * 1000).toISOString(),
        },
        { onConflict: "jti" }
      );
      // Легке фонове прибирання прострочених записів
      await supabase
        .from("revoked_sessions")
        .delete()
        .lt("expires_at", new Date().toISOString());
    } catch {
      // Ігноруємо, якщо міграція revoked_sessions ще не застосована
    }
  }
}

/**
 * Перевіряє валідність HMAC-SHA256 токена сесії.
 * Суворо перевіряє domain separation, поле typ === "session", непорожній uid, TTL та відкликання.
 */
export async function verifySessionToken(
  token?: string | null
): Promise<{ valid: boolean; userId?: string }> {
  if (!token || typeof token !== "string") {
    return { valid: false };
  }

  const parts = token.split(".");
  if (parts.length !== 2) {
    return { valid: false };
  }

  const [encodedPayload, signature] = parts;

  try {
    const payloadStr = base64UrlDecode(encodedPayload);
    const payload = JSON.parse(payloadStr) as Partial<SessionPayload>;

    if (
      payload.typ !== "session" ||
      typeof payload.uid !== "string" ||
      payload.uid.trim().length === 0 ||
      typeof payload.exp !== "number"
    ) {
      return { valid: false };
    }

    const now = Math.floor(Date.now() / 1000);
    if (payload.exp < now) {
      return { valid: false };
    }

    if (payload.jti && revokedJtiMap.has(payload.jti)) {
      return { valid: false };
    }

    const expectedSig = await signWithDomain("session", encodedPayload);
    if (!timingSafeEqual(signature, expectedSig)) {
      return { valid: false };
    }

    if (payload.jti) {
      await syncRevokedSessionsIfStale(now);
      if (revokedJtiMap.has(payload.jti)) {
        return { valid: false };
      }
      // Якщо in-memory кеш насичений (>= 1000 записів), робимо точкову перевірку в БД
      if (revokedJtiMap.size >= 1000 && canUseSupabaseRevocation()) {
        try {
          const { getSupabaseAdmin } = await import("./supabase-admin");
          const { data: revokedRow } = await getSupabaseAdmin()
            .from("revoked_sessions")
            .select("jti, expires_at")
            .eq("jti", payload.jti)
            .maybeSingle();
          if (revokedRow?.jti) {
            revokedJtiMap.set(payload.jti, payload.exp);
            return { valid: false };
          }
        } catch {
          // ignore if table absent
        }
      }
    }

    return { valid: true, userId: payload.uid };
  } catch {
    return { valid: false };
  }
}

export interface WebAuthnChallengeCredential {
  id: string;
  public_key: string;
  counter: number;
  transports?: unknown;
}

export interface WebAuthnChallengePayload {
  typ: "webauthn_challenge";
  challenge: string;
  credentials: WebAuthnChallengeCredential[];
  iat: number;
  exp: number;
}

/**
 * Запечатує WebAuthn challenge в HMAC-підписаний токен з окремим доменом підпису.
 * Токен цього типу криптографічно несумісний з verifySessionToken().
 */
export async function sealChallengeToken(
  challenge: string,
  credentials: WebAuthnChallengeCredential[],
  ttlSeconds: number = 300
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const payload: WebAuthnChallengePayload = {
    typ: "webauthn_challenge",
    challenge,
    credentials,
    iat: now,
    exp: now + ttlSeconds,
  };

  const payloadStr = JSON.stringify(payload);
  const encodedPayload = base64UrlEncode(payloadStr);
  const encodedSignature = await signWithDomain(
    "webauthn_challenge",
    encodedPayload
  );

  return `${encodedPayload}.${encodedSignature}`;
}

/**
 * Перевіряє валідність запечатаного токена WebAuthn challenge.
 */
export async function verifyChallengeToken(
  token?: string | null
): Promise<{ valid: boolean; payload?: WebAuthnChallengePayload }> {
  if (!token || typeof token !== "string") {
    return { valid: false };
  }

  const parts = token.split(".");
  if (parts.length !== 2) {
    return { valid: false };
  }

  const [encodedPayload, signature] = parts;

  try {
    const payloadStr = base64UrlDecode(encodedPayload);
    const payload = JSON.parse(payloadStr) as Partial<WebAuthnChallengePayload>;

    if (
      payload.typ !== "webauthn_challenge" ||
      typeof payload.challenge !== "string" ||
      !Array.isArray(payload.credentials) ||
      typeof payload.exp !== "number"
    ) {
      return { valid: false };
    }

    const now = Math.floor(Date.now() / 1000);
    if (payload.exp < now) {
      return { valid: false };
    }

    const expectedSig = await signWithDomain(
      "webauthn_challenge",
      encodedPayload
    );
    if (!timingSafeEqual(signature, expectedSig)) {
      return { valid: false };
    }

    return { valid: true, payload: payload as WebAuthnChallengePayload };
  } catch {
    return { valid: false };
  }
}
