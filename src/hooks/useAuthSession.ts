import { useState, useEffect, useCallback, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAutoLock } from "@/hooks/useAutoLock";
import { clearOfflinePinVerifier } from "@/lib/offline-pin";
import { useWebAuthn, usePinAuth } from "./auth";

const subscribeOnline = (callback: () => void) => {
  window.addEventListener("online", callback);
  window.addEventListener("offline", callback);
  return () => {
    window.removeEventListener("online", callback);
    window.removeEventListener("offline", callback);
  };
};

async function purgeSensitiveClientCaches(): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    if ("serviceWorker" in navigator && navigator.serviceWorker.controller) {
      navigator.serviceWorker.controller.postMessage({
        type: "CLEAR_DATA_CACHE",
      });
    }
    if ("caches" in window) {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith("budget-data-"))
          .map((name) => caches.delete(name))
      );
    }
  } catch {
    // ignore cache purge errors in restricted contexts
  }
}

export function useAuthSession(initialAuthenticated?: boolean | null) {
  const queryClient = useQueryClient();
  const [isAuthenticated, setIsAuthenticated] = useState<boolean | null>(
    initialAuthenticated ?? null
  );
  const isOnline = useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true
  );

  const handleAuthSuccess = useCallback(() => {
    if (typeof window !== "undefined") {
      sessionStorage.removeItem("budget_auto_locked");
    }
    setIsAuthenticated(true);
  }, []);

  const {
    pinInput,
    setPinInput,
    pinError,
    setPinError,
    isVerifyingPin,
    setIsVerifyingPin,
    handleLogin,
  } = usePinAuth({ onSuccess: handleAuthSuccess });

  const {
    isBiometricSupported,
    prewarmBiometrics,
    handleBiometricLogin,
    handleRegisterDevice,
  } = useWebAuthn({
    onSuccess: handleAuthSuccess,
    onError: setPinError,
    onVerificationChange: setIsVerifyingPin,
  });

  // Перевірка активної сесії при першому завантаженні (пропускаємо fetch, якщо сервер уже підтвердив сесію)
  useEffect(() => {
    let cancelled = false;
    if (
      typeof window !== "undefined" &&
      sessionStorage.getItem("budget_auto_locked") === "true"
    ) {
      queueMicrotask(() => {
        if (!cancelled) {
          setIsAuthenticated(false);
          prewarmBiometrics();
        }
      });
      return () => {
        cancelled = true;
      };
    }

    if (initialAuthenticated !== undefined && initialAuthenticated !== null) {
      if (!initialAuthenticated) {
        prewarmBiometrics();
      }
      return;
    }

    const checkAuth = async () => {
      try {
        const res = await fetch("/api/auth");
        const data = await res.json();
        const authed = Boolean(data.authenticated);
        setIsAuthenticated(authed);
        if (!authed) {
          prewarmBiometrics();
        }
      } catch {
        setIsAuthenticated(false);
        prewarmBiometrics();
      }
    };
    checkAuth();
  }, [initialAuthenticated, prewarmBiometrics]);

  // Вихід із системи (повне очищення онлайн, офлайн, React Query та SW DATA_CACHE)
  const handleLogout = useCallback(async () => {
    if (typeof window !== "undefined") {
      sessionStorage.removeItem("budget_auto_locked");
    }
    clearOfflinePinVerifier();
    queryClient.clear();
    await purgeSensitiveClientCaches();
    setIsAuthenticated(false);
    setPinInput("");
    setPinError("");
    prewarmBiometrics();
    await fetch("/api/auth", { method: "DELETE" }).catch(() => null);
  }, [queryClient, prewarmBiometrics, setPinInput, setPinError]);

  // Автоматичне блокування при неактивності або переході у фон
  const handleAutoLock = useCallback(async () => {
    if (typeof window !== "undefined") {
      sessionStorage.setItem("budget_auto_locked", "true");
    }
    queryClient.clear();
    await purgeSensitiveClientCaches();
    setIsAuthenticated(false);
    setPinInput("");
    setPinError("");
    prewarmBiometrics();
    await fetch("/api/auth", { method: "DELETE" }).catch(() => null);
  }, [queryClient, prewarmBiometrics, setPinInput, setPinError]);

  useAutoLock({
    isAuthenticated,
    onLock: handleAutoLock,
    inactivityTimeoutMs: 7 * 60 * 1000,
    maxBackgroundTimeMs: 5 * 60 * 1000,
  });

  return {
    isAuthenticated,
    isVerifyingPin,
    isBiometricSupported,
    isOnline,
    pinInput,
    setPinInput,
    pinError,
    handleLogin,
    handleBiometricLogin,
    handleRegisterDevice,
    handleLogout,
  };
}
