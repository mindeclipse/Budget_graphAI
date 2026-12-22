import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "@/lib/security";
import { verifySessionToken } from "@/lib/session";

function getAllowedHosts(req: NextRequest): Set<string> {
  const allowed = new Set<string>();
  const directHost = req.headers.get("host");
  if (directHost) allowed.add(directHost.toLowerCase());

  const configuredUrl = process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL;
  if (configuredUrl) {
    try {
      allowed.add(new URL(configuredUrl).host.toLowerCase());
    } catch {
      // ignore invalid URL
    }
  }
  return allowed;
}

function checkCsrfOrigin(req: NextRequest): NextResponse | null {
  if (!["POST", "PATCH", "DELETE", "PUT"].includes(req.method)) {
    return null;
  }

  const origin = req.headers.get("origin");
  const secFetchSite = req.headers.get("sec-fetch-site");
  const allowedHosts = getAllowedHosts(req);

  if (origin) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (allowedHosts.size > 0 && !allowedHosts.has(originHost)) {
        return NextResponse.json(
          { error: "Forbidden: Cross-Origin request blocked" },
          { status: 403 }
        );
      }
    } catch {
      return NextResponse.json(
        { error: "Forbidden: Invalid Origin header" },
        { status: 403 }
      );
    }
    return null;
  }

  // Якщо Origin відсутній, перевіряємо Sec-Fetch-Site для захисту від cross-site форм/редиректів
  if (
    secFetchSite &&
    secFetchSite !== "same-origin" &&
    secFetchSite !== "none"
  ) {
    return NextResponse.json(
      { error: "Forbidden: Cross-Site request blocked" },
      { status: 403 }
    );
  }

  return null;
}

function withNoStoreApiHeaders(
  pathname: string,
  res: NextResponse
): NextResponse {
  if (pathname.startsWith("/api/")) {
    res.headers.set(
      "Cache-Control",
      "private, no-store, no-cache, must-revalidate"
    );
    res.headers.set("Pragma", "no-cache");
  }
  return res;
}

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // 1. Статичні ресурси PWA та Next.js
  if (
    pathname.startsWith("/_next") ||
    pathname === "/favicon.ico" ||
    pathname === "/manifest.json" ||
    pathname === "/manifest.webmanifest" ||
    pathname === "/sw.js" ||
    (!pathname.startsWith("/api/") &&
      /\.(png|jpg|jpeg|svg|webp|ico)$/.test(pathname))
  ) {
    return NextResponse.next();
  }

  // 2. Вебхуки (мають власну секретну автентифікацію)
  if (pathname.startsWith("/api/webhooks")) {
    return withNoStoreApiHeaders(pathname, NextResponse.next());
  }

  // 2а. Серверний fallback для Web Share Target API (приймає cross-site POST від OS Share Sheet і робить 303 редирект без мутації БД)
  if (pathname === "/share-target") {
    return NextResponse.next();
  }

  // 2б. Автентифікація (/api/auth): дозволяємо вхід, але захищаємо ВСІ мутуючі запити (POST/DELETE) від CSRF
  if (pathname.startsWith("/api/auth")) {
    const csrfError = checkCsrfOrigin(req);
    if (csrfError) return csrfError;
    return withNoStoreApiHeaders(pathname, NextResponse.next());
  }

  // 3. Авторизація зовнішніх викликів через Bearer-токен (Apple Shortcuts, Cron, Віджет)
  const authHeader = req.headers.get("authorization");
  const appSecretKey = process.env.APP_API_SECRET;
  const cronSecretKey = process.env.CRON_SECRET;

  // А. Шорткат класифікації чеків Apple Pay (/api/classify)
  if (pathname.startsWith("/api/classify")) {
    if (
      appSecretKey &&
      authHeader &&
      timingSafeEqual(authHeader, `Bearer ${appSecretKey}`)
    ) {
      return withNoStoreApiHeaders(pathname, NextResponse.next());
    }

    return NextResponse.json(
      { error: "Unauthorized: Invalid or missing Bearer token" },
      { status: 401 }
    );
  }

  // Б. Шорткат округлення залишку (/api/roundup/balance)
  if (pathname.startsWith("/api/roundup/balance")) {
    if (
      appSecretKey &&
      authHeader &&
      timingSafeEqual(authHeader, `Bearer ${appSecretKey}`)
    ) {
      return withNoStoreApiHeaders(pathname, NextResponse.next());
    }
  }

  // В. Віддалений запуск бекапу в Telegram (/api/backup/telegram)
  if (pathname.startsWith("/api/backup/telegram")) {
    if (
      cronSecretKey &&
      authHeader &&
      timingSafeEqual(authHeader, `Bearer ${cronSecretKey}`)
    ) {
      return withNoStoreApiHeaders(pathname, NextResponse.next());
    }
  }

  // Г. Віджет для iPhone (/api/widget/summary)
  if (pathname.startsWith("/api/widget/summary")) {
    if (
      appSecretKey &&
      authHeader &&
      timingSafeEqual(authHeader, `Bearer ${appSecretKey}`)
    ) {
      return withNoStoreApiHeaders(pathname, NextResponse.next());
    }
  }

  // Д. Фоновий планувальник (/api/cron)
  if (pathname.startsWith("/api/cron")) {
    if (
      cronSecretKey &&
      authHeader &&
      timingSafeEqual(authHeader, `Bearer ${cronSecretKey}`)
    ) {
      return withNoStoreApiHeaders(pathname, NextResponse.next());
    }

    const session = req.cookies.get("finance_session")?.value;
    const { valid } = await verifySessionToken(session);
    if (valid) {
      const csrfError = checkCsrfOrigin(req);
      if (csrfError) return csrfError;
      return withNoStoreApiHeaders(pathname, NextResponse.next());
    }

    if (process.env.NODE_ENV === "test" && !cronSecretKey) {
      return withNoStoreApiHeaders(pathname, NextResponse.next());
    }

    return NextResponse.json(
      { error: "Unauthorized: Invalid or missing Cron token" },
      { status: 401 }
    );
  }

  // 4. Захист від CSRF для всіх сесійних змінюючих запитів браузера
  const csrfError = checkCsrfOrigin(req);
  if (csrfError) return csrfError;

  const session = req.cookies.get("finance_session")?.value;
  const { valid } = await verifySessionToken(session);

  // 5. Блокування неавторизованих звернень до внутрішніх API веб-інтерфейсу
  if (!valid) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.next();
  }

  return withNoStoreApiHeaders(pathname, NextResponse.next());
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
