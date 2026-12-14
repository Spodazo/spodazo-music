import assert from "node:assert/strict";
import test from "node:test";
import {
  isRestorablePath,
  LAST_PLACE_KEY,
  markRestoreAfterAppUpdate,
  persistedSessionRestoreAllowed,
  readLastPlace,
  resetSessionRestoreGateForTests,
  restoreLastPlace,
  shouldApplyHashRestore,
  shouldKeepAddressHash,
  shouldOpenAddressedSong,
  writeLastPlace,
} from "./lastPlace";

const memory = new Map<string, string>();
const localStorageMock = {
  getItem(key: string) {
    return memory.get(key) ?? null;
  },
  setItem(key: string, value: string) {
    memory.set(key, value);
  },
  removeItem(key: string) {
    memory.delete(key);
  },
  clear() {
    memory.clear();
  },
  key() {
    return null;
  },
  get length() {
    return memory.size;
  },
};

const sessionMemory = new Map<string, string>();
const sessionStorageMock = {
  getItem(key: string) {
    return sessionMemory.get(key) ?? null;
  },
  setItem(key: string, value: string) {
    sessionMemory.set(key, value);
  },
  removeItem(key: string) {
    sessionMemory.delete(key);
  },
};

Object.defineProperty(globalThis, "localStorage", { value: localStorageMock, configurable: true });
Object.defineProperty(globalThis, "sessionStorage", { value: sessionStorageMock, configurable: true });
Object.defineProperty(globalThis, "window", {
  value: { localStorage: localStorageMock, sessionStorage: sessionStorageMock },
  configurable: true,
});

function freshSession() {
  sessionMemory.clear();
  memory.clear();
  resetSessionRestoreGateForTests();
}

test("only an album path is restored after the phone relaunches the app", () => {
  assert.equal(isRestorablePath("/willow-songs"), true);
  assert.equal(isRestorablePath("/"), false);
  assert.equal(isRestorablePath("/admin"), false);
  assert.equal(isRestorablePath("/playlists"), false);
  assert.equal(isRestorablePath("//evil"), false);
});

test("a home-screen launch returns to the album that was playing", () => {
  freshSession();
  memory.clear();
  writeLastPlace({ path: "/willow-songs", playing: true, trackId: "t1", time: 42 });
  assert.equal(readLastPlace()?.trackId, "t1");
  assert.equal(persistedSessionRestoreAllowed(), true);
  assert.equal(restoreLastPlace("/", true), "/willow-songs");
  assert.equal(restoreLastPlace("/", false), "/");
  assert.equal(restoreLastPlace("/admin", true), "/admin");
});

test("a refresh in the same tab session does not jump back to the last album", () => {
  freshSession();
  writeLastPlace({ path: "/willow-songs", playing: true });
  assert.equal(persistedSessionRestoreAllowed(), true);
  assert.equal(restoreLastPlace("/", true), "/willow-songs");
  sessionMemory.set("spodazo-music-session-v1", "1");
  resetSessionRestoreGateForTests();
  assert.equal(persistedSessionRestoreAllowed(), false);
  assert.equal(restoreLastPlace("/", true), "/");
});

test("a cache-bust reload keeps the open song instead of jumping to the album list", () => {
  freshSession();
  writeLastPlace({ path: "/echoes-of-storms", playing: true, trackId: "t1", time: 12 });
  assert.equal(persistedSessionRestoreAllowed(), true);
  sessionMemory.set("spodazo-music-session-v1", "1");
  resetSessionRestoreGateForTests();
  markRestoreAfterAppUpdate();
  assert.equal(persistedSessionRestoreAllowed(), true);
  assert.equal(restoreLastPlace("/", true), "/echoes-of-storms");
});

test("hash restore does not steal a song the user already started", () => {
  assert.equal(shouldApplyHashRestore(null, false), true);
  assert.equal(shouldApplyHashRestore(0, false), true);
  assert.equal(shouldApplyHashRestore(3, true), false);
});

test("a shared song link opens that song after the tab has already been used", () => {
  assert.equal(shouldOpenAddressedSong("our-beautiful-anniversary-song", "", false, true), true);
  assert.equal(shouldOpenAddressedSong("our-beautiful-anniversary-song", "our-beautiful-anniversary-song", false, false), true);
  assert.equal(shouldOpenAddressedSong("", "our-beautiful-anniversary-song", false, false), true);
  assert.equal(shouldOpenAddressedSong("", "our-beautiful-anniversary-song", true, true), true);
  assert.equal(shouldOpenAddressedSong("", "our-beautiful-anniversary-song", false, true), false);
  assert.equal(shouldOpenAddressedSong("", "", false, false), false);
});

test("a refresh drops the song hash, and a link to that song keeps it", () => {
  assert.equal(shouldKeepAddressHash(false, true), false);
  assert.equal(shouldKeepAddressHash(false, false), true);
  assert.equal(shouldKeepAddressHash(true, true), true);
});

test("choosing the album list keeps the next launch on home", () => {
  freshSession();
  memory.clear();
  writeLastPlace({ path: "/willow-songs", playing: true });
  writeLastPlace({ path: "/" });
  assert.equal(restoreLastPlace("/", true), "/");
  assert.equal(memory.get(LAST_PLACE_KEY)?.includes("willow-songs"), false);
});
