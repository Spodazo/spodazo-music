export const LAST_PLACE_KEY = "spodazo-last-place-v1";
const SESSION_BOOT_KEY = "spodazo-music-session-v1";
const RESTORE_AFTER_UPDATE_KEY = "spodazo-restore-after-update";

let sessionRestoreAllowed: boolean | undefined;

export type LastPlace = {
  path: string;
  playing?: boolean;
  trackId?: string;
  time?: number;
};

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function standaloneApp(): boolean {
  if (typeof window === "undefined") return false;
  const media = typeof window.matchMedia === "function" && window.matchMedia("(display-mode: standalone)").matches;
  return Boolean(media || (navigator as Navigator & { standalone?: boolean }).standalone);
}

export function isRestorablePath(path: string): boolean {
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("://")) return false;
  const [pathname] = path.split(/[?#]/);
  if (!pathname || pathname === "/" || pathname.startsWith("/admin") || pathname === "/playlists") return false;
  return pathname.slice(1).length > 0 && !pathname.slice(1).includes("/");
}

export function writeLastPlace(place: LastPlace) {
  try {
    const path = String(place.path || "/");
    storage()?.setItem(LAST_PLACE_KEY, JSON.stringify({
      path,
      playing: Boolean(place.playing),
      trackId: place.trackId || "",
      time: Number.isFinite(place.time) ? Number(place.time) : 0,
    }));
  } catch {
    /* private mode */
  }
}

export function readLastPlace(): LastPlace | null {
  try {
    const raw = storage()?.getItem(LAST_PLACE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LastPlace;
    if (!parsed || typeof parsed !== "object" || typeof parsed.path !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}

/** A cache-bust reload must keep the open song — it is not a user refresh. */
export function markRestoreAfterAppUpdate() {
  try {
    sessionStorage.setItem(RESTORE_AFTER_UPDATE_KEY, "1");
  } catch {
    /* private mode */
  }
}

/** True only on the first document load in this tab session (home-screen launch). False after refresh. */
export function persistedSessionRestoreAllowed(): boolean {
  if (sessionRestoreAllowed !== undefined) return sessionRestoreAllowed;
  try {
    if (sessionStorage.getItem(RESTORE_AFTER_UPDATE_KEY) === "1") {
      sessionStorage.removeItem(RESTORE_AFTER_UPDATE_KEY);
      sessionRestoreAllowed = true;
      return true;
    }
    sessionRestoreAllowed = sessionStorage.getItem(SESSION_BOOT_KEY) !== "1";
    sessionStorage.setItem(SESSION_BOOT_KEY, "1");
  } catch {
    sessionRestoreAllowed = true;
  }
  return sessionRestoreAllowed;
}

export function isNavigationReload(): boolean {
  if (typeof performance === "undefined") return false;
  const entry = performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined;
  if (entry?.type === "reload") return true;
  const legacy = (performance as Performance & { navigation?: { type?: number } }).navigation;
  return legacy?.type === 1;
}

function restoreLastPlaceFromStorage(currentPath: string, standalone: boolean): string {
  if (currentPath !== "/" || !standalone) return currentPath;
  const last = readLastPlace();
  if (!last || !isRestorablePath(last.path)) return currentPath;
  return last.path;
}

export function restoreLastPlace(currentPath: string, standalone = standaloneApp()): string {
  if (!persistedSessionRestoreAllowed()) return currentPath;
  return restoreLastPlaceFromStorage(currentPath, standalone);
}

/** Hash restore must not steal the player after the user already opened a song. */
export function shouldApplyHashRestore(activeIndex: number | null, hasCurrentUrl: boolean): boolean {
  return activeIndex === null || !hasCurrentUrl;
}

/**
 * A refresh drops the hash the player writes while a song is open.
 * Opening a link that already names that song keeps the hash.
 */
export function shouldKeepAddressHash(sessionRestoreAllowed: boolean, reload: boolean): boolean {
  return sessionRestoreAllowed || !reload;
}

/**
 * `?song=` is a link someone sent. It opens that song even when this tab
 * has already been used. A hash does the same, except on a refresh, which
 * returns to the album list.
 */
export function shouldOpenAddressedSong(
  songQuery: string,
  hash: string,
  sessionRestoreAllowed: boolean,
  reload: boolean,
): boolean {
  if (songQuery) return true;
  if (!hash) return false;
  return shouldKeepAddressHash(sessionRestoreAllowed, reload);
}

/** Test helper — reset the in-memory gate (simulates a new document load in the same tab). */
export function resetSessionRestoreGateForTests() {
  sessionRestoreAllowed = undefined;
}
