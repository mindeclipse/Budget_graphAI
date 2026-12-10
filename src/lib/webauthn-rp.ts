import { getSupabaseAdmin } from "./supabase-admin";

/**
 * Довірене визначення WebAuthn rpID та expectedOrigin.
 * Використовує конфігурований APP_URL / WEBAUTHN_RP_ID замість сліпої довіри до X-Forwarded-Host.
 */
export function getWebAuthnRpInfo(req: Request): {
  rpID: string;
  expectedOrigin: string;
} {
  const configuredUrl = process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL;
  const configuredRpId = process.env.WEBAUTHN_RP_ID;

  // У dev-режимі дозволяємо localhost із заголовка host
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
      // Fallback до host нижче
    }
  }

  const proto = isLocalhost ? "http" : "https";
  return {
    rpID: configuredRpId || hostWithoutPort,
    expectedOrigin: `${proto}://${rawHost}`,
  };
}

// In-memory реєстр одноразово спожитих challenge (захист від replay навіть без БД-таблиці)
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
 * Зберігає WebAuthn challenge у БД (якщо таблиця webauthn_challenges існує) для міжінстансного anti-replay.
 */
export async function storeServerChallenge(
  challenge: string,
  purpose: "login" | "register",
  ttlSeconds: number = 300
): Promise<void> {
  try {
    const supabase = getSupabaseAdmin();
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();
    const { error } = await supabase.from("webauthn_challenges").insert({
      challenge,
      purpose,
      expires_at: expiresAt,
    });
    if (error && error.code !== "42P01") {
      console.warn("[WebAuthn] Failed to persist challenge:", error.message);
    }
  } catch {
    // Graceful fallback: HMAC-cookie + in-memory consumed set залишаються активними
  }
}

/**
 * Атомарно споживає WebAuthn challenge (гарантує одноразове використання — захист від Replay).
 * Повертає false, якщо challenge уже був використаний або прострочений.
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

  // 2. Атомарне видалення в БД (якщо таблиця webauthn_challenges створена міграцією)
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

    if (!error) {
      if (!data || data.length === 0) {
        return false;
      }
    } else if (error.code !== "42P01") {
      console.warn("[WebAuthn] Challenge consume DB warning:", error.message);
    }
  } catch {
    // Якщо таблиця ще не мігрована — покладаємося на in-memory anti-replay + HMAC TTL
  }

  consumedChallenges.set(challenge, nowMs + 5 * 60 * 1000);
  return true;
}
