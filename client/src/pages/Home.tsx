import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import AdminLoginLink from "../components/AdminLoginLink";
import SdgFooter from "../components/SdgFooter";
import { prefetchAlbum } from "../lib/albumCache";
import { imageIsHot, revealLoadedImage } from "../lib/images";
import {
  loadHomeAlbums,
  loadHomeSetup,
  readCachedAlbums,
  readCachedSetup,
  refreshHome,
} from "../lib/homeCache";
import { CATALOG_REFRESH_EVENT } from "../lib/appUpdate";
import { copyrightLines, creditLine, DEFAULT_PLAYER_SETUP } from "@shared/seed-data";
import type { AlbumListItem, PlayerSetup } from "@shared/types";
import { writeLastPlace } from "../lib/lastPlace";
import { applyPalette } from "../lib/palette";
import { isLinkOnlyAlbum, visibleHomeAlbums } from "@shared/privateAlbums";
import { albumShareUrl, copyText } from "../lib/shareLink";

const HomePlaylists = lazy(() => import("./Playlists").then((mod) => ({ default: mod.HomePlaylists })));

function useFitOneLine(text: string) {
  const ref = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    function fit() {
      const max = el.parentElement?.clientWidth || el.clientWidth;
      if (!max) return;
      el.style.fontSize = "16px";
      const width = el.scrollWidth;
      if (width > max) el.style.fontSize = `${Math.max(8, (16 * max) / width)}px`;
    }

    let cancelled = false;
    const run = () => {
      if (!cancelled) fit();
    };
    run();
    void document.fonts?.ready.then(run);
    const observer = new ResizeObserver(run);
    if (el.parentElement) observer.observe(el.parentElement);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [text]);

  return ref;
}

function CardImage({
  className,
  src,
  alt,
  priority = false,
}: {
  className: string;
  src: string;
  alt: string;
  priority?: boolean;
}) {
  return (
    <img
      className={`${className}${imageIsHot(src) ? " is-hot" : ""}`}
      src={src}
      alt={alt}
      decoding="auto"
      fetchPriority={priority ? "high" : "auto"}
      ref={(img) => revealLoadedImage(img, src)}
      onLoad={(event) => revealLoadedImage(event.currentTarget, src)}
    />
  );
}

function ShareIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="currentColor"
        d="M18 16.1a3 3 0 0 0-2.4 1.2l-7.1-4.1a3.1 3.1 0 0 0 0-2.4l7.1-4.1A3 3 0 1 0 15 5a3 3 0 0 0 .1.7L8 9.8a3 3 0 1 0 0 4.4l7.1 4.1a3 3 0 1 0 2.9-2.2Z"
      />
    </svg>
  );
}

function AlbumCard({ album, priority }: { album: AlbumListItem; priority: boolean }) {
  const coverUrl = album.thumbUrl || album.heroUrl;
  const credits = (album.artists ? (album.credits || "").replace(/\s*\|\s*Vocals by[\s\S]*$/i, "") : album.credits || "").trim();
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(copiedTimer.current), []);

  function shareAlbum(event: { preventDefault(): void; stopPropagation(): void }) {
    event.preventDefault();
    event.stopPropagation();
    const url = albumShareUrl(window.location.origin, album.slug);
    void copyText(url).then((ok) => {
      if (!ok) return;
      setCopied(true);
      window.clearTimeout(copiedTimer.current);
      copiedTimer.current = window.setTimeout(() => setCopied(false), 2200);
    });
  }

  return (
    <div className={`album-card${copied ? " is-sharing" : ""}`}>
      <Link
        href={`/${album.slug}`}
        className="album-card-link"
        aria-label={album.title}
        onPointerDown={() => prefetchAlbum(album.slug)}
      >
        <div className="album-card-art">
          {coverUrl ? (
            <CardImage className="album-card-cover" src={coverUrl} alt="" priority={priority} />
          ) : (
            <div className="album-card-empty" />
          )}
        </div>
      </Link>
      <div className="album-pop">
        <h2>
          {album.title}
          {album.hidden ? (
            <span className="hidden-badge">{isLinkOnlyAlbum(album) ? "Link only" : "Hidden"}</span>
          ) : null}
        </h2>
        {album.artists ? <p className="album-pop-artists">{album.artists}</p> : null}
        {credits ? <p className="album-pop-credits">{credits}</p> : null}
        <p className="album-pop-count">
          {album.trackCount} {album.trackCount === 1 ? "song" : "songs"}
        </p>
        <div className="album-pop-share-wrap">
          {copied ? (
            <p className="album-pop-copied" role="status">
              Album link copied
            </p>
          ) : (
            <button type="button" className="album-pop-share" onClick={shareAlbum}>
              <ShareIcon />
              Share
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default function HomePage() {
  const [albums, setAlbums] = useState<AlbumListItem[]>(() => visibleHomeAlbums(readCachedAlbums()));
  const [setup, setSetup] = useState<PlayerSetup>(() => {
    const cached = readCachedSetup();
    if (cached) {
      applyPalette(cached.collectionColor);
      document.title = cached.appName;
      return cached;
    }
    return DEFAULT_PLAYER_SETUP;
  });
  const [error, setError] = useState("");
  const [playlistsOpen, setPlaylistsOpen] = useState(false);
  const playlistsRef = useRef<HTMLDivElement>(null);
  const themeRef = useFitOneLine(setup.theme);

  useEffect(() => {
    writeLastPlace({ path: "/" });
    const load = () => {
      loadHomeAlbums()
        .then((list) => setAlbums(visibleHomeAlbums(list)))
        .catch((err: Error) => setError(err.message));
      loadHomeSetup()
        .then((next) => {
          setSetup(next);
          applyPalette(next.collectionColor);
          document.title = next.appName;
        })
        .catch(() => undefined);
    };
    load();
    const onCatalog = () => {
      refreshHome();
      load();
    };
    window.addEventListener(CATALOG_REFRESH_EVENT, onCatalog);
    return () => window.removeEventListener(CATALOG_REFRESH_EVENT, onCatalog);
  }, []);

  return (
    <main className="home">
      <AdminLoginLink />
      <Link href="/playlists" className="home-playlists">Playlists</Link>
      <div className="home-brand">
        {setup.logoUrl ? (
          <img className="home-logo" src={setup.logoUrl} alt={setup.appName} decoding="sync" fetchPriority="high" />
        ) : (
          <div className="home-logo home-logo-placeholder" aria-label={setup.appName}>
            Logo
          </div>
        )}
        {setup.theme ? <p ref={themeRef} className="home-theme">{setup.theme}</p> : null}
      </div>
      <div className="home-main">
        {error ? <p className="error">{error}</p> : null}
        {setup.collectionCoverUrl ? (
          <img className="collection-cover" src={setup.collectionCoverUrl} alt={setup.appName} decoding="sync" fetchPriority="high" />
        ) : null}
        <div className="album-grid">
          {albums.map((album, index) => (
            <AlbumCard key={album.id} album={album} priority={index === 0} />
          ))}
        </div>
      </div>
      <footer className="home-foot">
        <button
          type="button"
          className={`home-foot-playlists${playlistsOpen ? " is-open" : ""}`}
          aria-expanded={playlistsOpen}
          onClick={() => {
            const next = !playlistsOpen;
            setPlaylistsOpen(next);
            if (next) {
              window.setTimeout(() => playlistsRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 0);
            }
          }}
        >
          Playlists
        </button>
        {playlistsOpen ? (
          <div ref={playlistsRef}>
            <Suspense fallback={<p className="playlist-device-note">Loading…</p>}>
              <HomePlaylists />
            </Suspense>
          </div>
        ) : null}
        {[...new Set(albums.map((album) => creditLine(album.artists, album.credits)).filter(Boolean))].map((line) => (
          <p key={line} className="home-foot-credit">{line}</p>
        ))}
        {!albums.some((album) => creditLine(album.artists, album.credits)) && setup.credits ? (
          <p className="home-foot-credit">{setup.credits}</p>
        ) : null}
        <p className="home-foot-copy">
          {copyrightLines(setup.copyright).map((line, index) => (
            <span key={index}>
              {index > 0 ? <br /> : null}
              {line}
            </span>
          ))}
        </p>
        <SdgFooter imageUrl={setup.footerImageUrl} compact />
      </footer>
    </main>
  );
}
