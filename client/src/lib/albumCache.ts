import type { PublicAlbum } from "@shared/types";
import { fetchAlbum } from "./api";
import { LIST_THUMB_WIDTH, prefetchCachedImages, withImageWidth } from "./images";

export const ALBUM_CACHE_PREFIX = "spodazo-album-v1:";

const inflight = new Map<string, Promise<PublicAlbum>>();

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function cacheKey(slug: string): string {
  return `${ALBUM_CACHE_PREFIX}${slug}`;
}

export function albumThumbUrls(album: PublicAlbum): string[] {
  return [
    album.heroUrl,
    album.thumbUrl,
    album.artistUrl,
    album.guestArtist1Url,
    album.guestArtist2Url,
    album.tracks[0]?.imageUrl,
    ...album.tracks.map((track) => withImageWidth(track.imageUrl, LIST_THUMB_WIDTH)),
  ].filter(Boolean);
}

export function prefetchAlbumImages(album: PublicAlbum) {
  prefetchCachedImages(albumThumbUrls(album));
}

export function readCachedAlbum(slug: string): PublicAlbum | null {
  if (!slug) return null;
  try {
    const raw = storage()?.getItem(cacheKey(slug));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PublicAlbum;
    if (!parsed || parsed.slug !== slug || !Array.isArray(parsed.tracks)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function forgetCachedAlbum(slug: string) {
  if (!slug) return;
  try {
    storage()?.removeItem(cacheKey(slug));
  } catch {
    /* private mode */
  }
}

export function writeCachedAlbum(album: PublicAlbum) {
  try {
    storage()?.setItem(cacheKey(album.slug), JSON.stringify(album));
  } catch {
    /* private mode */
  }
}

/** Drop every cached album so replaced songs/lyrics cannot keep playing from localStorage. */
export function clearAlbumClientCache() {
  try {
    const store = storage();
    if (!store) return;
    const keys: string[] = [];
    for (let i = 0; i < store.length; i += 1) {
      const key = store.key(i);
      if (key?.startsWith(ALBUM_CACHE_PREFIX)) keys.push(key);
    }
    for (const key of keys) store.removeItem(key);
  } catch {
    /* private mode */
  }
}

function sameImageSize(prevUrl: string, nextUrl: string): boolean {
  const width = (url: string) => url.match(/[?&]w=(\d+)/)?.[1] || "";
  return width(prevUrl) === width(nextUrl);
}

function keepStableImageUrls(prev: PublicAlbum | null, next: PublicAlbum): PublicAlbum {
  if (!prev || prev.id !== next.id) return next;
  const prevTracks = new Map(prev.tracks.map((track) => [track.id, track]));
  return {
    ...next,
    heroUrl: prev.heroPortrait === next.heroPortrait && prev.heroUrl && sameImageSize(prev.heroUrl, next.heroUrl) ? prev.heroUrl : next.heroUrl,
    thumbUrl: prev.thumb === next.thumb && prev.thumbUrl && sameImageSize(prev.thumbUrl, next.thumbUrl) ? prev.thumbUrl : next.thumbUrl,
    artistUrl: prev.artistThumb === next.artistThumb && prev.artistUrl && sameImageSize(prev.artistUrl, next.artistUrl) ? prev.artistUrl : next.artistUrl,
    guestArtist1Url:
      prev.guestArtist1 === next.guestArtist1 && prev.guestArtist1Url && sameImageSize(prev.guestArtist1Url, next.guestArtist1Url)
        ? prev.guestArtist1Url
        : next.guestArtist1Url,
    guestArtist2Url:
      prev.guestArtist2 === next.guestArtist2 && prev.guestArtist2Url && sameImageSize(prev.guestArtist2Url, next.guestArtist2Url)
        ? prev.guestArtist2Url
        : next.guestArtist2Url,
    tracks: next.tracks.map((track) => {
      const cached = prevTracks.get(track.id);
      if (cached && cached.img === track.img && cached.imageUrl && sameImageSize(cached.imageUrl, track.imageUrl)) {
        return { ...track, imageUrl: cached.imageUrl };
      }
      return track;
    }),
  };
}

export function cacheAlbumFromNetwork(next: PublicAlbum): PublicAlbum {
  const merged = keepStableImageUrls(readCachedAlbum(next.slug), next);
  writeCachedAlbum(merged);
  prefetchAlbumImages(merged);
  return merged;
}

export function prefetchAlbum(slug: string): Promise<PublicAlbum> {
  const cached = readCachedAlbum(slug);
  if (cached) prefetchAlbumImages(cached);
  let pending = inflight.get(slug);
  if (!pending) {
    pending = fetchAlbum(slug)
      .then(cacheAlbumFromNetwork)
      .finally(() => {
        inflight.delete(slug);
      });
    inflight.set(slug, pending);
  }
  return pending;
}

export function resetAlbumInflight() {
  inflight.clear();
}

/** Bypass cache so a catalog stamp can load a replaced song without a full reload. */
export function refreshAlbum(slug: string): Promise<PublicAlbum> {
  inflight.delete(slug);
  return fetchAlbum(slug)
    .then(cacheAlbumFromNetwork)
    .finally(() => {
      inflight.delete(slug);
    });
}

export function prefetchAlbums(slugs: string[]) {
  for (const slug of slugs) {
    if (slug) void prefetchAlbum(slug);
  }
}
