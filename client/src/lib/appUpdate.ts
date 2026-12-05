import { clearAlbumClientCache, resetAlbumInflight } from "./albumCache";
import { clearHomeClientCache, resetHomeInflight } from "./homeCache";
import { markRestoreAfterAppUpdate } from "./lastPlace";

const BUILD_PARAM = "_spodazo";
const REVISION_KEY = "spodazo-music-app-rev";
const CHECK_MS = 5000;
const NO_STORE: RequestInit = {
  cache: "no-store",
  headers: { "Cache-Control": "no-cache", Pragma: "no-cache" },
};

export const CATALOG_REFRESH_EVENT = "spodazo-catalog-refresh";

function appOrigin(): string {
  if (typeof window !== "undefined" && window.location?.origin) return window.location.origin;
  return "https://spodazomusic.com";
}

export type AppVersionInfo = {
  build?: string;
  catalog?: string;
};

export type UpdateApplyMode = "none" | "reload" | "catalog";

/** Combine deploy build + catalog stamp so song/lyric edits refresh PWAs without a redeploy. */
export function versionRevision(info: AppVersionInfo | string): string {
  if (typeof info === "string") return info;
  const build = String(info.build || "").trim();
  const catalog = String(info.catalog || "0").trim() || "0";
  if (!build) return "";
  return `${build}:${catalog}`;
}

export function shouldApplyUpdate(current: string, next: string): boolean {
  return Boolean(current && next && current !== next);
}

export function shouldReloadForRevision(stored: string, page: string, next: string): boolean {
  if (!next) return false;
  if (page && page !== next) return true;
  return Boolean(stored && stored !== next);
}

export function readPageRevision(): string {
  if (typeof document === "undefined") return "";
  const content = document.querySelector('meta[name="spodazo-rev"]')?.getAttribute("content") || "";
  return content.trim();
}

/** Deploy/code stamp changed — phones must pick up the new JS even mid-listen. */
export function isCodeUpdate(current: string, next: string): boolean {
  const from = current.split(":")[0] || "";
  const to = next.split(":")[0] || "";
  return Boolean(from && to && from !== to);
}

export function updateApplyMode(current: string, next: string): UpdateApplyMode {
  if (!shouldApplyUpdate(current, next)) return "none";
  // A deploy, a new song, a replaced MP3, and edited lyrics all use the same
  // cache-busting reload. Recording the new stamp without reloading is what
  // left phones on the old app, the old file, and the old words.
  return "reload";
}

/** Protect Safari's startup pause and give a newly started song time to settle. */
export const UPDATE_PLAY_HOLD_MS = 5000;

/** The curator is editing. A catalog save must not reload this tab until they leave. */
export function isAdminArea(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/");
}

/**
 * Hold a full-page code reload while a song is playing or just started,
 * and while the admin area is open.
 * Catalog refreshes never reload the page.
 */
export function shouldHoldAppUpdate(
  listening: boolean,
  msSincePlay = Number.POSITIVE_INFINITY,
  pathname = "",
): boolean {
  if (isAdminArea(pathname)) return true;
  return listening || msSincePlay < UPDATE_PLAY_HOLD_MS;
}

export function buildReloadUrl(href: string, build: string, nonce = ""): string {
  const url = new URL(href, appOrigin());
  const stamp = build.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 80) || String(Date.now());
  url.searchParams.set(BUILD_PARAM, stamp);
  if (nonce) url.searchParams.set("_r", nonce.replace(/[^a-zA-Z0-9]/g, "").slice(0, 16));
  return `${url.pathname}${url.search}${url.hash}`;
}

function versionUrl(): string {
  return `/api/version?t=${Date.now()}`;
}

export function stripBuildParam(href: string): string {
  const url = new URL(href, appOrigin());
  if (!url.searchParams.has(BUILD_PARAM)) return `${url.pathname}${url.search}${url.hash}`;
  url.searchParams.delete(BUILD_PARAM);
  const search = url.searchParams.toString();
  return `${url.pathname}${search ? `?${search}` : ""}${url.hash}`;
}

export function readStoredRevision(): string {
  try {
    return sessionStorage.getItem(REVISION_KEY) || localStorage.getItem(REVISION_KEY) || "";
  } catch {
    return "";
  }
}

export function writeStoredRevision(build: string) {
  try {
    if (!build) return;
    sessionStorage.setItem(REVISION_KEY, build);
    localStorage.setItem(REVISION_KEY, build);
  } catch {
    /* private mode */
  }
}

export async function clearStaleAppCaches(): Promise<void> {
  try {
    if ("serviceWorker" in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((reg) => reg.unregister()));
    }
  } catch {
    /* older WebKit */
  }
  try {
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    }
  } catch {
    /* private mode */
  }
}

function dropBuildFromAddress() {
  if (typeof window === "undefined") return;
  const next = stripBuildParam(window.location.href);
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (next !== current) window.history.replaceState(window.history.state, "", next);
}

function isListening(): boolean {
  return Array.from(document.querySelectorAll("audio")).some((audio) => {
    return !audio.paused && !audio.ended && audio.currentTime > 0.2;
  });
}

/** Drop stale listing caches and tell open pages to refetch. Does not remount audio. */
export function applyCatalogRefresh() {
  clearHomeClientCache();
  clearAlbumClientCache();
  resetAlbumInflight();
  resetHomeInflight();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(CATALOG_REFRESH_EVENT));
  }
}

export async function applyAppUpdate(revision: string): Promise<void> {
  markRestoreAfterAppUpdate();
  clearHomeClientCache();
  clearAlbumClientCache();
  await Promise.race([
    clearStaleAppCaches().catch(() => undefined),
    new Promise((resolve) => window.setTimeout(resolve, 800)),
  ]);
  writeStoredRevision(revision);
  window.location.replace(buildReloadUrl(window.location.href, revision, String(Date.now())));
}

export function watchAppUpdates() {
  let current = "";
  let pendingRevision = "";
  let applying = false;
  let lastPlayAt = 0;
  let pauseFlushTimer = 0;

  dropBuildFromAddress();

  function msSincePlay() {
    return lastPlayAt ? performance.now() - lastPlayAt : Number.POSITIVE_INFINITY;
  }

  function isBusy() {
    return shouldHoldAppUpdate(isListening(), msSincePlay(), window.location.pathname);
  }

  async function reloadNow(revision: string) {
    if (applying) return;
    applying = true;
    pendingRevision = "";
    current = revision;
    await applyAppUpdate(revision);
  }

  /** Deploy, new songs, replaced MP3s, and lyric edits all reload once playback is idle. */
  async function applyWhenIdle(from: string, revision: string) {
    if (applying) return;
    if (updateApplyMode(from, revision) !== "reload") return;
    applyCatalogRefresh();
    if (isBusy()) {
      pendingRevision = revision;
      return;
    }
    await reloadNow(revision);
  }

  async function check() {
    if (applying) return;
    try {
      const res = await fetch(versionUrl(), NO_STORE);
      if (!res.ok) return;
      const body = (await res.json()) as AppVersionInfo;
      const revision = versionRevision(body);
      if (!revision) return;
      const page = readPageRevision();
      if (!current) {
        const stored = readStoredRevision();
        if (shouldReloadForRevision(stored, page, revision)) {
          const from = stored && stored !== revision ? stored : page;
          await applyWhenIdle(from, revision);
          return;
        }
        current = revision;
        writeStoredRevision(revision);
        return;
      }
      if (!shouldReloadForRevision(current, page, revision)) return;
      await applyWhenIdle(current === revision ? page : current, revision);
    } catch {
      /* offline */
    }
  }

  function flushPending() {
    if (!pendingRevision || isBusy()) return;
    void reloadNow(pendingRevision);
  }

  function schedulePendingFlush() {
    window.clearTimeout(pauseFlushTimer);
    const remaining = Math.max(0, UPDATE_PLAY_HOLD_MS - msSincePlay());
    pauseFlushTimer = window.setTimeout(flushPending, remaining);
  }

  let wasAdmin = isAdminArea(window.location.pathname);
  function onRoute() {
    const admin = isAdminArea(window.location.pathname);
    const leftAdmin = wasAdmin && !admin;
    wasAdmin = admin;
    if (!leftAdmin) return;
    if (pendingRevision) flushPending();
    void check();
  }

  void check();
  window.addEventListener("spodazo-route", onRoute);
  window.addEventListener("popstate", onRoute);
  window.setInterval(() => {
    if (pendingRevision) flushPending();
    void check();
  }, CHECK_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) flushPending();
    else {
      if (pendingRevision) flushPending();
      void check();
    }
  });
  document.addEventListener(
    "play",
    (event) => {
      if (event.target instanceof HTMLMediaElement) lastPlayAt = performance.now();
    },
    true,
  );
  document.addEventListener(
    "pause",
    (event) => {
      if (event.target instanceof HTMLMediaElement) schedulePendingFlush();
    },
    true,
  );
  document.addEventListener(
    "ended",
    (event) => {
      if (event.target instanceof HTMLMediaElement) flushPending();
    },
    true,
  );
  document.addEventListener("focusout", () => {
    window.setTimeout(flushPending, 0);
  }, true);
  window.addEventListener("pageshow", () => {
    if (pendingRevision) flushPending();
    void check();
  });
  window.addEventListener("focus", () => {
    if (pendingRevision) flushPending();
    void check();
  });
}
