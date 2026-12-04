"use client";

import { useEffect } from "react";

const KEY = "sorak-auth";

export function publishAuth(signedIn: boolean) {
  try {
    localStorage.setItem(KEY, `${signedIn ? "in" : "out"}:${Date.now()}`);
  } catch {
    /* A private window can refuse storage. The cookie still holds the session. */
  }
}

export function AuthSync() {
  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key === KEY) window.location.reload();
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  return null;
}
