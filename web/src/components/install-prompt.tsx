"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";

const KEY = "sorak-pwa-ask";
const AGAIN = 3 * 24 * 60 * 60 * 1000;

type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

function installed() {
  const nav = navigator as Navigator & { standalone?: boolean };
  return window.matchMedia("(display-mode: standalone)").matches || nav.standalone === true || localStorage.getItem(KEY) === "installed";
}

function due() {
  if (installed()) return false;
  const saved = localStorage.getItem(KEY);
  if (!saved) return true;
  const at = Number(saved);
  return !Number.isFinite(at) || Date.now() - at >= AGAIN;
}

function rememberLater() {
  localStorage.setItem(KEY, String(Date.now()));
}

const InstallRequest = createContext<(() => void) | null>(null);

export function useInstallRequest() {
  return useContext(InstallRequest) ?? (() => undefined);
}

export function InstallPrompt({ children }: { children: ReactNode }) {
  const deferred = useRef<InstallPrompt | null>(null);
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("sorak");
  const [ios, setIos] = useState(false);
  const installRef = useRef<HTMLButtonElement>(null);
  const laterRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onPrompt = (event: Event) => {
      event.preventDefault();
      deferred.current = event as InstallPrompt;
      if (due()) setOpen(true);
    };
    const onInstalled = () => {
      localStorage.setItem(KEY, "installed");
      setOpen(false);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    const apple = /iPad|iPhone|iPod/.test(navigator.userAgent) && !(window as Window & { MSStream?: unknown }).MSStream;
    if (apple && due()) {
      setIos(true);
      setOpen(true);
    }
    fetch("/api/settings/public")
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { title?: string } | null) => {
        if (body?.title) setTitle(body.title);
      })
      .catch(() => undefined);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    (installRef.current ?? laterRef.current)?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") later();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  function later() {
    rememberLater();
    setOpen(false);
  }

  const ask = useCallback(() => setOpen(true), []);

  async function install() {
    const prompt = deferred.current;
    if (!prompt) {
      later();
      return;
    }
    await prompt.prompt();
    const choice = await prompt.userChoice;
    deferred.current = null;
    if (choice.outcome === "accepted") localStorage.setItem(KEY, "installed");
    else rememberLater();
    setOpen(false);
  }

  return (
    <InstallRequest.Provider value={ask}>
      {children}
      {open ? <InstallDialog title={title} ios={ios} installRef={installRef} laterRef={laterRef} onLater={later} onInstall={() => void install()} /> : null}
    </InstallRequest.Provider>
  );
}

function InstallDialog({
  title,
  ios,
  installRef,
  laterRef,
  onLater,
  onInstall,
}: {
  title: string;
  ios: boolean;
  installRef: RefObject<HTMLButtonElement | null>;
  laterRef: RefObject<HTMLButtonElement | null>;
  onLater: () => void;
  onInstall: () => void;
}) {
  return (
    <div
      className="install-back"
      onClick={onLater}
      onKeyDown={(event) => {
        if (event.key === "Escape") onLater();
      }}
    >
      <div className="install" role="dialog" aria-modal="true" aria-labelledby="install-title" onClick={(event) => event.stopPropagation()}>
        <h2 id="install-title">Install {title}</h2>
        {ios ? (
          <p>Add {title} to your home screen from the Share menu, then choose Add to Home Screen.</p>
        ) : (
          <p>Add {title} to your home screen. Tickets stay one tap away.</p>
        )}
        <div className="row">
          <button ref={laterRef} type="button" onClick={onLater}>Not now</button>
          {ios ? null : (
            <button ref={installRef} className="install-go" type="button" onClick={onInstall}>
              Install
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
