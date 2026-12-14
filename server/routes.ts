import type { Express, NextFunction, Request, Response } from "express";
import fs from "fs";
import path from "path";
import { Readable } from "stream";
import type { ReadableStream as WebReadableStream } from "stream/web";
import multer from "multer";
import { isLinkOnlyAlbum } from "../shared/privateAlbums";
import { slugify, titleFromAudioFile, uniqueSlug } from "../shared/seed-data";
import { isSyncAlbumSlug } from "../shared/tempMusic";
import type { PlayerSetup } from "../shared/types";
import { loginAdmin, logoutAdmin, requireAdmin } from "./auth";
import { curatorPasswordMatches, curatorRecoveryError, hashPassword, MIN_PASSWORD_LENGTH } from "./password";
import { currentIconStamp } from "./htmlIcons";
import { assetVersion, bumpContentRevision, contentRevision, convertUploadedImage, ensureMobileBoost, FAVICON_PUBLIC_FILES, faviconPublicPath, localSongPath, parseImageWidth, prepareFaviconSet, preparedImagePath, readyMobileBoost, removeSongFile, sendSongFile, shareImageJpeg, shareImagePng, shouldConvertImageUpload, shouldStripAudioUpload, stripUploadedSong, trackDownloadName, warmHomeCardImages } from "./media";
import { imagesDir, songsDir, uniqueFileName } from "./paths";
import { getStore } from "./storage";
import { recordVisit, visitSummary } from "./visitors";
import { attachmentDisposition, buildShortLinkUrl, directFileRequest, downloadPage, ensureShortLinkForFile, fileContentType, isHttpsUrl, shareLinkAuthorized, shortLinkStore } from "./shortLinks";
import { forgetSyncTracks, queueSyncMoves, registerTempMusicRoutes, songFileIsPrivate, withTempMusicLock } from "./tempMusic";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
  "CDN-Cache-Control": "no-store",
  "Cloudflare-CDN-Cache-Control": "no-store",
  Pragma: "no-cache",
} as const;

function noteCatalogChange() {
  bumpContentRevision();
}

async function findSharedSong(albumSlug: string, trackSlug: string) {
  const album = await (await getStore()).getAlbumBySlug(albumSlug);
  if (!album) return null;
  const track = album.tracks.find((item) => item.slug === trackSlug || item.key === trackSlug);
  if (!track?.file) return null;
  return { album, track };
}

const disk = multer.diskStorage({
  destination: (_req, file, cb) => {
    const dir = file.fieldname === "audio" ? songsDir() : imagesDir();
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (_req, file, cb) => {
    const dir = file.fieldname === "audio" ? songsDir() : imagesDir();
    cb(null, uniqueFileName(dir, file.originalname));
  },
});

const upload = multer({
  storage: {
    _handleFile(req, file, cb) {
      disk._handleFile(req, file, (err, info) => {
        if (err) {
          cb(err);
          return;
        }
        if (info?.filename && shouldStripAudioUpload(file)) {
          stripUploadedSong(info.filename).then(() => cb(null, info), cb);
          return;
        }
        if (info?.filename && shouldConvertImageUpload(file)) {
          convertUploadedImage(info.filename)
            .then((filename) => cb(null, { ...info, filename }))
            .catch(cb);
          return;
        }
        cb(null, info);
      });
    },
    _removeFile(req, file, cb) {
      disk._removeFile(req, file, cb);
    },
  },
  limits: { fileSize: 80 * 1024 * 1024 },
});

function albumFields(body: Request["body"], partial = false) {
  const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);
  const fields: {
    slug?: string;
    title?: string;
    tagline?: string;
    credits?: string;
    artists?: string;
    copyright?: string;
    heroPortrait?: string;
    thumb?: string;
    artistThumb?: string;
    guestArtist1?: string;
    guestArtist2?: string;
    color?: string;
    sortOrder?: number;
    hidden?: boolean;
  } = {};
  if (!partial || has("title")) fields.title = String(body.title || "").trim();
  if (!partial || has("slug") || has("title")) {
    fields.slug = String(body.slug || slugify(body.title || "")).trim();
  }
  if (!partial || has("tagline")) fields.tagline = String(body.tagline || "");
  if (!partial || has("credits")) fields.credits = String(body.credits || "");
  if (!partial || has("artists")) fields.artists = String(body.artists || "");
  if (!partial || has("copyright")) fields.copyright = String(body.copyright || "");
  if (!partial || has("color")) fields.color = String(body.color || "");
  if (!partial || has("hidden")) fields.hidden = body.hidden === true || body.hidden === "true";
  if (body.heroPortrait) fields.heroPortrait = String(body.heroPortrait);
  if (body.thumb) fields.thumb = String(body.thumb);
  if (body.artistThumb) fields.artistThumb = String(body.artistThumb);
  if (body.guestArtist1) fields.guestArtist1 = String(body.guestArtist1);
  if (body.guestArtist2) fields.guestArtist2 = String(body.guestArtist2);
  if (body.sortOrder !== undefined && body.sortOrder !== "") fields.sortOrder = Number(body.sortOrder);
  return fields;
}

function trackFields(body: Request["body"], albumId?: string) {
  const fields: Record<string, unknown> = {};
  if (albumId) fields.albumId = albumId;
  if (body.title !== undefined) {
    const title = String(body.title || "").trim();
    fields.title = title;
    if (body.slug === undefined) fields.slug = slugify(title);
  }
  if (body.slug !== undefined) fields.slug = String(body.slug || slugify(String(body.title || "")));
  if (body.scripture !== undefined) fields.scripture = String(body.scripture || "");
  if (body.vocals !== undefined) fields.vocals = String(body.vocals || "");
  if (body.lyrics !== undefined) fields.lyrics = String(body.lyrics || "");
  if (body.introduction !== undefined) fields.introduction = String(body.introduction || "");
  if (body.instrumental !== undefined) {
    fields.instrumental = body.instrumental === true || body.instrumental === "true";
  }
  if (body.n !== undefined && body.n !== "") fields.n = Number(body.n);
  if (body.file) fields.file = String(body.file);
  if (body.img) fields.img = String(body.img);
  if (body.key) fields.key = String(body.key);
  return fields;
}

function playbackFile(full: string, boost: unknown): string {
  if (boost !== "1") return full;
  const ready = readyMobileBoost(full);
  if (!ready) void ensureMobileBoost(full);
  return ready || full;
}

export function registerRoutes(app: Express): void {
  registerTempMusicRoutes(app);

  app.post("/api/short-links", async (req, res) => {
    if (!shareLinkAuthorized(req.header("authorization"))) {
      res.status(401).json({ error: "Not authorized" });
      return;
    }
    const fileName = String(req.body?.fileName || "").trim();
    const targetUrl = String(req.body?.targetUrl || "").trim();
    if (!fileName || !isHttpsUrl(targetUrl) || targetUrl.length > 8000) {
      res.status(400).json({ error: "Need a file name and an https download address" });
      return;
    }
    try {
      const record = await ensureShortLinkForFile(await shortLinkStore(), fileName, targetUrl);
      res.set(NO_STORE_HEADERS);
      res.json({ slug: record.slug, url: buildShortLinkUrl(record.slug) });
    } catch (err) {
      console.error("[short-link] create failed:", err);
      res.status(500).json({ error: "Could not create the short link" });
    }
  });

  async function sharedFile(slug: string) {
    const store = await shortLinkStore();
    const link = await store.bySlug(slug);
    return { store, link };
  }

  app.get("/link/:slug/file", async (req, res) => {
    const slug = String(req.params.slug || "").toLowerCase();
    const { link } = await sharedFile(slug);
    if (!link) {
      res.status(404).send("Short link not found");
      return;
    }
    const direct = directFileRequest(link.targetUrl);
    if (!direct) {
      res.set(NO_STORE_HEADERS);
      res.redirect(302, link.targetUrl);
      return;
    }
    try {
      const upstream = await fetch(direct.url);
      if (!upstream.ok || !upstream.body) {
        res.status(502).send("The file could not be downloaded");
        return;
      }
      const fileName = direct.fileName || link.title || "download";
      res.status(200);
      res.set({
        "Content-Type": fileContentType(fileName),
        "Content-Disposition": attachmentDisposition(fileName),
        "Cache-Control": "private, no-transform",
        "X-Content-Type-Options": "nosniff",
      });
      const length = upstream.headers.get("content-length");
      if (length) res.setHeader("Content-Length", length);
      Readable.fromWeb(upstream.body as WebReadableStream).pipe(res);
    } catch (err) {
      console.error("[short-link] download failed:", err);
      if (!res.headersSent) res.status(502).send("The file could not be downloaded");
    }
  });

  app.get("/link/:slug", async (req, res) => {
    const slug = String(req.params.slug || "").toLowerCase();
    const { store, link } = await sharedFile(slug);
    if (!link) {
      res.status(404).send("Short link not found");
      return;
    }
    store.addClick(slug).catch((err) => console.error("[short-link] click failed:", err));
    const direct = directFileRequest(link.targetUrl);
    if (!direct) {
      res.set(NO_STORE_HEADERS);
      res.redirect(302, link.targetUrl);
      return;
    }
    const fileName = direct.fileName || link.title || "Your file";
    res.status(200);
    res.set({
      "Content-Type": "text/html; charset=utf-8",
      ...NO_STORE_HEADERS,
    });
    res.send(downloadPage(slug, fileName));
  });

  app.get("/api/version", (_req, res) => {
    res.set(NO_STORE_HEADERS);
    res.json({
      app: "spodazo-music",
      ok: true,
      build: assetVersion(),
      catalog: contentRevision(),
      musicDataDir: process.env.MUSIC_DATA_DIR || ".music-data",
      database: process.env.DATABASE_URL ? "postgres" : "json",
    });
  });

  app.get("/api/player-setup", async (_req, res) => {
    const store = await getStore();
    res.set("Cache-Control", "no-store");
    res.json(await store.getPlayerSetup());
  });

  app.patch("/api/admin/player-setup", requireAdmin, upload.fields([
    { name: "cover", maxCount: 1 },
    { name: "logo", maxCount: 1 },
    { name: "favicon", maxCount: 1 },
    { name: "footer", maxCount: 1 },
  ]), async (req, res) => {
    const store = await getStore();
    const files = req.files as Record<string, Express.Multer.File[]> | undefined;
    const body = req.body || {};
    const fields: Partial<PlayerSetup> = {};
    if (body.appName !== undefined) fields.appName = String(body.appName);
    if (body.theme !== undefined) fields.theme = String(body.theme);
    if (body.credits !== undefined) fields.credits = String(body.credits);
    if (body.copyright !== undefined) fields.copyright = String(body.copyright);
    if (body.collectionColor !== undefined) fields.collectionColor = String(body.collectionColor);
    if (body.playlistColor !== undefined) fields.playlistColor = String(body.playlistColor);
    if (files?.cover?.[0]) fields.collectionCover = files.cover[0].filename;
    else if (body.clearCover === "1" || body.clearCover === "true") fields.collectionCover = "";
    if (files?.logo?.[0]) fields.logo = files.logo[0].filename;
    if (files?.footer?.[0]) fields.footerImage = files.footer[0].filename;
    if (files?.favicon?.[0]) {
      fields.favicon = files.favicon[0].filename;
      try {
        await prepareFaviconSet(files.favicon[0].filename);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : "Could not make a favicon from that image" });
        return;
      }
    }
    const setup = await store.updatePlayerSetup(fields);
    noteCatalogChange();
    res.json(setup);
  });

  const faviconNoStore = {
    "Cache-Control": "no-store, no-cache, must-revalidate",
    "CDN-Cache-Control": "no-store",
    "Cloudflare-CDN-Cache-Control": "no-store",
    Pragma: "no-cache",
  } as const;

  function sendGeneratedFavicon(name: string, res: Response, next: NextFunction) {
    const full = faviconPublicPath(name);
    if (!full) {
      next();
      return;
    }
    res.sendFile(path.resolve(full), { headers: faviconNoStore });
  }

  async function sendGeneratedManifest(res: Response, next: NextFunction) {
    const store = await getStore();
    const setup = await store.getPlayerSetup();
    if (!setup.favicon || !faviconPublicPath("android-chrome-192x192.png")) {
      next();
      return;
    }
    const stamp = currentIconStamp(setup.favicon);
    res.set({
      "Content-Type": "application/manifest+json",
      ...faviconNoStore,
    });
    res.json({
      name: setup.appName,
      short_name: setup.appName,
      description: setup.theme || setup.appName,
      start_url: "/",
      scope: "/",
      display: "standalone",
      background_color: "#0d1117",
      theme_color: "#0d1117",
      icons: [
        {
          src: `/icon-${stamp}.png`,
          sizes: "32x32",
          type: "image/png",
          purpose: "any",
        },
        {
          src: `/site-icons/${stamp}/android-chrome-192x192.png`,
          sizes: "192x192",
          type: "image/png",
          purpose: "any",
        },
        {
          src: `/site-icons/${stamp}/android-chrome-512x512.png`,
          sizes: "512x512",
          type: "image/png",
          purpose: "any",
        },
      ],
    });
  }

  app.get("/icon-:stamp.png", (_req, res, next) => {
    sendGeneratedFavicon("favicon-32x32.png", res, next);
  });

  app.get("/touch-:stamp.png", (_req, res, next) => {
    sendGeneratedFavicon("apple-touch-icon.png", res, next);
  });

  for (const name of FAVICON_PUBLIC_FILES) {
    app.get(`/${name}`, async (_req, res, next) => {
      if (name === "favicon.ico") {
        const store = await getStore();
        const setup = await store.getPlayerSetup();
        if (setup.favicon && faviconPublicPath("favicon-32x32.png")) {
          res.set(faviconNoStore);
          res.redirect(302, `/icon-${currentIconStamp(setup.favicon)}.png`);
          return;
        }
      }
      sendGeneratedFavicon(name, res, next);
    });
  }

  app.get("/site.webmanifest", async (_req, res, next) => {
    await sendGeneratedManifest(res, next);
  });

  app.get("/site-icons/:stamp/:file", async (req, res, next) => {
    const file = path.basename(req.params.file || "");
    if (file === "site.webmanifest") {
      await sendGeneratedManifest(res, next);
      return;
    }
    sendGeneratedFavicon(file, res, next);
  });

  app.get("/api/albums", async (req, res) => {
    const store = await getStore();
    const list = await store.listAlbums();
    res.set(NO_STORE_HEADERS);
    res.json(req.session?.admin ? list : list.filter((album) => !album.hidden));
    void warmHomeCardImages(list);
  });

  app.get("/api/songs/:albumSlug/:trackSlug/play", async (req, res) => {
    const found = await findSharedSong(req.params.albumSlug, req.params.trackSlug);
    const file = found?.track.file || "";
    const full = file ? path.join(songsDir(), path.basename(file)) : "";
    if (!found || !file || !fs.existsSync(full)) {
      res.status(404).end();
      return;
    }
    sendSongFile(res, playbackFile(full, req.query.boost));
  });

  app.get("/api/songs/:albumSlug/:trackSlug", async (req, res) => {
    const found = await findSharedSong(req.params.albumSlug, req.params.trackSlug);
    if (!found) {
      res.status(404).json({ error: "Song not found" });
      return;
    }
    const { album, track } = found;
    res.set(NO_STORE_HEADERS);
    res.json({
      albumTitle: album.title,
      albumSlug: album.slug,
      track: {
        title: track.title,
        slug: track.slug,
        scripture: track.scripture,
        vocals: track.vocals,
        lyrics: track.lyrics,
        introduction: track.introduction,
        instrumental: track.instrumental,
        imageUrl: track.imageUrl,
        durationLabel: track.durationLabel || "",
        playUrl: `/api/songs/${encodeURIComponent(album.slug)}/${encodeURIComponent(track.slug)}/play`,
      },
    });
  });

  app.get("/api/albums/:slug", async (req, res) => {
    const store = await getStore();
    const album = await store.getAlbumBySlug(req.params.slug);
    if (!album) {
      res.status(404).json({ error: "Album not found" });
      return;
    }
    res.set(NO_STORE_HEADERS);
    res.json(album);
    void warmHomeCardImages(
      [{ thumb: album.thumb, heroPortrait: album.heroPortrait }],
      [album.artistThumb, album.guestArtist1, album.guestArtist2, ...album.tracks.map((track) => track.img)],
    );
  });

  app.post("/api/visits", async (req, res) => {
    try {
      await recordVisit(req, res, req.body?.path);
      res.json({ ok: true });
    } catch (err) {
      console.error("[visits] could not record a page open:", err);
      res.status(500).json({ error: "Could not record this visit" });
    }
  });

  app.get("/api/admin/visits", requireAdmin, async (_req, res) => {
    res.set(NO_STORE_HEADERS);
    res.json(await visitSummary());
  });

  app.get("/api/admin/me", (req, res) => {
    res.json({ admin: Boolean(req.session?.admin) });
  });

  app.get("/api/admin/playlists", requireAdmin, async (_req, res) => {
    res.set(NO_STORE_HEADERS);
    res.json({ playlists: await (await getStore()).getAdminPlaylists() });
  });

  app.put("/api/admin/playlists", requireAdmin, async (req, res) => {
    res.set(NO_STORE_HEADERS);
    res.json({ playlists: await (await getStore()).saveAdminPlaylists(req.body?.playlists) });
  });

  app.post("/api/admin/login", async (req, res) => {
    const password = String(req.body?.password || "");
    const store = await getStore();
    const record = await store.getCuratorRecord();
    if (!record.passwordHash && !process.env.ADMIN_PASSWORD) {
      res.status(500).json({ error: "ADMIN_PASSWORD is not set" });
      return;
    }
    try {
      if (!(await loginAdmin(req, password))) {
        res.status(401).json({ error: "Wrong password" });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      console.error("[admin] login session error:", err);
      res.status(500).json({ error: "Could not start admin session" });
    }
  });

  app.get("/api/admin/curator", requireAdmin, async (_req, res) => {
    const store = await getStore();
    res.set("Cache-Control", "no-store");
    res.json(await store.getCurator());
  });

  app.post("/api/admin/curator/verify", requireAdmin, async (req, res) => {
    const password = String(req.body?.password || "");
    const store = await getStore();
    const record = await store.getCuratorRecord();
    if (!(await curatorPasswordMatches(password, record.passwordHash))) {
      res.status(401).json({ error: "Wrong password" });
      return;
    }
    res.json({ ok: true });
  });

  app.patch("/api/admin/curator", requireAdmin, async (req, res) => {
    const body = req.body || {};
    const currentPassword = String(body.currentPassword || "");
    const store = await getStore();
    const record = await store.getCuratorRecord();
    if (!(await curatorPasswordMatches(currentPassword, record.passwordHash))) {
      res.status(401).json({ error: "Wrong password" });
      return;
    }
    const firstName = String(body.firstName ?? record.firstName);
    const lastName = String(body.lastName ?? record.lastName);
    const email = String(body.email ?? record.email).trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: "Enter a valid email" });
      return;
    }
    const nextPassword = String(body.password || "");
    if (nextPassword && nextPassword.length < MIN_PASSWORD_LENGTH) {
      res.status(400).json({ error: "New password must be at least 8 characters" });
      return;
    }
    const fields: Partial<typeof record> = { firstName, lastName, email };
    if (nextPassword) fields.passwordHash = await hashPassword(nextPassword);
    res.json(await store.updateCurator(fields));
  });

  app.post("/api/admin/curator/recover", async (req, res) => {
    const body = req.body || {};
    const store = await getStore();
    const record = await store.getCuratorRecord();
    const isAdmin = Boolean(req.session?.admin);
    const password = String(body.password || "");
    const problem = curatorRecoveryError({
      isAdmin,
      email: String(body.email || ""),
      recoveryPassword: String(body.recoveryPassword || ""),
      newPassword: password,
      curatorEmail: record.email,
    });
    if (problem) {
      res.status(problem.status).json({ error: problem.error });
      return;
    }
    await store.updateCurator({ passwordHash: await hashPassword(password) });
    if (!isAdmin) {
      try {
        if (!(await loginAdmin(req, password))) {
          res.status(500).json({ error: "Password was reset, but sign-in failed" });
          return;
        }
      } catch (err) {
        console.error("[admin] recover session error:", err);
        res.status(500).json({ error: "Password was reset, but sign-in failed" });
        return;
      }
    }
    res.json({ ok: true });
  });

  app.post("/api/admin/logout", async (req, res) => {
    await logoutAdmin(req);
    res.json({ ok: true });
  });

  app.post("/api/admin/albums", requireAdmin, upload.fields([
    { name: "hero", maxCount: 1 },
    { name: "thumb", maxCount: 1 },
    { name: "artist", maxCount: 1 },
    { name: "guest1", maxCount: 1 },
    { name: "guest2", maxCount: 1 },
  ]), async (req, res) => {
    const store = await getStore();
    const files = req.files as Record<string, Express.Multer.File[]> | undefined;
    const fields = albumFields(req.body);
    if (!fields.title || !fields.slug) {
      res.status(400).json({ error: "Title and slug are required" });
      return;
    }
    if (isSyncAlbumSlug(fields.slug)) {
      res.status(400).json({ error: "Desktop folders create these albums automatically" });
      return;
    }
    if (isLinkOnlyAlbum(fields)) fields.hidden = true;
    if (files?.hero?.[0]) fields.heroPortrait = files.hero[0].filename;
    if (files?.thumb?.[0]) fields.thumb = files.thumb[0].filename;
    if (files?.artist?.[0]) fields.artistThumb = files.artist[0].filename;
    if (files?.guest1?.[0]) fields.guestArtist1 = files.guest1[0].filename;
    if (files?.guest2?.[0]) fields.guestArtist2 = files.guest2[0].filename;
    const created = await store.createAlbum(fields);
    noteCatalogChange();
    res.status(201).json(await store.getAlbumById(created.id));
  });

  app.patch("/api/admin/albums/:id", requireAdmin, upload.fields([
    { name: "hero", maxCount: 1 },
    { name: "thumb", maxCount: 1 },
    { name: "artist", maxCount: 1 },
    { name: "guest1", maxCount: 1 },
    { name: "guest2", maxCount: 1 },
  ]), async (req, res) => {
    const store = await getStore();
    const current = await store.getAlbumById(req.params.id);
    if (!current) {
      res.status(404).json({ error: "Album not found" });
      return;
    }
    const files = req.files as Record<string, Express.Multer.File[]> | undefined;
    const fields = albumFields(req.body, true);
    if (isSyncAlbumSlug(current.slug)) fields.slug = current.slug;
    if (files?.hero?.[0]) fields.heroPortrait = files.hero[0].filename;
    if (files?.thumb?.[0]) fields.thumb = files.thumb[0].filename;
    if (files?.artist?.[0]) fields.artistThumb = files.artist[0].filename;
    if (files?.guest1?.[0]) fields.guestArtist1 = files.guest1[0].filename;
    if (files?.guest2?.[0]) fields.guestArtist2 = files.guest2[0].filename;
    const updated = await store.updateAlbum(req.params.id, fields);
    if (!updated) {
      res.status(404).json({ error: "Album not found" });
      return;
    }
    noteCatalogChange();
    res.json(await store.getAlbumById(updated.id));
  });

  app.delete("/api/admin/albums/:id", requireAdmin, async (req, res) => {
    const store = await getStore();
    const current = await store.getAlbumById(req.params.id);
    if (current && isSyncAlbumSlug(current.slug)) {
      res.status(400).json({ error: "Remove the Desktop folder to take this album off the app" });
      return;
    }
    const ok = await store.deleteAlbum(req.params.id);
    if (!ok) {
      res.status(404).json({ error: "Album not found" });
      return;
    }
    noteCatalogChange();
    res.json({ ok: true });
  });

  app.post("/api/admin/albums/:id/tracks", requireAdmin, upload.fields([
    { name: "audio", maxCount: 1 },
    { name: "artwork", maxCount: 1 },
  ]), async (req, res) => {
    const store = await getStore();
    const album = await store.getAlbumById(req.params.id);
    if (!album) {
      res.status(404).json({ error: "Album not found" });
      return;
    }
    const files = req.files as Record<string, Express.Multer.File[]> | undefined;
    const fields = trackFields(req.body, album.id);
    if (!fields.title) {
      res.status(400).json({ error: "Track title is required" });
      return;
    }
    if (files?.audio?.[0]) fields.file = files.audio[0].filename;
    if (files?.artwork?.[0]) fields.img = files.artwork[0].filename;
    if (!fields.n) fields.n = album.tracks.length + 1;
    const created = await store.createTrack(fields as Parameters<typeof store.createTrack>[0]);
    noteCatalogChange();
    res.status(201).json(created);
  });

  app.post("/api/admin/albums/:id/tracks/bulk", requireAdmin, upload.array("audio", 40), async (req, res) => {
    const store = await getStore();
    const album = await store.getAlbumById(req.params.id);
    if (!album) {
      res.status(404).json({ error: "Album not found" });
      return;
    }
    const files = ((req.files as Express.Multer.File[] | undefined) || []).slice();
    if (!files.length) {
      res.status(400).json({ error: "Choose one or more MP3 files" });
      return;
    }
    files.sort((a, b) => a.originalname.localeCompare(b.originalname, undefined, { numeric: true, sensitivity: "base" }));
    const used = new Set(album.tracks.map((track) => track.slug).filter(Boolean));
    const created = [];
    let n = album.tracks.length + 1;
    for (const file of files) {
      const { title, scripture } = titleFromAudioFile(file.originalname);
      const slug = uniqueSlug(title, used);
      created.push(
        await store.createTrack({
          albumId: album.id,
          n: n++,
          title,
          scripture,
          file: file.filename,
          img: "",
          key: slug,
          lyrics: "",
          instrumental: false,
          slug,
        }),
      );
    }
    noteCatalogChange();
    res.status(201).json({ tracks: created });
  });

  app.patch("/api/admin/tracks/:id", requireAdmin, upload.fields([
    { name: "audio", maxCount: 1 },
    { name: "artwork", maxCount: 1 },
  ]), async (req, res) => {
    const store = await getStore();
    const existing = await store.getTrackById(req.params.id);
    const files = req.files as Record<string, Express.Multer.File[]> | undefined;
    const fields = trackFields(req.body);
    if (files?.audio?.[0]) fields.file = files.audio[0].filename;
    if (files?.artwork?.[0]) fields.img = files.artwork[0].filename;
    const updated = await store.updateTrack(req.params.id, fields as Parameters<typeof store.updateTrack>[1]);
    if (!updated) {
      res.status(404).json({ error: "Track not found" });
      return;
    }
    if (files?.audio?.[0] && existing?.file && existing.file !== updated.file) {
      removeSongFile(existing.file);
    }
    noteCatalogChange();
    res.json(updated);
  });

  app.delete("/api/admin/tracks/:id", requireAdmin, async (req, res) => {
    const store = await getStore();
    const existing = await store.getTrackById(req.params.id);
    const ok = await store.deleteTrack(req.params.id);
    if (!ok) {
      res.status(404).json({ error: "Track not found" });
      return;
    }
    if (existing?.file) removeSongFile(existing.file);
    noteCatalogChange();
    res.json({ ok: true });
  });

  app.get("/api/admin/tracks/:id/file", requireAdmin, async (req, res) => {
    const store = await getStore();
    const track = await store.getTrackById(req.params.id);
    if (!track?.file) {
      res.status(404).json({ error: "Track not found" });
      return;
    }
    const full = localSongPath(track.file);
    if (!full) {
      res.status(404).json({ error: "Song file is not on the live library" });
      return;
    }
    res.download(full, trackDownloadName(track));
  });

  app.post("/api/admin/tracks/:id/archive", requireAdmin, async (req, res) => {
    const store = await getStore();
    const archived = req.body?.archived === true || req.body?.archived === "true";
    const updated = await store.setTrackArchived(req.params.id, archived);
    if (!updated) {
      res.status(404).json({ error: "Track not found" });
      return;
    }
    noteCatalogChange();
    res.json(updated);
  });

  app.post("/api/admin/tracks/move", requireAdmin, async (req, res) => {
    const store = await getStore();
    const trackIds = Array.isArray(req.body?.trackIds)
      ? [...new Set(req.body.trackIds.map(String))].filter(Boolean)
      : [];
    if (!trackIds.length) {
      res.status(400).json({ error: "Choose at least one song" });
      return;
    }
    const chosen = [];
    for (const id of trackIds) {
      const track = await store.getTrackById(id);
      if (!track) {
        res.status(404).json({ error: "Song not found" });
        return;
      }
      chosen.push(track);
    }
    const albumId = String(req.body?.albumId || "").trim();
    const albumTitle = String(req.body?.albumTitle || "").trim();
    if (albumId && albumTitle) {
      res.status(400).json({ error: "Choose an existing album or a new name" });
      return;
    }
    if (!albumId && !albumTitle) {
      res.status(400).json({ error: "Choose an album" });
      return;
    }
    let destination = albumId ? await store.getAlbumById(albumId) : null;
    if (albumId && !destination) {
      res.status(404).json({ error: "Album not found" });
      return;
    }
    if (!destination) {
      if (!slugify(albumTitle)) {
        res.status(400).json({ error: "Enter an album name" });
        return;
      }
      const used = new Set((await store.listAlbums()).map((album) => album.slug));
      const slug = uniqueSlug(albumTitle, used);
      if (isSyncAlbumSlug(slug)) {
        res.status(400).json({ error: "That name is reserved for a Desktop folder album" });
        return;
      }
      const created = await store.createAlbum({ slug, title: albumTitle });
      destination = await store.getAlbumById(created.id);
    }
    if (!destination) {
      res.status(404).json({ error: "Album not found" });
      return;
    }
    const moving = chosen.filter((track) => track.albumId !== destination.id);
    if (!moving.length) {
      res.status(400).json({ error: "Those songs are already on this album" });
      return;
    }
    const queued = await withTempMusicLock(async () => {
      if (!isSyncAlbumSlug(destination.slug)) {
        forgetSyncTracks(moving.map((track) => track.id));
        return { ok: true as const };
      }
      return queueSyncMoves(moving.map((track) => track.id), destination.id);
    });
    if (!queued.ok) {
      res.status(400).json({ error: queued.error });
      return;
    }
    const usedSlugs = new Set(
      [...destination.tracks, ...destination.archivedTracks].map((track) => track.slug).filter(Boolean),
    );
    let n = destination.tracks.length + 1;
    for (const track of moving) {
      const slug = track.slug && !usedSlugs.has(track.slug) ? track.slug : uniqueSlug(track.title || "track", usedSlugs);
      if (track.slug && slug === track.slug) usedSlugs.add(slug);
      const patch: { albumId: string; slug: string; n?: number } = { albumId: destination.id, slug };
      if (!track.archived) patch.n = n++;
      await store.updateTrack(track.id, patch);
    }
    for (const sourceId of new Set(moving.map((track) => track.albumId))) {
      const source = await store.getAlbumById(sourceId);
      if (!source) continue;
      await store.reorderTracks(sourceId, source.tracks.map((track) => track.id));
    }
    noteCatalogChange();
    const saved = await store.getAlbumById(destination.id);
    res.json({
      albumId: destination.id,
      albumSlug: saved?.slug || destination.slug,
      albumTitle: saved?.title || destination.title,
    });
  });

  app.post("/api/admin/albums/:id/reorder", requireAdmin, async (req, res) => {
    const store = await getStore();
    const trackIds = Array.isArray(req.body?.trackIds) ? req.body.trackIds.map(String) : [];
    const reordered = await store.reorderTracks(req.params.id, trackIds);
    noteCatalogChange();
    res.json(reordered);
  });

  app.post("/api/admin/albums/:id/visibility", requireAdmin, async (req, res) => {
    const store = await getStore();
    const hidden = req.body?.hidden === true || req.body?.hidden === "true";
    const updated = await store.updateAlbum(req.params.id, { hidden });
    if (!updated) {
      res.status(404).json({ error: "Album not found" });
      return;
    }
    noteCatalogChange();
    res.json(await store.getAlbumById(updated.id));
  });

  app.post("/api/admin/reorder-albums", requireAdmin, async (req, res) => {
    const store = await getStore();
    const albumIds = Array.isArray(req.body?.albumIds) ? req.body.albumIds.map(String) : [];
    await store.reorderAlbums(albumIds);
    noteCatalogChange();
    res.json(await store.listAlbums());
  });

  async function sendShareCover(res: Response, sourceFile: string, kind: "jpg" | "png") {
    const image = kind === "png" ? await shareImagePng(sourceFile) : await shareImageJpeg(sourceFile);
    if (!image) {
      res.status(404).end();
      return;
    }
    res.set({
      "Content-Type": kind === "png" ? "image/png" : "image/jpeg",
      "Cache-Control": "public, max-age=86400",
    });
    res.send(image);
  }

  async function shareCoverFile(albumSlug: string, trackSlug = ""): Promise<string> {
    const album = await (await getStore()).getAlbumBySlug(albumSlug);
    if (!album) return "";
    if (!trackSlug) return album.thumb || album.heroPortrait || "";
    const track = album.tracks.find((item) => item.slug === trackSlug || item.key === trackSlug);
    return track?.img || album.thumb || "";
  }

  function coverKind(name: string): { slug: string; kind: "jpg" | "png" } | null {
    const match = decodeURIComponent(name).match(/^(.*)\.(jpg|png)$/i);
    if (!match?.[1]) return null;
    return { slug: match[1], kind: match[2].toLowerCase() === "png" ? "png" : "jpg" };
  }

  app.get("/media/share/album/:name", async (req, res) => {
    const cover = coverKind(req.params.name);
    if (!cover) {
      res.status(404).end();
      return;
    }
    try {
      await sendShareCover(res, await shareCoverFile(cover.slug), cover.kind);
    } catch (err) {
      console.error("[media] share image failed", cover.slug, err);
      res.status(404).end();
    }
  });

  app.get("/media/share/song/:album/:name", async (req, res) => {
    const cover = coverKind(req.params.name);
    if (!cover) {
      res.status(404).end();
      return;
    }
    try {
      await sendShareCover(res, await shareCoverFile(req.params.album, cover.slug), cover.kind);
    } catch (err) {
      console.error("[media] share image failed", req.params.album, cover.slug, err);
      res.status(404).end();
    }
  });

  app.get("/media/images/:file", async (req, res) => {
    const file = path.basename(decodeURIComponent(req.params.file));
    const full = path.join(imagesDir(), file);
    if (!fs.existsSync(full)) {
      res.status(404).end();
      return;
    }
    const width = parseImageWidth(req.query.w);
    try {
      const filePath = await preparedImagePath(full, width);
      res.sendFile(filePath, {
        headers: {
          "Cache-Control": "public, max-age=31536000, immutable, no-transform",
        },
      });
    } catch (err) {
      console.error("[media] could not resize", file, err);
      res.sendFile(full);
    }
  });

  async function sendPublicSong(req: Request, res: Response) {
    const file = path.basename(decodeURIComponent(req.params.file));
    const full = path.join(songsDir(), file);
    if (!fs.existsSync(full) || ((await songFileIsPrivate(file)) && !req.session?.admin)) {
      res.status(404).end();
      return;
    }
    // Send the file from byte 0. Skipping an ID3 offset here makes Range numbers
    // disagree with the file, and iOS then stops the song after the first chunk.
    // A missing phone copy must not delay this response — play() is already in the tap.
    sendSongFile(res, playbackFile(full, req.query.boost));
  }

  app.get("/media/songs/:file", sendPublicSong);
  app.get("/media/audio/:file/play", sendPublicSong);
}
