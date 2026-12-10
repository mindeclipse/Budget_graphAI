import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { timingSafeEqual, getClientIp } from "@/lib/security";
import {
  createSessionToken,
  verifySessionToken,
  revokeSessionToken,
} from "@/lib/session";
import {
  checkRateLimit,
  recordFailedAttempt,
  resetRateLimit,
} from "@/lib/rate-limiter";

const GLOBAL_PIN_RATE_KEY = "__global_pin_attempts__";
const MAX_GLOBAL_PIN_ATTEMPTS = 15;

export async function POST(req: Request) {
  try {
    const ip = getClientIp(new Headers(req.headers));

    // Розподілена перевірка блокування: per-IP + глобальний ліміт на PIN (захист від distributed brute-force)
    const [ipLimit, globalLimit] = await Promise.all([
      checkRateLimit(ip),
      checkRateLimit(GLOBAL_PIN_RATE_KEY),
    ]);

    if (!ipLimit.allowed || !globalLimit.allowed) {
      const waitMinutes = Math.max(
        ipLimit.waitMinutes || 0,
        globalLimit.waitMinutes || 0,
        15
      );
      return NextResponse.json(
        {
          error: `Забагато спроб. Спробуйте через ${waitMinutes} хв.`,
        },
        { status: 429 }
      );
    }

    const { pin } = await req.json();
    const correctPin = process.env.APP_ACCESS_PIN;

    const isPinValid =
      typeof pin === "string" &&
      typeof correctPin === "string" &&
      correctPin.length > 0 &&
      timingSafeEqual(pin, correctPin);

    if (!isPinValid) {
      // Затримка 1 секунда проти атак повного перебору (brute-force)
      await new Promise((resolve) => setTimeout(resolve, 1000));

      // Фіксація невдалої спроби (per-IP та глобально)
      await Promise.all([
        recordFailedAttempt(ip),
        recordFailedAttempt(GLOBAL_PIN_RATE_KEY, MAX_GLOBAL_PIN_ATTEMPTS),
      ]);

      return NextResponse.json({ error: "Невірний PIN-код" }, { status: 401 });
    }

    // Скидаємо лічильники при успішному вході
    await Promise.all([
      resetRateLimit(ip),
      resetRateLimit(GLOBAL_PIN_RATE_KEY),
    ]);

    // Створюємо криптографічно підписаний HMAC-SHA256 токен із domain separation
    const sessionToken = await createSessionToken("owner");

    const cookieStore = await cookies();
    cookieStore.set("finance_session", sessionToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      maxAge: 60 * 60 * 24 * 30, // 30 днів
      path: "/",
    });

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: "Помилка сервера" }, { status: 500 });
  }
}

export async function GET() {
  const cookieStore = await cookies();
  const session = cookieStore.get("finance_session")?.value;

  const { valid } = await verifySessionToken(session);
  return NextResponse.json(
    { authenticated: valid },
    {
      headers: {
        "Cache-Control": "private, no-store, no-cache, must-revalidate",
      },
    }
  );
}

export async function DELETE() {
  const cookieStore = await cookies();
  const session = cookieStore.get("finance_session")?.value;
  await revokeSessionToken(session);
  cookieStore.delete("finance_session");
  return NextResponse.json({ success: true });
}
