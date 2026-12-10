import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  verifySessionToken,
  sealChallengeToken,
  verifyChallengeToken,
} from "@/lib/session";
import { invalidateWebAuthnCache } from "@/lib/webauthn-cache";
import {
  getWebAuthnRpInfo,
  storeServerChallenge,
  consumeServerChallenge,
} from "@/lib/webauthn-rp";

// GET: генерація підписаного виклику (challenge) для створення Passkey
export async function GET(req: Request) {
  const cookieStore = await cookies();
  const session = cookieStore.get("finance_session")?.value;
  const { valid } = await verifySessionToken(session);

  if (!valid) {
    return NextResponse.json({ error: "Не авторизовано" }, { status: 401 });
  }

  const { rpID } = getWebAuthnRpInfo(req);
  const supabase = getSupabaseAdmin();

  const { data: existing, error: fetchError } = await supabase
    .from("webauthn_credentials")
    .select("id, transports");

  if (fetchError) {
    console.error("[WebAuthn Register GET] DB error:", fetchError);
    return NextResponse.json(
      { error: "Не вдалося отримати збережені ключі" },
      { status: 500 }
    );
  }

  const excludeCredentials =
    existing?.map((c) => ({
      id: c.id,
      transports: c.transports,
    })) || [];

  const options = await generateRegistrationOptions({
    rpName: "Особисті Фінанси",
    rpID,
    userID: new TextEncoder().encode("owner"),
    userName: "owner@finance",
    userDisplayName: "Власник",
    attestationType: "none",
    excludeCredentials,
    authenticatorSelection: {
      residentKey: "preferred",
      userVerification: "required",
    },
  });

  await storeServerChallenge(options.challenge, "register", 300);
  const sealedChallenge = await sealChallengeToken(options.challenge, [], 300);

  cookieStore.set("webauthn_reg_challenge", sealedChallenge, {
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
}

// POST: перевірка криптографічної відповіді пристрою та запис публічного ключа
export async function POST(req: Request) {
  const cookieStore = await cookies();
  const session = cookieStore.get("finance_session")?.value;
  const { valid } = await verifySessionToken(session);

  if (!valid) {
    return NextResponse.json({ error: "Не авторизовано" }, { status: 401 });
  }

  const rawChallengeCookie = cookieStore.get("webauthn_reg_challenge")?.value;
  if (!rawChallengeCookie) {
    return NextResponse.json({ error: "Виклик застарів" }, { status: 400 });
  }

  const { valid: challengeValid, payload } =
    await verifyChallengeToken(rawChallengeCookie);
  cookieStore.delete("webauthn_reg_challenge");

  if (!challengeValid || !payload) {
    return NextResponse.json(
      { error: "Недійсний або прострочений виклик" },
      { status: 400 }
    );
  }

  const expectedChallenge = payload.challenge;
  const consumed = await consumeServerChallenge(expectedChallenge, "register");
  if (!consumed) {
    return NextResponse.json(
      { error: "Виклик уже використано або застарів" },
      { status: 400 }
    );
  }

  const body = await req.json();
  const { rpID, expectedOrigin } = getWebAuthnRpInfo(req);

  try {
    const verification = await verifyRegistrationResponse({
      response: body,
      expectedChallenge,
      expectedOrigin,
      expectedRPID: rpID,
      requireUserVerification: true,
    });

    if (!verification.verified || !verification.registrationInfo) {
      return NextResponse.json(
        { error: "Помилка валідації біометрії" },
        { status: 400 }
      );
    }

    const { credential, credentialDeviceType, credentialBackedUp } =
      verification.registrationInfo;

    const publicKeyBase64 = Buffer.from(credential.publicKey).toString(
      "base64url"
    );
    const supabase = getSupabaseAdmin();

    const { error: insertError } = await supabase
      .from("webauthn_credentials")
      .insert({
        id: credential.id,
        public_key: publicKeyBase64,
        counter: credential.counter,
        device_type: credentialDeviceType,
        backed_up: credentialBackedUp,
        transports: credential.transports || [],
      });

    if (insertError) {
      console.error("[WebAuthn Register POST] DB insert error:", insertError);
      throw insertError;
    }

    invalidateWebAuthnCache();

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("Помилка реєстрації WebAuthn:", err);
    return NextResponse.json(
      { error: "Не вдалося прив'язати пристрій" },
      { status: 500 }
    );
  }
}
