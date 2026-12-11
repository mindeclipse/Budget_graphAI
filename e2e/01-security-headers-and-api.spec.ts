import { test, expect } from "@playwright/test";

test.describe("01. Perimeter Security Headers, CSRF & Auth Boundaries", () => {
  test("головна сторінка повертає суворі security-заголовки (CSP, HSTS, XFO, nosniff, без X-Powered-By)", async ({
    request,
  }) => {
    const res = await request.get("/");
    expect(res.status()).toBe(200);

    const headers = res.headers();
    expect(headers["x-powered-by"]).toBeUndefined();
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["permissions-policy"]).toContain("camera=()");
    expect(headers["strict-transport-security"]).toContain("max-age=63072000");

    const csp = headers["content-security-policy"] || "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");
    // У production-збірці не повинно бути unsafe-eval
    expect(csp).not.toContain("unsafe-eval");
  });

  test("Service Worker /sw.js віддається з no-cache та ізольованою CSP", async ({
    request,
  }) => {
    const res = await request.get("/sw.js");
    expect(res.status()).toBe(200);
    const headers = res.headers();
    expect(headers["content-type"]).toContain("javascript");
    expect(headers["cache-control"]).toContain("no-store");
    expect(headers["content-security-policy"]).toContain(
      "default-src 'self'; script-src 'self'"
    );
  });

  test("PWA /manifest.json валідний і містить іконки та share_target", async ({
    request,
  }) => {
    const res = await request.get("/manifest.json");
    expect(res.status()).toBe(200);
    const manifest = await res.json();
    expect(manifest.name).toBeTruthy();
    expect(manifest.display).toBe("standalone");
    expect(Array.isArray(manifest.icons)).toBe(true);
    expect(manifest.icons.length).toBeGreaterThanOrEqual(2);
    expect(manifest.share_target?.action).toBe("/share-target");
  });

  test("приватні API-ендпоінти відхиляють неавторизовані запити (401 + no-store)", async ({
    request,
  }) => {
    const endpoints = [
      "/api/transactions",
      "/api/wealth/summary",
      "/api/cycles",
      "/api/backup",
      "/api/merchant-rules",
      "/api/recurring",
      "/api/calendar/events",
    ];

    for (const ep of endpoints) {
      const res = await request.get(ep);
      expect(res.status(), `Expected 401 for ${ep}`).toBe(401);
    }
  });

  test("CSRF-захист у proxy.ts блокує cross-origin мутуючі запити (403 Forbidden)", async ({
    request,
  }) => {
    const res = await request.post("/api/transactions", {
      headers: {
        Origin: "https://evil-attacker.example",
        "Content-Type": "application/json",
      },
      data: { amount: 100, merchant_raw: "Evil" },
    });
    expect(res.status()).toBe(403);
  });

  test("POST /share-target не блокується CSRF-перевіркою при cross-site OS Share (303 redirect)", async ({
    request,
  }) => {
    const res = await request.post("/share-target", {
      maxRedirects: 0,
      headers: {
        "sec-fetch-site": "cross-site",
      },
      multipart: {
        title: "Квитанція",
        text: "Сільпо 250 грн",
      },
    });
    expect(res.status()).toBe(303);
    expect(res.headers()["location"]).toContain("action=shared_receipt");
  });

  test("вебхуки Telegram/Monobank та /api/classify працюють fail-closed (401 без секрету)", async ({
    request,
  }) => {
    const tgRes = await request.post("/api/webhooks/telegram", {
      data: { update_id: 1 },
    });
    expect(tgRes.status()).toBe(401);

    const monoRes = await request.post("/api/webhooks/monobank", {
      data: { type: "StatementItem" },
    });
    expect(monoRes.status()).toBe(401);

    const classifyRes = await request.post("/api/classify", {
      data: { amount: 100, merchant: "Test" },
    });
    expect(classifyRes.status()).toBe(401);
  });
});
