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

const AUTO_LOCKED_SESSION_KEY = "budget_auto_locked";
const PERSISTENT_LOCK_STORAGE_KEY = "budget_session_locked";

function isClientSessionMarkedLocked(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return (
      sessionStorage.getItem(AUTO_LOCKED_SESSION_KEY) === "true" ||
      localStorage.getItem(PERSISTENT_LOCK_STORAGE_KEY) === "true"
    );
  } catch {
    return false;
  }
}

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
        names.map(async (name) => {
          if (name.startsWith("budget-data-")) {
            await caches.delete(name);
            return;
          }
          if (name.startsWith("budget-static-")) {
            const cache = await caches.open(name);
            await cache.delete("/");
          }
        })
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
      try {
        sessionStorage.removeItem(AUTO_LOCKED_SESSION_KEY);
        localStorage.removeItem(PERSISTENT_LOCK_STORAGE_KEY);
      } catch {
        // ignore storage access errors
      }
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

  // Перевірка активної сесії при першому завантаженні (ніколи не довіряємо SSR initialAuthenticated в офлайні або після lock/logout)
  useEffect(() => {
    let cancelled = false;
    const locked = isClientSessionMarkedLocked();
    const offlineColdStart =
      typeof navigator !== "undefined" && !navigator.onLine;

    if (locked || offlineColdStart) {
      if (locked && !offlineColdStart) {
        fetch("/api/auth", { method: "DELETE" }).catch(() => null);
      }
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
        if (!cancelled) {
          setIsAuthenticated(authed);
          if (!authed) {
            prewarmBiometrics();
          }
        }
      } catch {
        if (!cancelled) {
          setIsAuthenticated(false);
          prewarmBiometrics();
        }
      }
    };
    checkAuth();
    return () => {
      cancelled = true;
    };
  }, [initialAuthenticated, prewarmBiometrics]);

  // Вихід із системи (повне очищення онлайн, офлайн, React Query та SW кешів)
  const handleLogout = useCallback(async () => {
    if (typeof window !== "undefined") {
      try {
        sessionStorage.removeItem(AUTO_LOCKED_SESSION_KEY);
        localStorage.setItem(PERSISTENT_LOCK_STORAGE_KEY, "true");
      } catch {
        // ignore storage access errors
      }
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
      try {
        sessionStorage.setItem(AUTO_LOCKED_SESSION_KEY, "true");
        localStorage.setItem(PERSISTENT_LOCK_STORAGE_KEY, "true");
      } catch {
        // ignore storage access errors
      }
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
