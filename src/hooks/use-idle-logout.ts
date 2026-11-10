import { useEffect, useRef } from "react";

import { IDLE_CHECK_INTERVAL_MS, IDLE_LIMIT_MS, PING_INTERVAL_MS, isIdle, shouldPing } from "@/lib/idle";

const ACTIVITY_EVENTS = ["mousemove", "mousedown", "keydown", "scroll", "touchstart", "wheel"] as const;

/** Κοινό ανάμεσα στα tabs: δραστηριότητα σε οποιοδήποτε tab κρατά ζωντανό το session όλων. */
const LAST_ACTIVITY_KEY = "nqdi-last-activity";
/** Αποφυγή εγγραφής στο localStorage σε κάθε mousemove. */
const ACTIVITY_WRITE_THROTTLE_MS = 5_000;

const readSharedActivity = (fallback: number): number => {
  try {
    const value = Number(localStorage.getItem(LAST_ACTIVITY_KEY));
    return Number.isFinite(value) && value > 0 ? Math.max(value, fallback) : fallback;
  } catch {
    return fallback;
  }
};

const writeSharedActivity = (at: number): void => {
  try {
    localStorage.setItem(LAST_ACTIVITY_KEY, String(at));
  } catch {
    // Αν το storage δεν είναι διαθέσιμο, μένει η τοπική (ανά tab) μέτρηση.
  }
};

interface IdleLogoutOptions {
  enabled: boolean;
  onIdle: () => void;
  onHeartbeat: () => void;
}

/**
 * Αποσυνδέει τον χρήστη μετά από IDLE_LIMIT_MS χωρίς δραστηριότητα (σε ΟΛΑ τα tabs) και στέλνει heartbeat
 * στο backend όσο είναι ενεργός. Συγκρίνει πάντα με Date.now() ώστε ένα sleep/hibernate να μετράει ως idle.
 */
export function useIdleLogout({ enabled, onIdle, onHeartbeat }: IdleLogoutOptions): void {
  const callbacks = useRef({ onIdle, onHeartbeat });
  callbacks.current = { onIdle, onHeartbeat };

  useEffect(() => {
    if (!enabled) return;

    // Ένα νέο tab ξεκινά από την κοινή τελευταία δραστηριότητα, όχι από «τώρα».
    let lastActivityAt = readSharedActivity(Date.now());
    let lastPingAt = Date.now();
    let lastWriteAt = 0;

    const markActivity = () => {
      const now = Date.now();
      lastActivityAt = now;
      if (now - lastWriteAt >= ACTIVITY_WRITE_THROTTLE_MS) {
        lastWriteAt = now;
        writeSharedActivity(now);
      }
    };

    const check = () => {
      const now = Date.now();
      lastActivityAt = readSharedActivity(lastActivityAt);
      if (isIdle(lastActivityAt, now, IDLE_LIMIT_MS)) {
        callbacks.current.onIdle();
        return;
      }
      if (shouldPing(lastActivityAt, lastPingAt, now, PING_INTERVAL_MS)) {
        lastPingAt = now;
        callbacks.current.onHeartbeat();
      }
    };

    ACTIVITY_EVENTS.forEach((name) => window.addEventListener(name, markActivity, { passive: true }));
    // Μετά από sleep ή επιστροφή στο tab, έλεγξε αμέσως αντί να περιμένεις τον επόμενο γύρο.
    document.addEventListener("visibilitychange", check);
    const timer = setInterval(check, IDLE_CHECK_INTERVAL_MS);

    return () => {
      ACTIVITY_EVENTS.forEach((name) => window.removeEventListener(name, markActivity));
      document.removeEventListener("visibilitychange", check);
      clearInterval(timer);
    };
  }, [enabled]);
}
