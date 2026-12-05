import "dotenv/config";
import express from "express";
import fs from "fs";
import path from "path";
import { registerRoutes } from "./routes";
import { htmlWithSiteIcons } from "./htmlIcons";
import { htmlWithPreviewIcon, htmlWithSharePreview, loadSharePreview } from "./sharePreview";
import { assetVersion, contentRevision, convertStoredImages, prepareFaviconSet, resampleStoredSongs, stripStoredSongs, trimStoredArtwork, warmHomeCardImages, warmMobileSongBoosts } from "./media";
import { ensureDataDirs, syncBundledImages } from "./paths";
import { ensureSessionTable, sessionMiddleware } from "./session";
import { getStore, remapImageFilenames } from "./storage";
import { enforceAdminOnlyAlbums, enforceLinkOnlyAlbums } from "./privateAlbums";
import { ensureTempMusicAlbum } from "./tempMusic";

process.on("unhandledRejection", (reason) => {
  console.error("[fatal] unhandledRejection:", reason);
});
process.on("uncaughtException", (err) => {
  console.error("[fatal] uncaughtException:", err);
});

const app = express();
app.set("trust proxy", 1);
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(sessionMiddleware());

ensureDataDirs();
syncBundledImages();
registerRoutes(app);

async function start() {
  await ensureSessionTable();
  await getStore();
  try {
    await enforceAdminOnlyAlbums();
    await enforceLinkOnlyAlbums();
  } catch (err) {
    console.error("[private] could not hide admin-only albums:", err);
  }
  const port = Number(process.env.PORT || 3000);

  async function pageHtml(source: string): Promise<string> {
    try {
      const setup = await (await getStore()).getPlayerSetup();
      return htmlWithSiteIcons(source, setup.favicon);
    } catch {
      return source;
    }
  }

  async function pageHtmlWithRevision(source: string, req: express.Request): Promise<string> {
    const revision = `${assetVersion()}:${contentRevision() || "0"}`;
    const tag = `<meta name="spodazo-rev" content="${revision.replace(/"/g, "")}">`;
    const stamped = source.includes('name="spodazo-rev"')
      ? source.replace(/<meta name="spodazo-rev" content="[^"]*">/, tag)
      : source.replace("</head>", `    ${tag}\n  </head>`);
    let preview = null;
    try {
      preview = await loadSharePreview(req);
    } catch (err) {
      console.error("[share] preview failed:", err);
    }
    const html = await pageHtml(htmlWithSharePreview(stamped, preview));
    return htmlWithPreviewIcon(html, preview, String(req.headers["user-agent"] || ""));
  }

  function redirectRenamedAlbum(req: express.Request, res: express.Response): boolean {
    const parts = req.path.split("/").filter(Boolean);
    if (parts.length !== 1) return false;
    if (decodeURIComponent(parts[0]) !== "temp-come-see-the-child") return false;
    const query = req.originalUrl.includes("?") ? req.originalUrl.slice(req.originalUrl.indexOf("?")) : "";
    res.redirect(301, `/come-see-the-child${query}`);
    return true;
  }

  if (process.env.NODE_ENV === "production") {
    const publicDir = path.resolve(process.cwd(), "dist/public");
    app.use(
      express.static(publicDir, {
        index: false,
        setHeaders(res, filePath) {
          if (filePath.endsWith(".html")) {
            res.setHeader("Cache-Control", "private, max-age=120, stale-while-revalidate=86400");
            res.setHeader("CDN-Cache-Control", "no-store");
            res.setHeader("Cloudflare-CDN-Cache-Control", "no-store");
            return;
          }
          if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          }
        },
      }),
    );
    app.get("*", async (req, res) => {
      if (
        req.path.startsWith("/api") ||
        req.path.startsWith("/media") ||
        req.path.startsWith("/site-icons") ||
        /^\/icon-[a-f0-9]+\.png$/.test(req.path) ||
        /^\/touch-[a-f0-9]+\.png$/.test(req.path)
      ) {
        res.status(404).json({ error: "Not found" });
        return;
      }
      res.set({
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, max-age=120, stale-while-revalidate=86400",
        "CDN-Cache-Control": "no-store",
        "Cloudflare-CDN-Cache-Control": "no-store",
      });
      if (redirectRenamedAlbum(req, res)) return;
      const html = fs.readFileSync(path.join(publicDir, "index.html"), "utf8");
      res.send(await pageHtmlWithRevision(html, req));
    });
  } else {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "custom",
    });
    app.use(vite.middlewares);
    app.use(async (req, res, next) => {
      if (
        req.path.startsWith("/api") ||
        req.path.startsWith("/media") ||
        req.path.startsWith("/site-icons") ||
        /^\/icon-[a-f0-9]+\.png$/.test(req.path) ||
        /^\/touch-[a-f0-9]+\.png$/.test(req.path)
      ) {
        next();
        return;
      }
      try {
        if (redirectRenamedAlbum(req, res)) return;
        const indexPath = path.resolve(process.cwd(), "client/index.html");
        const html = await vite.transformIndexHtml(req.originalUrl, fs.readFileSync(indexPath, "utf8"));
        res.status(200).set({ "Content-Type": "text/html; charset=utf-8" }).end(await pageHtmlWithRevision(html, req));
      } catch (err) {
        next(err);
      }
    });
  }

  app.listen(port, "0.0.0.0", () => {
    console.log(`[spodazo-music] listening on ${port}`);
    // Rewriting songs and pictures before listen leaves the site on Bad Gateway.
    void (async () => {
      const warmPictures = async () => {
        try {
          await remapImageFilenames(await convertStoredImages());
          await trimStoredArtwork();
        } catch (err) {
          console.error("[media] stored image conversion failed:", err);
        }
        try {
          const setup = await (await getStore()).getPlayerSetup();
          if (setup.favicon) await prepareFaviconSet(setup.favicon);
        } catch (err) {
          console.error("[media] favicon prepare failed:", err);
        }
        try {
          const store = await getStore();
          const [list, setup] = await Promise.all([store.listAlbums(), store.getPlayerSetup()]);
          const extras = [setup.logo, setup.collectionCover];
          for (const item of list) {
            const album = await store.getAlbumById(item.id);
            if (!album) continue;
            extras.push(album.artistThumb, album.guestArtist1, album.guestArtist2, ...album.tracks.map((track) => track.img));
          }
          await warmHomeCardImages(list, extras);
        } catch (err) {
          console.error("[media] home thumb warm failed:", err);
        }
      };
      const prepareSongs = async () => {
        try {
          await ensureTempMusicAlbum();
        } catch (err) {
          console.error("[temp-music] could not prepare the private album:", err);
        }
        try {
          stripStoredSongs();
          const count = await resampleStoredSongs();
          if (count) stripStoredSongs();
          await warmMobileSongBoosts();
        } catch (err) {
          console.error("[media] song prepare failed:", err);
        }
      };
      await Promise.all([warmPictures(), prepareSongs()]);
    })();
  });
}

start().catch((err) => {
  console.error(err);
  process.exit(1);
});
