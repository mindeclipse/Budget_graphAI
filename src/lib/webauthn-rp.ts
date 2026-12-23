import { getSupabaseAdmin } from "./supabase-admin";

/**
 * Довірене визначення WebAuthn rpID та expectedOrigin.
 * Використовує конфігурований APP_URL / WEBAUTHN_RP_ID або системні змінні Vercel замість довіри Host-заголовку.
 */
export function getWebAuthnRpInfo(req: Request): {
  rpID: string;
  expectedOrigin: string;
} {
  const configuredUrl =
    process.env.APP_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : undefined) ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined);
  const configuredRpId = process.env.WEBAUTHN_RP_ID;

  // У dev/test-режимі дозволяємо localhost із заголовка host
  const rawHost = req.headers.get("host") || "localhost:3000";
  const [hostWithoutPort] = rawHost.split(":");
  const isLocalhost =
    hostWithoutPort === "localhost" || hostWithoutPort === "127.0.0.1";

  if (process.env.NODE_ENV !== "production" && isLocalhost) {
    return {
      rpID: configuredRpId || hostWithoutPort,
      expectedOrigin: `http://${rawHost}`,
    };
  }

  if (configuredUrl) {
    try {
      const parsed = new URL(configuredUrl);
      const rpID = configuredRpId || parsed.hostname;
      return {
        rpID,
        expectedOrigin: parsed.origin,
      };
    } catch {
      // ignore invalid URL below and fail closed in production
    }
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "WebAuthn origin is not configured (set APP_URL / WEBAUTHN_RP_ID)"
    );
  }

  const proto = isLocalhost ? "http" : "https";
  return {
    rpID: configuredRpId || hostWithoutPort,
    expectedOrigin: `${proto}://${rawHost}`,
  };
}

// In-memory реєстр одноразово спожитих challenge (допоміжний dev/local захист від replay)
const consumedChallenges = new Map<string, number>();

function cleanupConsumedChallenges(nowMs: number): void {
  if (consumedChallenges.size > 500) {
    for (const [ch, exp] of consumedChallenges.entries()) {
      if (exp < nowMs) {
        consumedChallenges.delete(ch);
      }
    }
  }
}

/**
 * Зберігає WebAuthn challenge у БД для міжінстансного anti-replay.
 * У production падає закрито (fail-closed), якщо запис у БД не вдався.
 */
export async function storeServerChallenge(
  challenge: string,
  purpose: "login" | "register",
  ttlSeconds: number = 300
): Promise<void> {
  const supabase = getSupabaseAdmin();
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();

  // Принагідно очищуємо прострочені challenge, щоб таблиця не розросталася
  await Promise.resolve(
    supabase.from("webauthn_challenges").delete().lt("expires_at", nowIso)
  ).catch(() => {});

  const { error } = await supabase.from("webauthn_challenges").insert({
    challenge,
    purpose,
    expires_at: expiresAt,
  });

  if (error) {
    if (error.code === "42P01" && process.env.NODE_ENV !== "production") {
      return;
    }
    throw new Error(`Failed to persist WebAuthn challenge: ${error.message}`);
  }
}

/**
 * Атомарно споживає WebAuthn challenge (гарантує одноразове використання — fail-closed anti-replay).
 * Повертає false, якщо challenge уже використаний, прострочений або БД недоступна.
 */
export async function consumeServerChallenge(
  challenge: string,
  purpose: "login" | "register"
): Promise<boolean> {
  const nowMs = Date.now();
  cleanupConsumedChallenges(nowMs);

  // 1. Локальна перевірка replay в межах інстансу
  if (consumedChallenges.has(challenge)) {
    return false;
  }

  // 2. Атомарне видалення в БД (fail-closed при збої або відсутності запису)
  try {
    const supabase = getSupabaseAdmin();
    const nowIso = new Date(nowMs).toISOString();
    const { data, error } = await supabase
      .from("webauthn_challenges")
      .delete()
      .eq("challenge", challenge)
      .eq("purpose", purpose)
      .gt("expires_at", nowIso)
      .select("challenge");

    if (error) {
      if (error.code === "42P01" && process.env.NODE_ENV !== "production") {
        consumedChallenges.set(challenge, nowMs + 5 * 60 * 1000);
        return true;
      }
      console.error("[WebAuthn] Challenge consume DB error:", error.message);
      return false;
    }

    if (!data || data.length === 0) {
      return false;
    }
  } catch (err) {
    console.error("[WebAuthn] Challenge consume exception:", err);
    return false;
  }

  consumedChallenges.set(challenge, nowMs + 5 * 60 * 1000);
  return true;
}
