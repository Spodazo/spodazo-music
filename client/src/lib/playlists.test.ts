import assert from "node:assert/strict";
import test from "node:test";
import type { PublicAlbum } from "@shared/types";
import {
  addPlaylistSong,
  albumsForPlaylistPicker,
  applyCatalogToPlaylists,
  createPlaylist,
  deletePlaylist,
  MAX_PLAYLIST_SONGS,
  playlistSongFromTrack,
  PLAYLISTS_KEY,
  readPlaylists,
  mergePlaylists,
  removePlaylistSong,
  renamePlaylist,
} from "./playlists";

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

Object.defineProperty(globalThis, "localStorage", { value: localStorageMock, configurable: true });
Object.defineProperty(globalThis, "window", {
  value: {
    localStorage: localStorageMock,
    dispatchEvent() {
      return true;
    },
    addEventListener() {},
    removeEventListener() {},
  },
  configurable: true,
});

function song(trackId: string, albumSlug: string, title: string) {
  return playlistSongFromTrack(
    { slug: albumSlug, title: albumSlug },
    {
      id: trackId,
      title,
      scripture: "",
      instrumental: false,
      imageUrl: "/media/images/cover.webp",
      audioUrl: `/media/audio/${trackId}/play?v=1`,
      durationLabel: "3:10",
    },
  );
}

test("a guest can keep songs from more than one album in a playlist", () => {
  memory.clear();
  const created = createPlaylist("  Sunday morning  ");
  assert.equal("playlist" in created, true);
  if (!("playlist" in created)) return;
  assert.equal(created.playlist.name, "Sunday morning");
  const withEchoes = addPlaylistSong(created.playlist.id, song("echoes-1", "echoes", "Job 5"));
  assert.equal("playlist" in withEchoes, true);
  if (!("playlist" in withEchoes)) return;
  const withVision = addPlaylistSong(withEchoes.playlist.id, song("vision-1", "be-thou-my-vision", "Be Thou My Vision"));
  assert.equal("playlist" in withVision, true);
  if (!("playlist" in withVision)) return;
  assert.deepEqual(withVision.playlist.songs.map((item) => item.albumSlug), ["echoes", "be-thou-my-vision"]);
  const again = addPlaylistSong(withVision.playlist.id, song("echoes-1", "echoes", "Job 5"));
  assert.equal("playlist" in again && again.playlist.songs.length, 2);
  const renamed = renamePlaylist(created.playlist.id, "Evening");
  assert.equal("playlist" in renamed && renamed.playlist.name, "Evening");
  const removed = removePlaylistSong(created.playlist.id, "echoes-1");
  assert.equal(removed?.songs.length, 1);
  assert.equal(removed?.songs[0].title, "Be Thou My Vision");
  deletePlaylist(created.playlist.id);
  assert.deepEqual(readPlaylists(), []);
});

test("a broken playlist record does not replace the ones that are still valid", () => {
  memory.set(PLAYLISTS_KEY, JSON.stringify([
    { id: "ok", name: "Kept", updatedAt: 1, songs: [song("a", "echoes", "One")] },
    { id: "", name: "Dropped", songs: [] },
    { name: "No id" },
  ]));
  const playlists = readPlaylists();
  assert.equal(playlists.length, 1);
  assert.equal(playlists[0].name, "Kept");
  assert.equal(playlists[0].songs[0].title, "One");
});

test("songs without a same-site audio address are ignored", () => {
  memory.set(PLAYLISTS_KEY, JSON.stringify([{
    id: "ok",
    name: "Kept",
    updatedAt: 1,
    songs: [{ trackId: "a", albumSlug: "echoes", title: "Remote", albumTitle: "Echoes", audioUrl: "https://evil.example/song.mp3" }],
  }]));
  assert.equal(readPlaylists()[0].songs.length, 0);
});

test("a playlist saved on one device stays when the other device has not saved one", () => {
  const desktop = [{ id: "a", name: "Sunday", updatedAt: 5, songs: [] }];
  assert.equal(mergePlaylists(desktop, [])[0]?.name, "Sunday");
  assert.equal(mergePlaylists([], desktop)[0]?.name, "Sunday");
  const removed = [{ id: "a", name: "Sunday", updatedAt: 9, songs: [], deleted: true }];
  assert.equal(mergePlaylists(desktop, removed).some((playlist) => !playlist.deleted), false);
});

test("hidden albums are offered only to an admin", () => {
  const albums = [
    { title: "Echoes", hidden: false },
    { title: "Temp Music", hidden: true },
  ];
  assert.deepEqual(albumsForPlaylistPicker(albums, false).map((album) => album.title), ["Echoes"]);
  assert.deepEqual(albumsForPlaylistPicker(albums, true).map((album) => album.title), ["Echoes", "Temp Music"]);
});

test("album edits replace the playlist copy and a removed song leaves the playlist", () => {
  const stored = song("echoes-1", "echoes", "Old name");
  stored.scripture = "Job 1";
  const kept = song("vision-1", "vision", "Kept");
  const playlist = { id: "sunday", name: "Sunday", updatedAt: 5, songs: [stored, kept] };
  const album = {
    slug: "echoes",
    title: "Echoes of Storms",
    tracks: [{
      id: "echoes-1",
      title: "New name",
      scripture: "Job 5",
      instrumental: true,
      imageUrl: "/media/images/cover.webp",
      audioUrl: "/media/audio/echoes-1/play?v=2",
      durationLabel: "4:00",
    }],
  } as PublicAlbum;
  const albums = new Map<string, PublicAlbum | "missing">([
    ["echoes", album],
  ]);
  const next = applyCatalogToPlaylists([playlist], albums);
  assert.equal(next[0].songs.length, 2);
  assert.equal(next[0].songs[0].title, "New name");
  assert.equal(next[0].songs[0].scripture, "Job 5");
  assert.equal(next[0].songs[0].albumTitle, "Echoes of Storms");
  assert.equal(next[0].songs[0].instrumental, true);
  assert.equal(next[0].songs[0].audioUrl, "/media/audio/echoes-1/play?v=2");
  assert.equal(next[0].songs[1].title, "Kept");
  assert.ok(next[0].updatedAt > playlist.updatedAt);

  const stillThere = applyCatalogToPlaylists(next, new Map([["echoes", { ...album, tracks: [] } as PublicAlbum]]));
  assert.equal(stillThere[0].songs[0].trackId, "echoes-1");

  const visionAlbum = {
    slug: "vision",
    title: "Vision",
    tracks: [{
      id: "vision-1",
      title: "Kept",
      scripture: "",
      instrumental: false,
      imageUrl: "/media/images/cover.webp",
      audioUrl: "/media/audio/vision-1/play?v=1",
      durationLabel: "3:10",
    }],
  } as PublicAlbum;
  const removed = applyCatalogToPlaylists(
    next,
    new Map([["echoes", { ...album, tracks: [] } as PublicAlbum]]),
    new Map([[visionAlbum.tracks[0].id, { album: visionAlbum, track: visionAlbum.tracks[0] }]]),
  );
  assert.deepEqual(removed[0].songs.map((item) => item.trackId), ["vision-1"]);

  const afterMissingAlbum = applyCatalogToPlaylists(removed, new Map([["vision", "missing"]]));
  assert.equal(afterMissingAlbum[0].songs[0].trackId, "vision-1");

  const movedAlbum = {
    slug: "restored",
    title: "Restored",
    tracks: [{
      id: "vision-1",
      title: "Friend of Sinners",
      scripture: "Luke 7",
      instrumental: true,
      imageUrl: "/media/images/cover.webp",
      audioUrl: "/media/audio/vision-1/play?v=3",
      durationLabel: "3:10",
    }],
  } as PublicAlbum;
  const moved = applyCatalogToPlaylists(
    removed,
    new Map([["vision", "missing"]]),
    new Map([[movedAlbum.tracks[0].id, { album: movedAlbum, track: movedAlbum.tracks[0] }]]),
  );
  assert.equal(moved[0].songs[0].albumSlug, "restored");
  assert.equal(moved[0].songs[0].title, "Friend of Sinners");

  const gone = applyCatalogToPlaylists(removed, new Map([["vision", "missing"]]), new Map());
  assert.equal(gone[0].songs.length, 0);

  const source = [playlist];
  const offline = applyCatalogToPlaylists(source, new Map());
  assert.equal(offline, source);
  assert.equal(offline[0].songs[0].title, "Old name");
});

test("a future playlist clock does not block a song added on this device", () => {
  const older = [{ id: "a", name: "Sunday", updatedAt: Date.now(), songs: [song("echoes-1", "echoes", "New")] }];
  const future = [{ id: "a", name: "Sunday", updatedAt: Date.now() + 60 * 60 * 1000, songs: [] }];
  const merged = mergePlaylists(older, future);
  assert.equal(merged[0].songs.length, 1);
  assert.equal(merged[0].songs[0].title, "New");
});

test("a playlist stops accepting songs once it is full", () => {
  memory.clear();
  const created = createPlaylist("Full");
  assert.equal("playlist" in created, true);
  if (!("playlist" in created)) return;
  memory.set(PLAYLISTS_KEY, JSON.stringify([{
    ...created.playlist,
    songs: Array.from({ length: MAX_PLAYLIST_SONGS }, (_, index) => song(`t${index}`, "echoes", `Song ${index}`)),
  }]));
  const result = addPlaylistSong(created.playlist.id, song("extra", "other", "Extra"));
  assert.deepEqual(result, { error: "This playlist is full." });
});
