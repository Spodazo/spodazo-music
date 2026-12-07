import { adminMe, fetchAlbums } from "./api";
import { refreshAlbum } from "./albumCache";
import {
  applyCatalogToPlaylists,
  mergePlaylists,
  PLAYLIST_CATALOG_EVENT,
  readPlaylistRecords,
  readPlaylists,
  sanitizePlaylists,
  setPlaylistWriteHook,
  writePlaylistRecords,
  type CatalogAlbum,
  type LocatedTrack,
  type UserPlaylist,
} from "./playlists";

let adminState: Promise<boolean> | null = null;
let pushTimer = 0;

function loggedIn(): Promise<boolean> {
  if (!adminState) {
    adminState = adminMe()
      .then((result) => result.admin)
      .catch(() => false);
    void adminState.then((ok) => {
      if (!ok) adminState = null;
    });
  }
  return adminState;
}

function schedulePush() {
  window.clearTimeout(pushTimer);
  pushTimer = window.setTimeout(() => {
    void pushAdminPlaylists();
  }, 300);
}

async function loadAccountPlaylists(): Promise<UserPlaylist[] | null> {
  const response = await fetch("/api/admin/playlists", { cache: "no-store" });
  if (response.status === 401) {
    adminState = null;
    return null;
  }
  if (!response.ok) throw new Error("Could not load playlists");
  const body = (await response.json()) as { playlists?: unknown };
  return sanitizePlaylists(body.playlists);
}

async function saveAccountPlaylists(playlists: UserPlaylist[]): Promise<UserPlaylist[] | null> {
  const response = await fetch("/api/admin/playlists", {
    method: "PUT",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ playlists }),
  });
  if (response.status === 401) {
    adminState = null;
    return null;
  }
  if (!response.ok) throw new Error("Could not save playlists");
  const body = (await response.json()) as { playlists?: unknown };
  return sanitizePlaylists(body.playlists);
}

async function pushAdminPlaylists() {
  if (!(await loggedIn())) return;
  try {
    const saved = await saveAccountPlaylists(readPlaylistRecords());
    if (!saved) return;
    if (JSON.stringify(saved) !== JSON.stringify(readPlaylistRecords())) writePlaylistRecords(saved);
  } catch {
    /* keep the local copy and try again on the next edit */
  }
}

function albumSlugs(records: UserPlaylist[]): string[] {
  return [...new Set(records.flatMap((playlist) => playlist.deleted ? [] : playlist.songs.map((song) => song.albumSlug)))];
}

async function loadCatalogAlbums(slugs: string[]): Promise<{ albums: Map<string, CatalogAlbum>; locatedTracks?: Map<string, LocatedTrack> }> {
  const albums = new Map<string, CatalogAlbum>();
  let complete = true;
  const wanted = new Set(slugs);
  try {
    for (const album of await fetchAlbums()) {
      if (album.slug) wanted.add(album.slug);
    }
  } catch {
    complete = false;
  }
  await Promise.all([...wanted].map(async (slug) => {
    try {
      albums.set(slug, await refreshAlbum(slug));
    } catch (err) {
      if (err instanceof Error && /album not found/i.test(err.message)) albums.set(slug, "missing");
      else complete = false;
    }
  }));
  if (!complete) return { albums };
  const locatedTracks = new Map<string, LocatedTrack>();
  for (const album of albums.values()) {
    if (album === "missing") continue;
    for (const track of album.tracks) locatedTracks.set(track.id, { album, track });
  }
  return { albums, locatedTracks };
}

function noteCatalogReady() {
  try {
    window.dispatchEvent(new Event(PLAYLIST_CATALOG_EVENT));
  } catch {
    /* tests without a window */
  }
}

async function syncNow(): Promise<UserPlaylist[] | null> {
  const admin = await loggedIn();
  if (admin) setPlaylistWriteHook(schedulePush);
  let remote: UserPlaylist[] | null = null;
  if (admin) {
    try {
      remote = await loadAccountPlaylists();
    } catch {
      remote = null;
    }
  }
  const current = readPlaylistRecords();
  const merged = remote ? mergePlaylists(current, remote) : current;
  let albums = new Map<string, CatalogAlbum>();
  let locatedTracks: Map<string, LocatedTrack> | undefined;
  try {
    const loaded = await loadCatalogAlbums(albumSlugs(merged));
    albums = loaded.albums;
    locatedTracks = loaded.locatedTracks;
  } catch {
    albums = new Map();
  }
  const latest = readPlaylistRecords();
  const base = remote ? mergePlaylists(latest, remote) : latest;
  const reconciled = applyCatalogToPlaylists(base, albums, locatedTracks);
  if (JSON.stringify(reconciled) !== JSON.stringify(latest)) writePlaylistRecords(reconciled);
  if (albums.size) noteCatalogReady();
  if (admin && remote && JSON.stringify(readPlaylistRecords()) !== JSON.stringify(remote)) {
    try {
      const saved = await saveAccountPlaylists(readPlaylistRecords());
      if (saved && JSON.stringify(saved) !== JSON.stringify(readPlaylistRecords())) writePlaylistRecords(saved);
    } catch {
      /* keep the local copy and try again on the next edit */
    }
  }
  return admin ? readPlaylists() : null;
}

let playlistSyncTail: Promise<unknown> = Promise.resolve();

/** Pull the logged-in account's playlists and upload anything saved only on this device. */
export function syncAdminPlaylists(): Promise<UserPlaylist[] | null> {
  const run = playlistSyncTail.then(() => syncNow());
  playlistSyncTail = run.then(() => undefined, () => undefined);
  return run;
}
