import { createHash, timingSafeEqual } from "crypto";
import fs from "fs";
import path from "path";
import pg from "pg";
import { dataDir, ensureDataDirs } from "./paths";

const CREATED_BY = "share-files";
const FILE_NAME = "short-links.json";

export const SHORT_RESERVED = new Set([
  "api", "admin", "media", "assets", "images", "songs", "link", "s",
  "site-icons", "icon", "touch", "static", "login", "logout",
]);

export type ShortLinkRecord = {
  slug: string;
  targetUrl: string;
  title: string;
  createdBy: string;
  clicks: number;
};

export type ShortLinkStore = {
  ready(): Promise<void>;
  bySlug(slug: string): Promise<ShortLinkRecord | null>;
  save(record: ShortLinkRecord): Promise<void>;
  addClick(slug: string): Promise<void>;
};

export function publicBase(): string {
  const explicit = process.env.SPODAZO_BASE_URL?.trim() || process.env.PUBLIC_BASE_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");
  return "https://spodazomusic.com";
}

export function buildShortLinkUrl(slug: string): string {
  return `${publicBase()}/link/${slug}`;
}

/** The file name, as a short path: letters, numbers, and hyphens. */
export function slugFromFileName(fileName: string): string {
  const base = fileName.split(/[/\\]/).pop() || fileName;
  const stem = base.replace(/\.[^.]+$/, "");
  const slug = stem
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 96)
    .replace(/-+$/g, "");
  return isValidSlug(slug) ? slug : "";
}

export function isValidSlug(slug: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) && slug.length >= 3 && slug.length <= 96 && !SHORT_RESERVED.has(slug);
}

export function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export type DirectFile = { url: string; fileName: string };

/** The original file address behind an iCloud share page, so the cloud page is never shown. */
export function directFileRequest(targetUrl: string): DirectFile | null {
  let page: URL;
  try {
    page = new URL(targetUrl);
  } catch {
    return null;
  }
  if (page.protocol !== "https:" || !page.hostname.endsWith("icloud.com")) return null;
  const inner = page.searchParams.get("u");
  const uk = page.searchParams.get("uk");
  const fileName = page.searchParams.get("f") || "";
  if (!inner || !uk) return null;
  let content: URL;
  try {
    content = new URL(inner.replaceAll("${uk}", uk));
  } catch {
    return null;
  }
  if (content.protocol !== "https:" || !content.hostname.endsWith("icloud-content.com")) return null;
  if (content.href.includes("${uk}")) return null;
  return { url: content.href, fileName };
}

const FILE_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  pdf: "application/pdf",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  mp4: "video/mp4",
  zip: "application/zip",
};

export function fileContentType(fileName: string): string {
  const ext = fileName.split(".").pop()?.toLowerCase() || "";
  return FILE_TYPES[ext] || "application/octet-stream";
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Shown immediately, while the original file is prepared for download. */
export function downloadPage(slug: string, fileName: string): string {
  const name = escapeHtml(fileName || "Your file");
  const filePath = `/link/${encodeURIComponent(slug)}/file`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Spodazo is downloading…</title>
<style>
  html, body { margin: 0; min-height: 100%; }
  body {
    display: grid;
    place-items: center;
    background: #0d1117;
    color: #ece8e0;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  }
  main { text-align: center; padding: 48px 28px; max-width: 26rem; }
  .mark {
    font-family: Palatino, "Palatino Linotype", Georgia, serif;
    letter-spacing: 0.22em;
    text-transform: uppercase;
    font-size: 12px;
    color: #e8b86d;
  }
  h1 {
    font-family: Palatino, "Palatino Linotype", Georgia, serif;
    font-weight: 500;
    font-size: 34px;
    line-height: 1.25;
    margin: 18px 0 10px;
  }
  p { margin: 0; color: #7a8a9a; line-height: 1.5; }
  .name { margin-top: 18px; color: #b8b0a4; font-size: 14px; word-break: break-word; }
  .track {
    margin: 32px auto 0;
    width: 148px;
    height: 2px;
    background: rgba(232, 184, 109, 0.22);
    overflow: hidden;
  }
  .track span {
    display: block;
    height: 100%;
    width: 42%;
    background: #e8b86d;
    animation: glide 1.35s ease-in-out infinite;
  }
  @keyframes glide {
    from { transform: translateX(-130%); }
    to { transform: translateX(310%); }
  }
</style>
</head>
<body>
<main>
  <div class="mark">Spodazo</div>
  <h1>Spodazo is downloading…</h1>
  <p>Your file will appear in a moment.</p>
  <p class="name">${name}</p>
  <div class="track" aria-hidden="true"><span></span></div>
</main>
<script>
  window.location.href = ${JSON.stringify(filePath)};
</script>
</body>
</html>`;
}

export function attachmentDisposition(fileName: string): string {
  const name = (fileName || "download").replace(/[\r\n"]/g, "").slice(0, 200);
  const ascii = name.replace(/[^\x20-\x7E]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

export function shareLinkAuthorized(header: string | undefined): boolean {
  const expected = process.env.SHARE_LINK_TOKEN?.trim() || "";
  const got = String(header || "").replace(/^Bearer\s+/i, "").trim();
  if (!expected || !got) return false;
  const a = createHash("sha256").update(expected).digest();
  const b = createHash("sha256").update(got).digest();
  return timingSafeEqual(a, b);
}

export function createFileShortLinks(filePath: string): ShortLinkStore {
  function read(): ShortLinkRecord[] {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as { links?: ShortLinkRecord[] };
      return Array.isArray(parsed.links) ? parsed.links : [];
    } catch {
      return [];
    }
  }
  function write(links: ShortLinkRecord[]) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify({ links }, null, 2));
  }
  return {
    async ready() {},
    async bySlug(slug) {
      return read().find((link) => link.slug === slug) || null;
    },
    async save(record) {
      const links = read().filter((link) => link.slug !== record.slug);
      links.push(record);
      write(links);
    },
    async addClick(slug) {
      const links = read();
      const link = links.find((item) => item.slug === slug);
      if (!link) return;
      link.clicks += 1;
      write(links);
    },
  };
}

let pool: pg.Pool | null = null;

function postgresUrl(): string | undefined {
  const url = process.env.DATABASE_URL;
  return url && /^postgres/i.test(url) ? url : undefined;
}

function postgresStore(): ShortLinkStore {
  const db = pool || (pool = new pg.Pool({ connectionString: postgresUrl() }));
  return {
    async ready() {
      await db.query(`
        CREATE TABLE IF NOT EXISTS short_links (
          slug TEXT PRIMARY KEY,
          target_url TEXT NOT NULL,
          title TEXT NOT NULL DEFAULT '',
          created_by TEXT NOT NULL DEFAULT '',
          clicks INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
    },
    async bySlug(slug) {
      const result = await db.query(
        "SELECT slug, target_url, title, created_by, clicks FROM short_links WHERE slug = $1",
        [slug],
      );
      const row = result.rows[0];
      if (!row) return null;
      return {
        slug: String(row.slug),
        targetUrl: String(row.target_url),
        title: String(row.title || ""),
        createdBy: String(row.created_by || ""),
        clicks: Number(row.clicks || 0),
      };
    },
    async save(record) {
      await db.query(
        `INSERT INTO short_links (slug, target_url, title, created_by, clicks)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (slug) DO UPDATE
         SET target_url = EXCLUDED.target_url, title = EXCLUDED.title, created_by = EXCLUDED.created_by`,
        [record.slug, record.targetUrl, record.title, record.createdBy, record.clicks],
      );
    },
    async addClick(slug) {
      await db.query("UPDATE short_links SET clicks = clicks + 1 WHERE slug = $1", [slug]);
    },
  };
}

let storePromise: Promise<ShortLinkStore> | null = null;

export function shortLinkStore(): Promise<ShortLinkStore> {
  if (!storePromise) {
    storePromise = (async () => {
      const store = postgresUrl()
        ? postgresStore()
        : createFileShortLinks(path.join(dataDir(), FILE_NAME));
      if (!postgresUrl()) ensureDataDirs();
      await store.ready();
      return store;
    })();
  }
  return storePromise;
}

export function resetShortLinksForTests(): void {
  storePromise = null;
}

/** Create or refresh the short link for a file. Same behaviour as the portal shortener. */
export async function ensureShortLinkForFile(
  store: ShortLinkStore,
  fileName: string,
  targetUrl: string,
): Promise<ShortLinkRecord> {
  const base = slugFromFileName(fileName);
  if (!base) throw new Error("File name cannot be used as a short link");
  const title = (fileName.split(/[/\\]/).pop() || fileName).slice(0, 200);
  for (let n = 0; n < 10; n++) {
    const slug = n === 0 ? base : `${base.slice(0, 93)}-${n + 1}`.replace(/-+/g, "-");
    if (!isValidSlug(slug)) continue;
    const existing = await store.bySlug(slug);
    if (!existing) {
      const created: ShortLinkRecord = { slug, targetUrl, title, createdBy: CREATED_BY, clicks: 0 };
      await store.save(created);
      return created;
    }
    if (existing.createdBy === CREATED_BY || existing.targetUrl === targetUrl) {
      const next = { ...existing, targetUrl, title, createdBy: CREATED_BY };
      await store.save(next);
      return next;
    }
  }
  throw new Error("No free short name");
}
