import type { Request } from "express";
import { getStore } from "./storage";

export type SharePreview = {
  title: string;
  description: string;
  image: string;
  icon: string;
  url: string;
};

const PREVIEW_BOT = /facebookexternalhit|facebot|whatsapp|twitterbot|slackbot|telegrambot|discordbot|linkedinbot|applebot|imessage|skypeuripreview|embedly|pinterest|redditbot/i;

export function isPreviewBot(userAgent: string): boolean {
  return PREVIEW_BOT.test(userAgent);
}

function originOf(req: Request): string {
  const proto = String(req.headers["x-forwarded-proto"] || req.protocol || "https").split(",")[0].trim();
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "spodazomusic.com").split(",")[0].trim();
  return `${proto}://${host}`;
}

function coverUrls(origin: string, albumSlug: string, trackSlug = ""): { image: string; icon: string } {
  const album = encodeURIComponent(albumSlug);
  const base = trackSlug
    ? `${origin}/media/share/song/${album}/${encodeURIComponent(trackSlug)}`
    : `${origin}/media/share/album/${album}`;
  return { image: `${base}.jpg`, icon: `${base}.png` };
}

export async function loadSharePreview(req: Request): Promise<SharePreview | null> {
  const page = req.path || "/";
  if (page === "/" || page.startsWith("/admin") || page.startsWith("/playlists")) return null;
  const origin = originOf(req);
  const url = `${origin}${String(req.originalUrl || page).split("#")[0]}`;
  const store = await getStore();
  const songPath = page.match(/^\/song\/([^/]+)\/([^/]+)\/?$/);
  if (songPath) {
    const album = await store.getAlbumBySlug(decodeURIComponent(songPath[1]));
    const slug = decodeURIComponent(songPath[2]);
    const track = album?.tracks.find((item) => item.slug === slug || item.key === slug);
    const file = track?.img || album?.thumb;
    if (!album || !file) return null;
    return {
      title: track ? `${track.title} — ${album.title}` : album.title,
      description: (track?.vocals || album.artists || album.tagline || "Spodazo Music").slice(0, 200),
      ...coverUrls(origin, album.slug, track?.slug || slug),
      url,
    };
  }
  const parts = page.split("/").filter(Boolean);
  if (parts.length !== 1) return null;
  const album = await store.getAlbumBySlug(decodeURIComponent(parts[0]));
  if (!album) return null;
  const songQuery = typeof req.query.song === "string" ? decodeURIComponent(req.query.song) : "";
  const track = songQuery ? album.tracks.find((item) => item.slug === songQuery || item.key === songQuery) : null;
  const file = track?.img || album.thumb || album.heroPortrait;
  if (!file) return null;
  return {
    title: track ? `${track.title} — ${album.title}` : album.title,
    description: (track?.vocals || album.tagline || album.artists || "Spodazo Music").slice(0, 200),
    ...coverUrls(origin, album.slug, track?.slug),
    url,
  };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** Tags WhatsApp, iMessage, and email read before the app starts. */
export function htmlWithSharePreview(html: string, preview: SharePreview | null): string {
  if (!preview?.image || !html) return html;
  const title = escapeHtml(preview.title);
  const description = escapeHtml(preview.description);
  const image = escapeHtml(preview.image);
  const url = escapeHtml(preview.url);
  const block = [
    `<meta property="og:image" content="${image}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${description}" />`,
    `<meta property="og:image:secure_url" content="${image}" />`,
    `<meta property="og:image:type" content="image/jpeg" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="1200" />`,
    `<meta property="og:url" content="${url}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${title}" />`,
    `<meta name="twitter:description" content="${description}" />`,
    `<meta name="twitter:image" content="${image}" />`,
  ].join("\n    ");
  let next = html.replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`);
  const head = next.match(/<head[^>]*>/i);
  if (!head || head.index === undefined) return next;
  const at = head.index + head[0].length;
  next = `${next.slice(0, at)}\n    ${block}${next.slice(at)}`;
  const icon = escapeHtml(preview.icon || preview.image);
  next = next.replace(
    /<link rel="apple-touch-icon" href="[^"]*"\s*\/?>/i,
    `<link rel="apple-touch-icon" href="${icon}" />`,
  );
  return next;
}

/** Link apps that ignore the cover picture and read the site icon instead. */
export function htmlWithPreviewIcon(html: string, preview: SharePreview | null, userAgent: string): string {
  if (!preview?.icon) return html;
  const icon = escapeHtml(preview.icon);
  let next = html.replace(/<link rel="apple-touch-icon"[^>]*>/i, `<link rel="apple-touch-icon" href="${icon}" />`);
  if (!isPreviewBot(userAgent)) return next;
  next = next
    .replace(/<link rel="icon"[^>]*>/i, `<link rel="icon" type="image/png" href="${icon}" />`)
    .replace(/<meta name="msapplication-TileImage"[^>]*>/i, `<meta name="msapplication-TileImage" content="${icon}" />`);
  return next;
}
