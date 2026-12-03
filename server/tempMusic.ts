import crypto from "crypto";
import fs from "fs";
import path from "path";
import type { Express, Request, Response } from "express";
import multer from "multer";
import { isLinkOnlyAlbum } from "../shared/privateAlbums";
import { titleFromAudioFile, uniqueSlug } from "../shared/seed-data";
import {
  isSyncAlbumSlug,
  planTempMusicSync,
  syncAlbumSlug,
  syncPathFolder,
  TEMP_MUSIC_MAX_BYTES,
  TEMP_MUSIC_SLUG,
  TEMP_MUSIC_TITLE,
  validateSyncFiles,
  validateSyncFolders,
  type TempMusicFile,
} from "../shared/tempMusic";
import type { Album } from "../shared/types";
import { bumpContentRevision, contentRevision, removeSongFile, shouldStripAudioUpload, stripUploadedSong } from "./media";
import { dataDir, ensureDataDirs, songsDir, uniqueFileName } from "./paths";
import { getStore, type MusicStore } from "./storage";

const TOKEN_FILE = "temp-music-sync.token";
const STATE_FILE = "temp-music-sync.json";

type SyncEntry = {
  trackId: string;
  sha256: string;
  size: number;
  appliedTitle?: string;
  appliedScripture?: string;
};

type PendingMove = { trackId: string; from: string; to: string };

type SyncState = {
  files: Record<string, SyncEntry>;
  albums: Record<string, string>;
  pendingMoves: PendingMove[];
};

let chain: Promise<void> = Promise.resolve();

export function withTempMusicLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export function tempMusicSyncToken(): string {
  const fromEnv = process.env.TEMP_MUSIC_SYNC_TOKEN?.trim() || "";
  if (/^[a-f0-9]{64}$/.test(fromEnv)) return fromEnv;
  ensureDataDirs();
  const full = path.join(dataDir(), TOKEN_FILE);
  try {
    const existing = fs.readFileSync(full, "utf8").trim();
    if (/^[a-f0-9]{64}$/.test(existing)) return existing;
  } catch {
    /* create one below */
  }
  const token = crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(full, `${token}\n`, { mode: 0o600 });
  try {
    fs.chmodSync(full, 0o600);
  } catch {
    /* the file is still outside the web root */
  }
  return token;
}

export function tempMusicTokenMatches(header: string | undefined): boolean {
  const provided = header?.startsWith("Bearer ") ? header.slice("Bearer ".length).trim() : "";
  const expected = tempMusicSyncToken();
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) {
    crypto.timingSafeEqual(b, b);
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

function statePath(): string {
  return path.join(dataDir(), STATE_FILE);
}

function readState(): SyncState {
  try {
    const raw = JSON.parse(fs.readFileSync(statePath(), "utf8")) as {
      files?: Record<string, SyncEntry>;
      albums?: Record<string, string>;
      pendingMoves?: PendingMove[];
    };
    const files: Record<string, SyncEntry> = {};
    for (const [name, entry] of Object.entries(raw.files || {})) {
      if (!entry || typeof entry.trackId !== "string" || typeof entry.sha256 !== "string") continue;
      files[name] = {
        trackId: entry.trackId,
        sha256: entry.sha256,
        size: Number(entry.size) || 0,
        appliedTitle: entry.appliedTitle,
        appliedScripture: entry.appliedScripture,
      };
    }
    const albums: Record<string, string> = {};
    for (const [folder, albumId] of Object.entries(raw.albums || {})) {
      if (typeof albumId === "string" && albumId) albums[folder] = albumId;
    }
    const pendingMoves = (raw.pendingMoves || []).filter(
      (move) => move && typeof move.trackId === "string" && typeof move.from === "string" && typeof move.to === "string",
    );
    return { files, albums, pendingMoves };
  } catch {
    return { files: {}, albums: {}, pendingMoves: [] };
  }
}

/** Drop folder tracking for songs an admin moved off a Temp Music album. */
export function forgetSyncTracks(trackIds: string[]): void {
  const drop = new Set(trackIds);
  if (!drop.size) return;
  const state = readState();
  let changed = false;
  for (const [name, entry] of Object.entries(state.files)) {
    if (!drop.has(entry.trackId)) continue;
    delete state.files[name];
    changed = true;
  }
  const kept = state.pendingMoves.filter((move) => !drop.has(move.trackId));
  if (kept.length !== state.pendingMoves.length) changed = true;
  state.pendingMoves = kept;
  if (changed) writeState(state);
}

/** Ask the Desktop watcher to move Temp Music files into another folder album. */
export function queueSyncMoves(trackIds: string[], destinationAlbumId: string): { ok: true } | { ok: false; error: string } {
  const state = readState();
  let folder: string | null = null;
  for (const [name, id] of Object.entries(state.albums)) {
    if (id === destinationAlbumId) folder = name;
  }
  if (folder === null) return { ok: false, error: "That Temp album is not connected to a Desktop folder yet" };
  const planned: PendingMove[] = [];
  const taken = new Set(Object.keys(state.files));
  for (const trackId of trackIds) {
    const fromEntry = Object.entries(state.files).find(([, entry]) => entry.trackId === trackId);
    if (!fromEntry) return { ok: false, error: "That song is not in a Temp Music folder, so it cannot move into a folder album" };
    const [from] = fromEntry;
    const base = from.split("/").pop() || from;
    const to = folder ? `${folder}/${base}` : base;
    if (to !== from && (taken.has(to) || planned.some((move) => move.to === to))) {
      return { ok: false, error: "That folder already has a song with this file name" };
    }
    taken.delete(from);
    taken.add(to);
    planned.push({ trackId, from, to });
  }
  const movingIds = new Set(trackIds);
  state.pendingMoves = state.pendingMoves.filter((move) => !movingIds.has(move.trackId));
  for (const move of planned) {
    if (move.from !== move.to) state.pendingMoves.push(move);
  }
  writeState(state);
  return { ok: true };
}

export function commitSyncMove(from: string, to: string): boolean {
  const state = readState();
  const pending = state.pendingMoves.find((move) => move.from === from && move.to === to);
  if (!pending) return false;
  const entry = state.files[from];
  if (entry) {
    delete state.files[from];
    state.files[to] = entry;
  }
  state.pendingMoves = state.pendingMoves.filter((move) => move !== pending);
  writeState(state);
  return true;
}

function writeState(state: SyncState): void {
  ensureDataDirs();
  const full = statePath();
  const tmp = `${full}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state));
  fs.renameSync(tmp, full);
}

async function ensureSyncAlbum(folderName: string): Promise<Album> {
  const store = await getStore();
  const slug = syncAlbumSlug(folderName);
  const title = folderName || TEMP_MUSIC_TITLE;
  const existing = await store.getAlbumBySlug(slug);
  if (existing) {
    const patch: { hidden?: boolean; title?: string } = {};
    if (!existing.hidden) patch.hidden = true;
    if (existing.title !== title) patch.title = title;
    if (Object.keys(patch).length) {
      const updated = await store.updateAlbum(existing.id, patch);
      return updated ? { ...updated, hidden: true } : { ...existing, hidden: true, title };
    }
    return existing;
  }
  const list = await store.listAlbums();
  const sortOrder = list.reduce((max, album) => Math.max(max, album.sortOrder), 0) + 1;
  return store.createAlbum({
    slug,
    title,
    tagline: folderName
      ? "Private folder from Temp Music. Only visible while signed in as admin."
      : "Private drafts. Only visible while signed in as admin.",
    artists: "",
    hidden: true,
    sortOrder,
  });
}

async function ensureTempMusicAlbumUnlocked(): Promise<Album> {
  return ensureSyncAlbum("");
}

export function ensureTempMusicAlbum(): Promise<Album> {
  return withTempMusicLock(() => ensureTempMusicAlbumUnlocked());
}

let privateFileCache: { revision: string; names: Set<string> } | null = null;

async function privateSongFiles(): Promise<Set<string>> {
  const revision = `${dataDir()}\0${contentRevision()}`;
  if (privateFileCache?.revision === revision) return privateFileCache.names;
  const names = new Set<string>();
  const store = await getStore();
  const list = await store.listAlbums();
  for (const item of list) {
    if (isLinkOnlyAlbum(item)) continue;
    if (!item.hidden && !isSyncAlbumSlug(item.slug)) continue;
    const album = await store.getAlbumById(item.id);
    if (!album) continue;
    for (const track of [...album.tracks, ...album.archivedTracks]) {
      if (track.file) names.add(track.file);
    }
  }
  privateFileCache = { revision, names };
  return names;
}

export function resetPrivateSongFileCache(): void {
  privateFileCache = null;
}

/**
 * Hidden and Temp Music files stay off the public player.
 * The set is remembered until the catalog changes, so a Range request is not
 * held while every album is loaded. A late first byte is what Safari plays as
 * a jump and a scratch at the start of the song.
 */
export async function songFileIsPrivate(filename: string): Promise<boolean> {
  if (!filename) return false;
  return (await privateSongFiles()).has(filename);
}

function requireSync(req: Request, res: Response): boolean {
  if (tempMusicTokenMatches(req.header("authorization"))) return true;
  res.status(401).json({ error: "Temp Music sync key required" });
  return false;
}

function desiredFromBody(body: unknown): { files: TempMusicFile[]; folders: string[] } | { error: string } {
  const record = body && typeof body === "object" ? (body as { files?: unknown; folders?: unknown }) : {};
  const files = validateSyncFiles(record.files);
  if ("error" in files) return files;
  const folders = validateSyncFolders(record.folders);
  if ("error" in folders) return folders;
  const names = new Set(folders);
  for (const file of files) {
    const folder = syncPathFolder(file.name);
    if (folder) names.add(folder);
  }
  return { files, folders: [...names] };
}

const disk = multer.diskStorage({
  destination: (_req, _file, cb) => {
    const dir = songsDir();
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (_req, file, cb) => {
    cb(null, uniqueFileName(songsDir(), file.originalname));
  },
});

type SyncRequest = Request & { tempMusicHash?: { sha256: string; size: number } };

const syncUpload = multer({
  storage: {
    _handleFile(req, file, cb) {
      disk._handleFile(req, file, (err, info) => {
        if (err || !info?.filename) {
          cb(err || new Error("Upload failed"));
          return;
        }
        const full = path.join(songsDir(), info.filename);
        const data = fs.readFileSync(full);
        (req as SyncRequest).tempMusicHash = {
          sha256: crypto.createHash("sha256").update(data).digest("hex"),
          size: data.length,
        };
        if (shouldStripAudioUpload(file)) {
          stripUploadedSong(info.filename).then(() => cb(null, info), cb);
          return;
        }
        cb(null, info);
      });
    },
    _removeFile(req, file, cb) {
      disk._removeFile(req, file, cb);
    },
  },
  limits: { fileSize: TEMP_MUSIC_MAX_BYTES },
});

function trackStatus(
  track: {
    id: string;
    n: number;
    title: string;
    scripture: string;
    lyrics: string;
    img: string;
    file: string;
  },
  sync?: { name: string; sha256: string; size: number },
) {
  return {
    id: track.id,
    n: track.n,
    title: track.title,
    scripture: track.scripture,
    lyrics: track.lyrics,
    img: track.img,
    file: track.file,
    name: sync?.name || "",
    sha256: sync?.sha256 || "",
    size: sync?.size || 0,
  };
}

async function statusPayload() {
  const store = await getStore();
  const state = readState();
  const byId = new Map(Object.entries(state.files).map(([name, entry]) => [entry.trackId, { name, ...entry }]));
  const list = (await store.listAlbums()).filter((album) => isSyncAlbumSlug(album.slug));
  const albums = [];
  for (const item of list) {
    const album = await store.getAlbumById(item.id);
    if (!album) continue;
    albums.push({
      slug: album.slug,
      title: album.title,
      hidden: album.hidden,
      tracks: album.tracks.map((track) => trackStatus(track, byId.get(track.id))),
    });
  }
  const root = albums.find((album) => album.slug === TEMP_MUSIC_SLUG);
  return {
    slug: TEMP_MUSIC_SLUG,
    hidden: root?.hidden ?? true,
    tracks: root?.tracks || [],
    albums,
    pendingMoves: state.pendingMoves.map((move) => ({ from: move.from, to: move.to })),
  };
}

async function applyFilenameTitle(
  store: MusicStore,
  state: SyncState,
  name: string,
  trackId: string,
  albumId: string,
): Promise<boolean> {
  const fromFile = titleFromAudioFile(name);
  const entry = state.files[name];
  if (
    entry &&
    entry.appliedTitle === fromFile.title &&
    (entry.appliedScripture || "") === (fromFile.scripture || "")
  ) {
    return false;
  }
  const track = await store.getTrackById(trackId);
  if (!track) return false;
  const changed = track.title !== fromFile.title || track.scripture !== fromFile.scripture;
  if (changed) {
    const album = await store.getAlbumById(albumId);
    const used = new Set(
      [...(album?.tracks || []), ...(album?.archivedTracks || [])]
        .filter((item) => item.id !== trackId)
        .map((item) => item.slug)
        .filter(Boolean),
    );
    await store.updateTrack(trackId, {
      title: fromFile.title,
      scripture: fromFile.scripture,
      slug: uniqueSlug(fromFile.title, used),
    });
  }
  if (entry) {
    entry.appliedTitle = fromFile.title;
    entry.appliedScripture = fromFile.scripture;
  }
  return changed;
}

async function movedTrack(store: MusicStore, state: SyncState, incoming: TempMusicFile) {
  const donor = Object.entries(state.files).find(
    ([name, entry]) => name !== incoming.name && entry.sha256 === incoming.sha256 && entry.size === incoming.size,
  );
  if (!donor) return null;
  return store.getTrackById(donor[1].trackId);
}

export function registerTempMusicRoutes(app: Express): void {
  app.get("/api/sync/temp-music", async (req, res) => {
    if (!requireSync(req, res)) return;
    await ensureTempMusicAlbum();
    res.json(await statusPayload());
  });

  app.post("/api/sync/temp-music/relocated", async (req, res) => {
    if (!requireSync(req, res)) return;
    const from = String(req.body?.from || "");
    const to = String(req.body?.to || "");
    const ok = await withTempMusicLock(async () => commitSyncMove(from, to));
    if (!ok) {
      res.status(404).json({ error: "That move is not waiting" });
      return;
    }
    bumpContentRevision();
    res.json({ ok: true });
  });

  app.post("/api/sync/temp-music/plan", async (req, res) => {
    if (!requireSync(req, res)) return;
    const desired = desiredFromBody(req.body);
    if ("error" in desired) {
      res.status(400).json({ error: desired.error });
      return;
    }
    const plan = await withTempMusicLock(async () => {
      const state = readState();
      const store = await getStore();
      const album = await ensureSyncAlbum("");
      state.albums[""] = album.id;
      writeState(state);
      const rootFiles = desired.files.filter((file) => !syncPathFolder(file.name));
      const rootState = Object.fromEntries(Object.entries(state.files).filter(([name]) => !syncPathFolder(name)));
      const next = planTempMusicSync(rootState, rootFiles);
      for (const name of [...next.unchanged]) {
        const entry = state.files[name];
        const track = entry ? await store.getTrackById(entry.trackId) : null;
        const album = await store.getAlbumBySlug(syncAlbumSlug(syncPathFolder(name)));
        const waiting = state.pendingMoves.some((move) => move.from === name);
        if (!track || (track.albumId !== album?.id && !waiting)) {
          next.unchanged = next.unchanged.filter((item) => item !== name);
          next.upload.push(name);
        }
      }
      let renamed = false;
      for (const name of next.unchanged) {
        const entry = state.files[name];
        const album = await store.getAlbumBySlug(syncAlbumSlug(syncPathFolder(name)));
        if (!entry || !album) continue;
        if (await applyFilenameTitle(store, state, name, entry.trackId, album.id)) renamed = true;
      }
      if (renamed) {
        writeState(state);
        bumpContentRevision();
      }
      return next;
    });
    res.json(plan);
  });

  app.post("/api/sync/temp-music/file", syncUpload.single("audio"), async (req, res) => {
    const file = req.file;
    const hashed = (req as SyncRequest).tempMusicHash;
    if (!requireSync(req, res)) {
      if (file?.filename) removeSongFile(file.filename);
      return;
    }
    const name = String(req.query.name || "");
    const claimed = validateSyncFiles([
      { name, size: Number(req.query.size), sha256: String(req.query.sha256 || "") },
    ]);
    if ("error" in claimed || !file?.filename || !hashed) {
      if (file?.filename) removeSongFile(file.filename);
      res.status(400).json({ error: "error" in claimed ? claimed.error : "MP3 required" });
      return;
    }
    const incoming = claimed[0];
    if (syncPathFolder(incoming.name)) {
      removeSongFile(file.filename);
      res.status(400).json({ error: "Only songs directly in the Temp Music folder sync" });
      return;
    }
    if (hashed.sha256 !== incoming.sha256 || hashed.size !== incoming.size) {
      removeSongFile(file.filename);
      res.status(400).json({ error: `Could not read a finished copy of ${incoming.name}` });
      return;
    }
    try {
      const saved = await withTempMusicLock(async () => {
        const folderName = syncPathFolder(incoming.name);
        const album = await ensureSyncAlbum(folderName);
        const store = await getStore();
        const state = readState();
        const previous = state.files[incoming.name];
        const existing = previous ? await store.getTrackById(previous.trackId) : null;
        let trackId = existing?.id || "";
        let replaced = false;
        if (existing && existing.albumId === album.id) {
          const updated = await store.updateTrack(existing.id, { file: file.filename, archived: false });
          trackId = updated?.id || existing.id;
          replaced = true;
          if (existing.file && existing.file !== file.filename) removeSongFile(existing.file);
        } else {
          const current = await store.getAlbumById(album.id);
          const used = new Set(
            [...(current?.tracks || []), ...(current?.archivedTracks || [])].map((track) => track.slug).filter(Boolean),
          );
          const moved = await movedTrack(store, state, incoming);
          const fromFile = titleFromAudioFile(incoming.name);
          const title = fromFile.title;
          const scripture = fromFile.scripture;
          const slug = uniqueSlug(title, used);
          let n = (current?.tracks.length || 0) + 1;
          if (moved && moved.albumId === album.id) {
            n = moved.n;
            await store.updateTrack(moved.id, { n: (current?.tracks.length || 0) + 1 });
          }
          const created = await store.createTrack({
            albumId: album.id,
            n,
            title,
            scripture,
            file: file.filename,
            img: moved?.img || "",
            key: slug,
            lyrics: moved?.lyrics || "",
            introduction: moved?.introduction || "",
            vocals: moved?.vocals || "",
            instrumental: Boolean(moved?.instrumental),
            slug,
          });
          trackId = created.id;
        }
        const named = titleFromAudioFile(incoming.name);
        state.files[incoming.name] = {
          trackId,
          sha256: incoming.sha256,
          size: incoming.size,
          appliedTitle: named.title,
          appliedScripture: named.scripture,
        };
        state.albums[folderName] = album.id;
        writeState(state);
        bumpContentRevision();
        return { name: incoming.name, trackId, replaced };
      });
      res.status(saved.replaced ? 200 : 201).json(saved);
    } catch (err) {
      removeSongFile(file.filename);
      console.error("[temp-music] upload failed:", err);
      res.status(500).json({ error: "Could not save that song" });
    }
  });

  app.post("/api/sync/temp-music/prune", async (req, res) => {
    if (!requireSync(req, res)) return;
    if (req.body?.confirm !== "mirror") {
      res.status(400).json({ error: "Refusing to remove songs without a finished folder scan" });
      return;
    }
    const desired = desiredFromBody(req.body);
    if ("error" in desired) {
      res.status(400).json({ error: desired.error });
      return;
    }
    const result = await withTempMusicLock(async () => {
      const store = await getStore();
      const state = readState();
      const album = await ensureSyncAlbum("");
      state.albums[""] = album.id;
      for (const file of desired.files.filter((item) => !syncPathFolder(item.name))) {
        const entry = state.files[file.name];
        const track = entry ? await store.getTrackById(entry.trackId) : null;
        const albumId = state.albums[syncPathFolder(file.name)];
        const waiting = state.pendingMoves.some((move) => move.from === file.name);
        if (!entry || entry.sha256 !== file.sha256 || entry.size !== file.size || !track || (track.albumId !== albumId && !waiting)) {
          return { error: "Upload the new songs before removing anything", status: 409 as const };
        }
      }
      const keep = new Set(desired.files.filter((file) => !syncPathFolder(file.name)).map((file) => file.name));
      const removed: string[] = [];
      for (const name of Object.keys(state.files)) {
        if (syncPathFolder(name)) {
          delete state.files[name];
          continue;
        }
        if (keep.has(name)) continue;
        const entry = state.files[name];
        const track = await store.getTrackById(entry.trackId);
        delete state.files[name];
        if (track && track.albumId === album.id) {
          await store.deleteTrack(track.id);
          if (track.file) removeSongFile(track.file);
          removed.push(name);
        }
      }
      for (const [folder, albumId] of Object.entries(state.albums)) {
        const live = await store.getAlbumById(albumId);
        const syncedIds = new Set(
          Object.entries(state.files)
            .filter(([name]) => syncPathFolder(name) === folder)
            .map(([, entry]) => entry.trackId),
        );
        const waitingIds = new Set(state.pendingMoves.map((move) => move.trackId));
        const knownIds = new Set(Object.values(state.files).map((entry) => entry.trackId));
        for (const track of [...(live?.tracks || []), ...(live?.archivedTracks || [])]) {
          if (syncedIds.has(track.id) || waitingIds.has(track.id)) continue;
          // Added in Admin, so there is no folder file to mirror. Leave it on the album.
          if (!knownIds.has(track.id)) continue;
          await store.deleteTrack(track.id);
          if (track.file) removeSongFile(track.file);
          removed.push(track.title);
        }
        if (folder && folder !== "") delete state.albums[folder];
      }
      writeState(state);
      if (removed.length) bumpContentRevision();
      return { removed };
    });
    if ("error" in result) {
      res.status(result.status ?? 409).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.get("/api/admin/temp-music", async (req, res) => {
    if (!req.session?.admin) {
      res.status(401).json({ error: "Admin login required" });
      return;
    }
    await ensureTempMusicAlbum();
    res.json({
      ...(await statusPayload()),
      token: tempMusicSyncToken(),
    });
  });
}
