import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  AuthenticationResponseJSON,
  AuthenticatorTransport,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  createSessionToken,
  sealChallengeToken,
  verifyChallengeToken,
} from "@/lib/session";
import { getClientIp } from "@/lib/security";
import {
  checkAiRateLimit,
  checkRateLimit,
  recordFailedAttempt,
  resetRateLimit,
} from "@/lib/rate-limiter";
import {
  getWebAuthnRpInfo,
  storeServerChallenge,
  consumeServerChallenge,
} from "@/lib/webauthn-rp";

interface WebAuthnCredentialRow {
  id: string;
  transports: AuthenticatorTransport[] | null;
  public_key: string;
  counter: number;
}

// GET: запит параметрів для виклику сканера Face ID / Touch ID
export async function GET(req: Request) {
  const ip = getClientIp(new Headers(req.headers));
  const rateKey = `webauthn_get_${ip}`;
  const limitStatus = checkAiRateLimit(rateKey, 120, 60 * 1000);
  if (!limitStatus.allowed) {
    return NextResponse.json(
      {
        error: "Забагато запитів біометричного входу. Спробуйте за хвилину.",
      },
      {
        status: 429,
        headers: {
          "Retry-After": String(limitStatus.retryAfterSeconds || 60),
        },
      }
    );
  }

  try {
    const { rpID } = getWebAuthnRpInfo(req);
    const supabase = getSupabaseAdmin();

    const { data: credentials, error } = await supabase
      .from("webauthn_credentials")
      .select("id, transports, public_key, counter");

    if (error) {
      console.error("[WebAuthn Login GET] DB error:", error);
      return NextResponse.json(
        { error: "Помилка завантаження ключів" },
        { status: 500 }
      );
    }

    if (!credentials || credentials.length === 0) {
      return NextResponse.json(
        { error: "Не знайдено прив'язаних пристроїв" },
        { status: 404 }
      );
    }

    const typedCredentials = credentials as WebAuthnCredentialRow[];
    const options = await generateAuthenticationOptions({
      rpID,
      allowCredentials: typedCredentials.map((c) => ({
        id: c.id,
        transports: c.transports || undefined,
      })),
      userVerification: "required",
    });

    // Зберігаємо challenge на сервері для атомарного anti-replay (fail-closed)
    await storeServerChallenge(options.challenge, "login", 300);

    // Запечатуємо лише challenge у доменно-відокремлений HMAC cookie
    const sealedChallenge = await sealChallengeToken(
      options.challenge,
      [],
      300
    );

    const cookieStore = await cookies();
    cookieStore.set("webauthn_auth_challenge", sealedChallenge, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      maxAge: 300,
      path: "/",
    });

    return NextResponse.json(options, {
      headers: {
        "Cache-Control": "private, no-store, no-cache, must-revalidate",
      },
    });
  } catch (err) {
    console.error("[WebAuthn Login GET] Unexpected error:", err);
    return NextResponse.json(
      { error: "Не вдалося ініціювати біометричний вхід" },
      { status: 500 }
    );
  }
}

// POST: верифікація підпису Face ID / Touch ID із захистом від Replay та перебору
export async function POST(req: Request) {
  const ip = getClientIp(new Headers(req.headers));
  const rateKey = `webauthn_${ip}`;
  const limitStatus = await checkRateLimit(rateKey);
  if (!limitStatus.allowed) {
    return NextResponse.json(
      {
        error: `Забагато спроб біометричного входу. Спробуйте через ${limitStatus.waitMinutes || 15} хв.`,
      },
      { status: 429 }
    );
  }

  const cookieStore = await cookies();
  const rawChallengeCookie = cookieStore.get("webauthn_auth_challenge")?.value;

  if (!rawChallengeCookie) {
    return NextResponse.json({ error: "Виклик застарів" }, { status: 400 });
  }

  // Сувора перевірка HMAC-підпису та TTL challenge (без непідписаного fallback!)
  const { valid, payload } = await verifyChallengeToken(rawChallengeCookie);
  if (!valid || !payload) {
    cookieStore.delete("webauthn_auth_challenge");
    await recordFailedAttempt(rateKey);
    return NextResponse.json(
      { error: "Недійсний або прострочений виклик" },
      { status: 400 }
    );
  }

  const expectedChallenge = payload.challenge;

  let body: AuthenticationResponseJSON;
  try {
    body = (await req.json()) as AuthenticationResponseJSON;
  } catch {
    return NextResponse.json({ error: "Некоректний запит" }, { status: 400 });
  }

  if (!body?.id || typeof body.id !== "string") {
    return NextResponse.json(
      { error: "Відсутній ідентифікатор пристрою" },
      { status: 400 }
    );
  }

  // Одноразове атомарне споживання challenge (fail-closed anti-replay)
  const challengeConsumed = await consumeServerChallenge(
    expectedChallenge,
    "login"
  );
  cookieStore.delete("webauthn_auth_challenge");

  if (!challengeConsumed) {
    await recordFailedAttempt(rateKey);
    return NextResponse.json(
      { error: "Виклик уже використано або застарів" },
      { status: 400 }
    );
  }

  try {
    const { rpID, expectedOrigin } = getWebAuthnRpInfo(req);
    const supabase = getSupabaseAdmin();

    // Завжди зчитуємо актуальний ключ та counter із БД (жодного застарілого кешу)
    const { data: fetchCredential, error: fetchError } = await supabase
      .from("webauthn_credentials")
      .select("id, transports, public_key, counter")
      .eq("id", body.id)
      .maybeSingle();

    if (fetchError || !fetchCredential) {
      await recordFailedAttempt(rateKey);
      return NextResponse.json(
        { error: "Пристрій не розпізнано" },
        { status: 404 }
      );
    }

    const dbCredential = fetchCredential as WebAuthnCredentialRow;

    const verification = await verifyAuthenticationResponse({
      response: body,
      expectedChallenge,
      expectedOrigin,
      expectedRPID: rpID,
      requireUserVerification: true,
      credential: {
        id: dbCredential.id,
        publicKey: Buffer.from(dbCredential.public_key, "base64url"),
        counter: Number(dbCredential.counter),
        transports: dbCredential.transports || undefined,
      },
    });

    if (!verification.verified) {
      await recordFailedAttempt(rateKey);
      return NextResponse.json(
        { error: "Біометричний підпис не підтверджено" },
        { status: 401 }
      );
    }

    await resetRateLimit(rateKey);
    await resetRateLimit(`webauthn_get_${ip}`);

    const newCounter = verification.authenticationInfo.newCounter;

    const sessionToken = await createSessionToken("owner");
    cookieStore.set("finance_session", sessionToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      maxAge: 60 * 60 * 24 * 30,
      path: "/",
    });

    try {
      const { error: updateError } = await supabase
        .from("webauthn_credentials")
        .update({ counter: newCounter })
        .eq("id", dbCredential.id);
      if (updateError) {
        console.error(
          "[WebAuthn Login POST] Counter update DB error:",
          updateError
        );
      }
    } catch (err: unknown) {
      console.error("[WebAuthn Login POST] Counter update exception:", err);
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    await recordFailedAttempt(rateKey);
    console.error("Помилка біометричної аутентифікації:", err);
    return NextResponse.json(
      { error: "Помилка автентифікації" },
      { status: 401 }
    );
  }
}
