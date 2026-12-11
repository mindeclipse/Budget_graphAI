"use client";

import { useEffect } from "react";
import { toast } from "sonner";

export function ServiceWorkerRegister() {
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) {
      return;
    }

    let hasNotifiedUpdate = false;
    const notifyUpdateAvailable = () => {
      if (hasNotifiedUpdate) return;
      hasNotifiedUpdate = true;

      toast.info("Доступне оновлення BudgetGraph", {
        id: "sw-update-available",
        description: "Натисніть «Оновити», щоб застосувати нову версію.",
        duration: 12_000,
        action: {
          label: "Оновити",
          onClick: () => window.location.reload(),
        },
      });
    };

    const registerSW = async () => {
      try {
        const registration = await navigator.serviceWorker.register("/sw.js", {
          scope: "/",
          updateViaCache: "none",
        });

        // Якщо оновлений SW вже очікує активації
        if (registration.waiting && navigator.serviceWorker.controller) {
          notifyUpdateAvailable();
        }

        // Перевірка наявності нової версії SW
        registration.update().catch(() => {});

        registration.addEventListener("updatefound", () => {
          const installingWorker = registration.installing;
          if (!installingWorker) return;

          installingWorker.addEventListener("statechange", () => {
            if (
              installingWorker.state === "installed" &&
              navigator.serviceWorker.controller
            ) {
              notifyUpdateAvailable();
            }
          });
        });
      } catch (error) {
        console.warn("[ServiceWorker] Помилка реєстрації:", error);
      }
    };

    if (document.readyState === "complete") {
      void registerSW();
      return;
    }

    const onLoad = () => {
      void registerSW();
    };
    window.addEventListener("load", onLoad, { once: true });
    return () => {
      window.removeEventListener("load", onLoad);
    };
  }, []);

  return null;
}
