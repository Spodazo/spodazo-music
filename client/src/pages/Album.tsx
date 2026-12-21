import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { Link, useLocation, useRoute } from "wouter";
import AdminLoginLink from "../components/AdminLoginLink";
import { HomeAlbums } from "./Home";
import SdgFooter from "../components/SdgFooter";
import {
  assignSrc,
  dropLegacyAudioCaches,
  isMobilePlayback,
  isPrematureTrackEnd,
  trustedSongDuration,
  outputGraphIsStale,
  shouldRebuildOutput,
  pipelineIsDead,
  playSong,
  playbackAudioElement,
  releaseOutput,
  releaseOutputForRouteChange,
  remountPlaybackAudio,
  watchPlaybackAudio,
  restoreMobileOutput,
  sameSong,
  setPlaybackSession,
  START_OFFSET,
  unlockAudio,
  watchPlaybackRoute,
  startBackgroundPlaybackGuard,
  settleRoutePlayback,
} from "../lib/audioCache";
import { forgetCachedAlbum, prefetchAlbum, prefetchAlbumImages, readCachedAlbum, refreshAlbum } from "../lib/albumCache";
import { CATALOG_REFRESH_EVENT } from "../lib/appUpdate";
import { isNavigationReload, persistedSessionRestoreAllowed, readLastPlace, shouldApplyHashRestore, shouldOpenAddressedSong, writeLastPlace } from "../lib/lastPlace";
import { fetchPlayerSetup } from "../lib/api";
import { parseDurationLabel, totalListeningLabel } from "../lib/listeningTime";
import { lyricMaxTravel, lyricPadPixels, lyricScrollAt, songLengthSeconds } from "../lib/lyricScroll";
import { albumShareUrl, copyText, songAddressFromLocation, songSharePath, songShareUrl } from "../lib/shareLink";
import { lyricLines } from "@shared/lyrics";
import { copyrightLines, creditLine, DEFAULT_PLAYER_SETUP } from "@shared/seed-data";
import type { PlayerSetup, PublicAlbum, PublicTrack } from "@shared/types";
import AddToPlaylist from "../components/AddToPlaylist";
import LinkedText from "../components/LinkedText";
import IconBack from "../components/IconBack";
import { imageIsHot, LIST_THUMB_WIDTH, revealLoadedImage, withImageWidth } from "../lib/images";
import { applyPalette } from "../lib/palette";
import { playlistSongFromTrack } from "../lib/playlists";
import { indexAfterTrackEnd, syncPlaybackLoop } from "../lib/playQueue";
import { songInfoLink } from "../lib/songInfoLink";

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function introductionBody(text: string): string {
  return text.replace(/^\s*Introduction\s*\r?\n+/i, "").trim();
}

function LyricsText({ text }: { text: string }) {
  const lines = lyricLines(text);
  return (
    <div className="lyrics-text">
      {lines.map((line, index) => (
        <span key={index}>
          {index > 0 ? "\n" : null}
          {line.heading ? <strong className="lyrics-heading">{line.text}</strong> : line.text}
        </span>
      ))}
    </div>
  );
}

function trackHasLyrics(track: { lyrics: string; instrumental?: boolean } | null): boolean {
  if (!track || track.instrumental) return false;
  const lyrics = track.lyrics.replace(/^\s*Introduction\s*\r?\n+/i, "").trim();
  if (!lyrics || /^lyrics can be added/i.test(lyrics)) return false;
  return Boolean(lyrics.replace(/^\[[^\]]+\]\s*/gm, "").trim());
}

function AlbumsBack({ className = "", onLeave }: { className?: string; onLeave?: () => void }) {
  return (
    <Link
      href="/"
      className={`albums-back${className ? ` ${className}` : ""}`}
      aria-label="Back to albums"
      onClick={() => {
        onLeave?.();
        writeLastPlace({ path: "/" });
      }}
    >
      <IconBack />
      Albums
    </Link>
  );
}

function CoverLayers({
  imgClass,
  base,
  next,
  nextReady,
  onIncomingLoad,
  onIncomingError,
  onIncomingFaded,
  onBaseError,
}: {
  imgClass: string;
  base: { url: string; alt: string };
  next: { url: string; alt: string } | null;
  nextReady: boolean;
  onIncomingLoad: () => void;
  onIncomingError: () => void;
  onIncomingFaded: () => void;
  onBaseError: () => void;
}) {
  return (
    <>
      <img
        key={base.url}
        className={imgClass}
        src={base.url}
        alt={base.alt}
        fetchPriority="high"
        decoding="sync"
        onError={onBaseError}
      />
      {next ? (
        <img
          key={next.url}
          className={`${imgClass} incoming${nextReady ? " ready" : ""}`}
          src={next.url}
          alt={next.alt}
          fetchPriority="low"
          decoding="async"
          onLoad={onIncomingLoad}
          onError={onIncomingError}
          onAnimationEnd={(event) => {
            if (event.animationName !== "cover-fade-in" || !nextReady) return;
            onIncomingFaded();
          }}
        />
      ) : null}
    </>
  );
}

function CopyrightLines({ text }: { text: string }) {
  const parts = copyrightLines(text);
  return (
    <p className="copyright">
      {parts.map((line, index) => (
        <span key={index}>
          {index > 0 ? <br /> : null}
          {line}
        </span>
      ))}
    </p>
  );
}

function rememberedPublicAlbum(slug: string): PublicAlbum | null {
  if (!slug) return null;
  return readCachedAlbum(slug);
}

function currentSongLink() {
  return songAddressFromLocation(window.location.pathname, window.location.search);
}

function linkedSongIndex(catalog: PublicAlbum | null): number {
  const song = currentSongLink()?.track || "";
  if (!song || !catalog) return -1;
  return catalog.tracks.findIndex((item) => item.slug === song || item.key === song);
}

export default function AlbumPage() {
  const [, songParams] = useRoute("/song/:album/:track");
  const [, params] = useRoute("/:slug");
  const [, setLocation] = useLocation();
  const slug = decodeURIComponent(songParams?.album || params?.slug || "");
  const openedFromSongLink = Boolean(currentSongLink());
  const [album, setAlbum] = useState<PublicAlbum | null>(() => {
    const cached = rememberedPublicAlbum(slug);
    if (cached && !currentSongLink()) {
      applyPalette(cached.color);
      document.title = `${cached.title} — ${cached.artists}`;
    }
    return cached;
  });
  const [setup, setSetup] = useState<PlayerSetup>(DEFAULT_PLAYER_SETUP);
  const [error, setError] = useState("");
  const [phoneRestartNote, setPhoneRestartNote] = useState(false);
  const [active, setActive] = useState<number | null>(() => {
    const index = linkedSongIndex(rememberedPublicAlbum(slug));
    return index >= 0 ? index : null;
  });
  const [modalOpen, setModalOpen] = useState(() => linkedSongIndex(rememberedPublicAlbum(slug)) >= 0);
  const [panelIndex, setPanelIndex] = useState<number | null>(() => {
    const index = linkedSongIndex(rememberedPublicAlbum(slug));
    return index >= 0 ? index : null;
  });
  const [playing, setPlaying] = useState(false);
  const [enlargedCover, setEnlargedCover] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [durations, setDurations] = useState<Record<string, string>>({});
  const [playAll, setPlayAll] = useState(false);
  const playAllRef = useRef(false);
  const [albumLinkCopied, setAlbumLinkCopied] = useState(false);
  const [repeatOne, setRepeatOne] = useState(false);
  const [lyricsOpen, setLyricsOpen] = useState(false);
  const [portraitFailed, setPortraitFailed] = useState("");
  const [portraitSource, setPortraitSource] = useState<"song" | "album" | "artist" | "guest1" | "guest2">("song");
  const [pinnedTrackId, setPinnedTrackId] = useState<string | null>(null);
  const [baseCover, setBaseCover] = useState({ url: "", alt: "" });
  const [nextCover, setNextCover] = useState<{ url: string; alt: string } | null>(null);
  const [nextReady, setNextReady] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const wakeRef = useRef<WakeLockSentinel | null>(null);
  const albumRef = useRef<PublicAlbum | null>(null);
  const currentUrlRef = useRef("");
  const resumeTimeRef = useRef(0);
  const userVolRef = useRef(0.85);
  const wantPlayingRef = useRef(false);
  const activeRef = useRef<number | null>(null);
  /** Per session: user closed the sing-along sheet for this track id. */
  const restoredRef = useRef("");
  const modalOpenRef = useRef(false);
  const leaveForHomeRef = useRef(false);
  const rerouteRef = useRef<{ time: number; playing: boolean; keepAudible?: boolean } | null>(null);
  const stopRouteSettleRef = useRef<(() => void) | null>(null);
  const [audioGen, setAudioGen] = useState(0);
  const repeatOneRef = useRef(false);
  const lyricsRef = useRef<HTMLDivElement | null>(null);
  const lyricsSheetRef = useRef<HTMLDivElement | null>(null);
  const lyricsTrackRef = useRef<HTMLDivElement | null>(null);
  const lyricsClock = useRef({ media: 0, stamp: 0, lastTick: 0, displayed: 0 });
  const lyricsDrag = useRef({
    holding: false,
    follow: true,
    offset: 0,
    originY: 0,
    grabY: 0,
    moved: false,
  });
  const sheetPull = useRef({ dragging: false, startY: 0, y: 0, moved: false });

  function rememberTime() {
    const audio = audioRef.current;
    if (audio && Number.isFinite(audio.currentTime) && audio.currentTime > 0.15) {
      resumeTimeRef.current = audio.currentTime;
    }
  }

  function rememberPlace() {
    rememberTime();
    const index = activeRef.current;
    const current = albumRef.current && index !== null ? albumRef.current.tracks[index] : null;
    writeLastPlace({
      path: `/${slug}`,
      playing: wantPlayingRef.current,
      trackId: current?.id,
      time: resumeTimeRef.current,
    });
  }

  useEffect(() => {
    const cached = rememberedPublicAlbum(slug);
    if (cached) {
      setAlbum(cached);
      if (!currentSongLink()) {
        applyPalette(cached.color);
        document.title = `${cached.title} — ${cached.artists}`;
      }
      prefetchAlbumImages(cached);
    }
    const hideMissingAlbum = (err: Error) => {
      if (/not found/i.test(err.message)) {
        forgetCachedAlbum(slug);
        setAlbum(null);
      }
      setError(err.message);
    };
    prefetchAlbum(slug)
      .then((data) => {
        setAlbum(data);
        if (!currentSongLink()) {
          applyPalette(data.color);
          document.title = `${data.title} — ${data.artists}`;
        }
        setError("");
      })
      .catch(hideMissingAlbum);
    fetchPlayerSetup()
      .then(setSetup)
      .catch(() => undefined);
    const onCatalog = () => {
      void refreshAlbum(slug)
        .then((data) => {
          setAlbum(data);
          if (!currentSongLink()) {
            applyPalette(data.color);
            document.title = `${data.title} — ${data.artists}`;
          }
        })
        .catch(() => undefined);
    };
    window.addEventListener(CATALOG_REFRESH_EVENT, onCatalog);
    return () => window.removeEventListener(CATALOG_REFRESH_EVENT, onCatalog);
  }, [slug]);

  const track = useMemo(
    () => (album && active !== null ? album.tracks[active] : null),
    [album, active],
  );
  const panelSong = album && panelIndex !== null ? album.tracks[panelIndex] || track : track;

  useEffect(() => {
    if (openedFromSongLink && panelSong && album) {
      document.title = `${panelSong.title} — ${album.title}`;
    } else if (playing && track && album) {
      document.title = `${track.title} — ${album.title}`;
    }
    const session = navigator.mediaSession;
    if (!session || !track || !album) return;
    const art = track.imageUrl ? new URL(track.imageUrl, window.location.origin).href : "";
    const type = art.includes(".png") ? "image/png" : art.includes(".webp") ? "image/webp" : "image/jpeg";
    try {
      session.metadata = new MediaMetadata({
        title: track.title,
        artist: album.artists,
        album: album.title,
        artwork: art ? [{ src: art, sizes: "512x512", type }] : [],
      });
      session.playbackState = playing ? "playing" : "paused";
      session.setActionHandler("play", () => {
        const audio = audioRef.current;
        if (!audio?.paused) return;
        wantPlayingRef.current = true;
        void audio.play();
      });
      session.setActionHandler("pause", () => {
        const audio = audioRef.current;
        if (!audio || audio.paused) return;
        wantPlayingRef.current = false;
        audio.pause();
      });
    } catch {
      /* older browsers */
    }
  }, [openedFromSongLink, panelSong, playing, track, album]);

  useEffect(() => {
    if (active === null || !playing) return;
    document.querySelector(`.track-row[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, playing]);
  const listeningTime = useMemo(
    () =>
      album
        ? totalListeningLabel(album.tracks.map((item) => durations[item.id] || item.durationLabel))
        : "",
    [album, durations],
  );
  const introduction = panelSong ? introductionBody(panelSong.introduction) : "";
  const hasOwnBackground = Boolean(album?.heroPortrait && album.heroPortrait !== album.thumb);
  const backgroundUrl = hasOwnBackground && album ? album.heroUrl : "";
  const albumCoverUrl = album?.thumbUrl || (!backgroundUrl ? album?.heroUrl || "" : "");
  const albumCoverThumb = albumCoverUrl ? withImageWidth(albumCoverUrl, LIST_THUMB_WIDTH) : "";
  const mainArtistUrl = album?.artistThumb && portraitFailed !== album.artistUrl ? album.artistUrl : "";
  const mainArtistThumb = mainArtistUrl ? withImageWidth(mainArtistUrl, LIST_THUMB_WIDTH) : "";
  const guest1Url = album?.guestArtist1 && portraitFailed !== album.guestArtist1Url ? album.guestArtist1Url : "";
  const guest2Url = album?.guestArtist2 && portraitFailed !== album.guestArtist2Url ? album.guestArtist2Url : "";
  const guest1Thumb = guest1Url ? withImageWidth(guest1Url, LIST_THUMB_WIDTH) : "";
  const guest2Thumb = guest2Url ? withImageWidth(guest2Url, LIST_THUMB_WIDTH) : "";
  const pinnedTrack = pinnedTrackId ? album?.tracks.find((item) => item.id === pinnedTrackId) : undefined;
  const songForCover = pinnedTrack || track;
  const songCoverUrl = songForCover?.imageUrl && portraitFailed !== songForCover.imageUrl ? songForCover.imageUrl : "";
  const coverUrl =
    (portraitSource === "artist" && mainArtistUrl) ||
    (portraitSource === "guest1" && guest1Url) ||
    (portraitSource === "guest2" && guest2Url) ||
    (portraitSource === "album" && albumCoverUrl) ||
    songCoverUrl ||
    albumCoverUrl;
  const showingArtistPhoto = portraitSource === "artist" && Boolean(mainArtistUrl && coverUrl === mainArtistUrl);
  const showingGuest1 = portraitSource === "guest1" && Boolean(guest1Url && coverUrl === guest1Url);
  const showingGuest2 = portraitSource === "guest2" && Boolean(guest2Url && coverUrl === guest2Url);
  const showingAlbumCover = portraitSource === "album" && Boolean(albumCoverUrl && coverUrl === albumCoverUrl);
  const shownSongId = portraitSource === "song" ? pinnedTrackId || (songCoverUrl && track ? track.id : "") : "";
  const coverAlt = showingArtistPhoto
    ? album?.artists || "Main artist"
    : showingGuest1
      ? "Guest artist 1"
      : showingGuest2
        ? "Guest artist 2"
        : !showingAlbumCover && songCoverUrl && songForCover
          ? `${songForCover.title}${songForCover.scripture ? ` — ${songForCover.scripture}` : ""}`
          : album
            ? `${album.title} — ${album.artists}`
            : "";

  useEffect(() => {
    setPortraitFailed("");
  }, [track?.id, playing]);

  useEffect(() => {
    if (album) prefetchAlbumImages(album);
  }, [album]);

  function promoteCover(cover: { url: string; alt: string }) {
    setBaseCover(cover);
    setNextCover(null);
    setNextReady(false);
  }

  useEffect(() => {
    if (!coverUrl) return;
    if (!baseCover.url) {
      setBaseCover({ url: coverUrl, alt: coverAlt });
      return;
    }
    if (coverUrl === baseCover.url) {
      if (nextCover) {
        setNextCover(null);
        setNextReady(false);
      }
      return;
    }
    if (coverUrl === nextCover?.url) return;
    setNextReady(false);
    setNextCover({ url: coverUrl, alt: coverAlt });
  }, [coverUrl, coverAlt, baseCover.url, nextCover?.url]);

  useEffect(() => {
    if (!nextReady || !nextCover) return;
    const timer = window.setTimeout(() => promoteCover(nextCover), 1400);
    return () => window.clearTimeout(timer);
  }, [nextReady, nextCover]);

  useEffect(() => {
    albumRef.current = album;
  }, [album]);

  useEffect(() => {
    activeRef.current = active;
  }, [active]);

  playAllRef.current = playAll;
  repeatOneRef.current = repeatOne;

  function leaveAlbumForHome() {
    leaveForHomeRef.current = true;
    // Keep the song playing while the listener looks at other albums.
  }

  function rebuildAudio(time: number, playing: boolean, keepAudible = false) {
    const audio = audioRef.current;
    if (audio && Number.isFinite(audio.currentTime) && audio.currentTime > 0.15) {
      resumeTimeRef.current = audio.currentTime;
    }
    rerouteRef.current = { time, playing, keepAudible };
    releaseOutput(audio);
    audio?.pause();
    remountPlaybackAudio();
    setAudioGen((value) => value + 1);
  }

  /** Bluetooth / output-route change: drop the shared context so we do not reattach to a dead route. */
  function rebuildAudioAfterRouteChange(time: number, playing: boolean) {
    const audio = audioRef.current;
    if (audio && Number.isFinite(audio.currentTime) && audio.currentTime > 0.15) {
      resumeTimeRef.current = audio.currentTime;
    }
    rerouteRef.current = { time, playing, keepAudible: true };
    releaseOutputForRouteChange(audio);
    audio?.pause();
    remountPlaybackAudio();
    setAudioGen((value) => value + 1);
  }

  useEffect(() => {
    setPlaybackSession();
    void dropLegacyAudioCaches();
    const onHide = () => {
      // Albums back already wrote home — do not re-persist this album as still playing.
      if (leaveForHomeRef.current) return;
      rememberPlace();
    };
    const onVisibility = () => {
      if (document.hidden) {
        onHide();
        return;
      }
      const audio = audioRef.current;
      const url = currentUrlRef.current;
      // iOS often keeps the element "playing" while WebAudio is muted/interrupted.
      if (wantPlayingRef.current && audio && url) {
        restoreMobileOutput(audio, userVolRef.current);
        if (audio.paused) {
          void audio
            .play()
            .then(() => setPlaying(true))
            .catch(() => undefined);
        }
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onHide);
    window.addEventListener("freeze", onHide);
    const stopRoute = watchPlaybackRoute(
      () => audioRef.current,
      (snapshot) => {
        rebuildAudioAfterRouteChange(snapshot.time, snapshot.playing || wantPlayingRef.current);
      },
      () => userVolRef.current,
    );
    const stopGuard = startBackgroundPlaybackGuard(
      () => audioRef.current,
      () => wantPlayingRef.current,
      () => userVolRef.current,
    );
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("freeze", onHide);
      stopRoute();
      stopGuard();
      stopRouteSettleRef.current?.();
      stopRouteSettleRef.current = null;
    };
  }, []);

  // Looking at another album must not stop the song. A later song click replaces it.
  useEffect(() => {
    if (currentSongLink()) return;
    const audio = playbackAudioElement();
    const stillPlaying = Boolean(audio && !audio.paused && audio.currentSrc);
    setPlaying(false);
    setActive(null);
    modalOpenRef.current = false;
    setModalOpen(false);
    setPanelIndex(null);
    setEnlargedCover(null);
    setPortraitSource("song");
    setPinnedTrackId(null);
    setLyricsOpen(false);
    setCurrentTime(0);
    setDuration(0);
    if (!stillPlaying) {
      wantPlayingRef.current = false;
      currentUrlRef.current = "";
    }
    restoredRef.current = "";
  }, [slug]);

  useLayoutEffect(() => watchPlaybackAudio((node) => {
    audioRef.current = node;
  }), []);

  function albumOwnsPlayback(audio: HTMLAudioElement | null) {
    const catalog = albumRef.current;
    if (!audio || !catalog) return false;
    return catalog.tracks.some((item) => sameSong(audio, item.audioUrl));
  }

  useEffect(() => {
    const pending = rerouteRef.current;
    audioRef.current = playbackAudioElement();
    const audio = audioRef.current;
    const url = currentUrlRef.current;
    if (!pending || !audio || !url) return;
    rerouteRef.current = null;
    syncPlaybackLoop(audio, repeatOne);
    if (!pending.playing) {
      assignSrc(audio, url, pending.time);
      return;
    }
    wantPlayingRef.current = true;
    void playSong(audio, url, pending.time, true, userVolRef.current, pending.keepAudible)
      .then(() => {
        // Route-change remounts play natively until the next tap; keep element unmuted at user volume.
        restoreMobileOutput(audio, userVolRef.current);
        setPlaying(true);
        acquireWake();
        if (pending.keepAudible) {
          stopRouteSettleRef.current?.();
          stopRouteSettleRef.current = settleRoutePlayback(
            () => audioRef.current,
            () => wantPlayingRef.current,
            () => userVolRef.current,
          );
        }
      })
      .catch(() => {
        wantPlayingRef.current = false;
        setPlaying(false);
        markPhonePlayFailed();
      });
  }, [audioGen]);

  useEffect(() => {
    if (!album) return;
    const fromHash = () => {
      const querySong = currentSongLink()?.track || "";
      const hash = querySong || decodeURIComponent(location.hash.replace(/^#/, ""));
      if (!shouldOpenAddressedSong(querySong, hash, persistedSessionRestoreAllowed(), isNavigationReload())) return;
      const catalog = albumRef.current || album;
      const index = catalog.tracks.findIndex((item) => item.slug === hash || item.key === hash);
      if (index < 0) return;
      if (!shouldApplyHashRestore(activeRef.current, Boolean(currentUrlRef.current))) return;
      openAt(index, false);
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, [album]);

  async function acquireWake() {
    try {
      if ("wakeLock" in navigator) {
        wakeRef.current = await navigator.wakeLock.request("screen");
      }
    } catch {
      /* ignore */
    }
  }

  function releaseWake() {
    wakeRef.current?.release().catch(() => undefined);
    wakeRef.current = null;
  }

  function markPhonePlayFailed() {
    if (!isMobilePlayback()) return;
    setPhoneRestartNote(true);
  }

  function startPlay(keepAudible = false) {
    const audio = audioRef.current;
    const url = currentUrlRef.current;
    if (!audio || !url) return Promise.resolve();
    if (keepAudible) {
      // After `ended` there is no tap. Keep the live MediaElementSource — releasing it on this
      // element cannot reattach (once per element) and auto-advance stays silent.
      wantPlayingRef.current = true;
      const force = Boolean(audio.src) && (pipelineIsDead(audio) || !sameSong(audio, url));
      return playSong(audio, url, 0, force, userVolRef.current, true);
    }
    if (shouldRebuildOutput(audio, url)) {
      wantPlayingRef.current = true;
      rebuildAudio(0, true, true);
      return Promise.resolve();
    }
    unlockAudio(audio);
    wantPlayingRef.current = true;
    const force = Boolean(audio.src) && pipelineIsDead(audio);
    return playSong(audio, url, 0, force, userVolRef.current, false);
  }

  function warm() {
    unlockAudio(audioRef.current);
  }

  function load(index: number, autoplay: boolean, keepAudible = false) {
    const catalog = albumRef.current;
    const next = catalog?.tracks[index];
    const audio = audioRef.current;
    if (!next || !audio) return;
    currentUrlRef.current = next.audioUrl;
    resumeTimeRef.current = 0;
    syncPlaybackLoop(audio, repeatOneRef.current);
    setEnlargedCover(null);
    if (autoplay) {
      void startPlay(keepAudible).then(() => {
        setPlaying(true);
        window.setTimeout(() => acquireWake(), 400);
      }).catch(() => {
        setPlaying(false);
        markPhonePlayFailed();
      });
    } else {
      assignSrc(audio, next.audioUrl);
    }
    window.setTimeout(() => {
      rememberOpenSong(next.slug);
    }, 250);
  }

  function showPlayingCover() {
    setPortraitSource("song");
    setPinnedTrackId(null);
    setEnlargedCover(null);
  }

  function showPortrait(source: "song" | "album" | "artist" | "guest1" | "guest2", trackId?: string) {
    setEnlargedCover(null);
    if (source === "song") {
      setPinnedTrackId(trackId || null);
      setPortraitSource("song");
      return;
    }
    setPinnedTrackId(null);
    setPortraitSource((current) => (current === source ? "song" : source));
  }

  function playAt(index: number, autoplay: boolean, keepAudible = false) {
    showIntroduction();
    showPlayingCover();
    load(index, autoplay, keepAudible);
    setActive(index);
    if (modalOpenRef.current) setPanelIndex(index);
  }

  useEffect(() => {
    if (!album || restoredRef.current === slug) return;
    restoredRef.current = slug;
    if (currentSongLink()) {
      writeLastPlace({ path: "/" });
      return;
    }
    if (!persistedSessionRestoreAllowed()) {
      writeLastPlace({ path: `/${slug}` });
      return;
    }
    if (location.hash) {
      writeLastPlace({ path: `/${slug}` });
      return;
    }
    const place = readLastPlace();
    if (!place?.path.startsWith(`/${slug}`) || !place.trackId) {
      writeLastPlace({ path: `/${slug}` });
      return;
    }
    const index = album.tracks.findIndex((item) => item.id === place.trackId);
    if (index < 0) {
      writeLastPlace({ path: `/${slug}` });
      return;
    }
    const resume = place.time || 0;
    playAt(index, false);
    resumeTimeRef.current = resume;
    const audio = audioRef.current;
    const url = album.tracks[index]?.audioUrl;
    if (audio && url && resume > 0.15) assignSrc(audio, url, resume);
    writeLastPlace({
      path: `/${slug}`,
      playing: false,
      trackId: place.trackId,
      time: resume,
    });
  }, [album, slug]);

  function showIntroduction() {
    setSheetOffset(0);
    setLyricsOpen(false);
  }

  function openAt(index: number, autoplay: boolean) {
    // Intro / Bible verses stay visible unless the user opens Sing Along.
    // Opening or playing a song again always brings the intro back.
    showIntroduction();
    const sameFile = active === index && currentUrlRef.current === albumRef.current?.tracks[index]?.audioUrl;
    const sameSong = Boolean(currentUrlRef.current) && sameFile;
    if (!sameSong) playAt(index, autoplay);
    else showPlayingCover();
    modalOpenRef.current = true;
    setModalOpen(true);
    setPanelIndex(index);
    if (sameSong) {
      const next = albumRef.current?.tracks[index];
      if (next) {
        window.setTimeout(() => {
          rememberOpenSong(next.slug);
        }, 250);
      }
    }
  }

  function songIsPlaying() {
    const audio = audioRef.current || playbackAudioElement();
    return Boolean(playing || (audio && !audio.paused && currentUrlRef.current));
  }

  function openInfo(index: number) {
    const next = albumRef.current?.tracks[index];
    if (!next) return;
    if (!songIsPlaying()) {
      openAt(index, false);
      return;
    }
    // Keep the song that is already playing. Only the lyrics panel changes.
    showIntroduction();
    modalOpenRef.current = true;
    setModalOpen(true);
    setPanelIndex(index);
    showPortrait("song", next.id);
    window.setTimeout(() => {
      rememberOpenSong(next.slug);
    }, 250);
  }

  function rememberOpenSong(trackSlug: string) {
    const linked = currentSongLink();
    if (linked) {
      history.replaceState(null, "", songSharePath(linked.album, trackSlug));
      return;
    }
    history.replaceState(null, "", `#${trackSlug}`);
  }

  function closeModal() {
    setEnlargedCover(null);
    setLyricsOpen(false);
    modalOpenRef.current = false;
    setModalOpen(false);
    setPanelIndex(null);
    if (openedFromSongLink) {
      leaveForHomeRef.current = true;
      wantPlayingRef.current = false;
      const audio = audioRef.current;
      if (audio && !audio.paused) audio.pause();
      writeLastPlace({ path: "/" });
      setLocation("/", { replace: true });
      return;
    }
    history.replaceState(null, "", location.pathname + location.search);
  }

  function navigate(delta: number) {
    if (!album) return;
    const base = modalOpenRef.current && panelIndex !== null ? panelIndex : active;
    if (base === null) return;
    const next = (base + delta + album.tracks.length) % album.tracks.length;
    openAt(next, true);
  }

  function lyricPlayhead(): number {
    const audio = audioRef.current;
    if (!audio) return 0;
    const media = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
    const clock = lyricsClock.current;
    const now = performance.now();
    if (audio.paused) {
      clock.media = media;
      clock.stamp = now;
      return media;
    }
    if (!clock.stamp) {
      clock.media = media;
      clock.stamp = now;
      return media;
    }
    const estimated = clock.media + (now - clock.stamp) / 1000;
    if (Math.abs(media - estimated) > 0.6) {
      clock.media = media;
      clock.stamp = now;
      return media;
    }
    return estimated;
  }

  function syncLyricPad() {
    const view = lyricsRef.current;
    const trackEl = lyricsTrackRef.current;
    if (!view || !trackEl) return;
    const pad = trackEl.querySelector(".lyrics-scroll-pad") as HTMLElement | null;
    if (!pad) return;
    const next = `${lyricPadPixels(view.clientHeight)}px`;
    if (pad.style.height !== next) pad.style.height = next;
  }

  function lyricMaxScroll(): number {
    const view = lyricsRef.current;
    const trackEl = lyricsTrackRef.current;
    if (!view || !trackEl) return 0;
    return lyricMaxTravel(view.clientHeight, trackEl.scrollHeight);
  }

  function lyricNaturalScroll(): number {
    const audio = audioRef.current;
    const length = songLengthSeconds(audio?.duration ?? 0) || songLengthSeconds(duration);
    return lyricScrollAt(lyricPlayhead(), length, lyricMaxScroll());
  }

  function applyLyricY(y: number) {
    const max = lyricMaxScroll();
    const next = Math.max(0, Math.min(max, y));
    lyricsClock.current.displayed = next;
    if (lyricsTrackRef.current) {
      lyricsTrackRef.current.style.transform = `translate3d(0, ${-next}px, 0)`;
    }
  }

  function resetLyricFollow() {
    lyricsDrag.current.offset = 0;
    lyricsDrag.current.follow = true;
    lyricsDrag.current.holding = false;
    lyricsClock.current.media = 0;
    lyricsClock.current.stamp = 0;
    lyricsClock.current.displayed = 0;
    applyLyricY(0);
  }

  function setSheetOffset(y: number) {
    sheetPull.current.y = Math.max(0, y);
    if (lyricsSheetRef.current) {
      lyricsSheetRef.current.style.transform = sheetPull.current.y
        ? `translateY(${sheetPull.current.y}px)`
        : "";
    }
  }

  function openLyricsSheet() {
    setSheetOffset(0);
    resetLyricFollow();
    setLyricsOpen(true);
  }

  function closeLyricsSheet() {
    setSheetOffset(0);
    setLyricsOpen(false);
  }

  useEffect(() => {
    setSheetOffset(0);
    resetLyricFollow();
    setLyricsOpen(false);
  }, [track?.id]);

  useEffect(() => {
    if (!track || !lyricsOpen) return;
    const el = lyricsRef.current;
    if (!el) return;
    const blockBounce = (event: TouchEvent) => event.preventDefault();
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      lyricsDrag.current.offset += event.deltaY;
    };
    el.addEventListener("touchmove", blockBounce, { passive: false });
    el.addEventListener("wheel", onWheel, { passive: false });
    lyricsClock.current.lastTick = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const drag = lyricsDrag.current;
      lyricsClock.current.lastTick = now;
      syncLyricPad();
      if (!drag.holding && drag.follow) {
        applyLyricY(lyricNaturalScroll() + drag.offset);
      }
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(raf);
      el.removeEventListener("touchmove", blockBounce);
      el.removeEventListener("wheel", onWheel);
    };
  }, [track, lyricsOpen]);

  function onLyricsPointerDown(event: PointerEvent<HTMLDivElement>) {
    const el = lyricsRef.current;
    if (!el) return;
    const drag = lyricsDrag.current;
    drag.holding = true;
    drag.follow = false;
    drag.originY = event.clientY;
    drag.grabY = lyricsClock.current.displayed;
    drag.moved = false;
    el.setPointerCapture(event.pointerId);
  }

  function onLyricsPointerMove(event: PointerEvent<HTMLDivElement>) {
    const drag = lyricsDrag.current;
    if (!drag.holding) return;
    const travel = drag.originY - event.clientY;
    if (Math.abs(travel) > 6) drag.moved = true;
    applyLyricY(drag.grabY + travel);
    event.preventDefault();
  }

  function onLyricsPointerUp(event: PointerEvent<HTMLDivElement>) {
    const drag = lyricsDrag.current;
    if (!drag.holding) return;
    const el = lyricsRef.current;
    drag.holding = false;
    if (el) {
      try {
        el.releasePointerCapture(event.pointerId);
      } catch {
        /* already released */
      }
      drag.offset = drag.moved ? lyricsClock.current.displayed - lyricNaturalScroll() : 0;
    }
    drag.follow = true;
  }

  function onSheetHandleDown(event: PointerEvent<HTMLButtonElement>) {
    event.stopPropagation();
    const pull = sheetPull.current;
    pull.dragging = true;
    pull.startY = event.clientY;
    pull.y = 0;
    pull.moved = false;
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onSheetHandleMove(event: PointerEvent<HTMLButtonElement>) {
    const pull = sheetPull.current;
    if (!pull.dragging) return;
    const y = event.clientY - pull.startY;
    if (Math.abs(y) > 6) pull.moved = true;
    setSheetOffset(y);
    event.preventDefault();
  }

  function onSheetHandleUp(event: PointerEvent<HTMLButtonElement>) {
    const pull = sheetPull.current;
    if (!pull.dragging) return;
    pull.dragging = false;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      /* already released */
    }
    const threshold = Math.max(80, (lyricsSheetRef.current?.clientHeight || 240) * 0.22);
    if (!pull.moved || pull.y > threshold) closeLyricsSheet();
    else setSheetOffset(0);
  }

  function restartSong() {
    const audio = audioRef.current;
    if (!audio) return;
    showIntroduction();
    audio.currentTime = START_OFFSET;
    setCurrentTime(0);
    resetLyricFollow();
  }

  function togglePlayAll() {
    const next = !playAll;
    setPlayAll(next);
    playAllRef.current = next;
    if (!next || !album?.tracks.length) return;
    setRepeatOne(false);
    repeatOneRef.current = false;
    syncPlaybackLoop(audioRef.current, false);
    if (playing) return;
    const index = active ?? 0;
    if (active === index && currentUrlRef.current) {
      openAt(index, false);
      togglePlay();
      return;
    }
    openAt(index, true);
  }

  function toggleRepeatOne() {
    setRepeatOne((on) => {
      const next = !on;
      if (next) setPlayAll(false);
      return next;
    });
  }

  function togglePlay() {
    const audio = audioRef.current;
    const url = currentUrlRef.current;
    if (!audio || !url) return;
    if (audio.paused) {
      const resumeTime = audio.currentTime > 0.15 ? audio.currentTime : resumeTimeRef.current;
      if (outputGraphIsStale(audio)) {
        rebuildAudio(resumeTime, true);
        return;
      }
      restoreMobileOutput(audio, userVolRef.current);
      const fromStart = resumeTime < 0.2;
      wantPlayingRef.current = true;
      const play = fromStart
        ? startPlay()
        : pipelineIsDead(audio)
          ? playSong(audio, url, resumeTime, true, userVolRef.current)
          : audio.play().then(() => undefined);
      void play.then(() => {
        setPlaying(true);
        acquireWake();
      }).catch(() => {
        markPhonePlayFailed();
      });
    } else {
      wantPlayingRef.current = false;
      rememberTime();
      // Stay on this element. Rebuilding here plays from an effect, after the tap, so the
      // song jumps and then stops once iOS has dropped the gesture.
      audio.pause();
      setPlaying(false);
      releaseWake();
    }
  }

  useEffect(() => {
    repeatOneRef.current = repeatOne;
    syncPlaybackLoop(audioRef.current || playbackAudioElement(), repeatOne);
  }, [repeatOne, audioGen]);

  useEffect(() => {
    const audio = playbackAudioElement();
    if (!album || !audio || audio.paused || !albumOwnsPlayback(audio)) return;
    const index = album.tracks.findIndex((item) => sameSong(audio, item.audioUrl));
    if (index < 0) return;
    currentUrlRef.current = album.tracks[index].audioUrl;
    wantPlayingRef.current = true;
    setActive(index);
    setPlaying(true);
  }, [album]);

  function onEnded() {
    const audio = audioRef.current;
    const catalogSeconds = parseDurationLabel(albumRef.current?.tracks[activeRef.current ?? -1]?.durationLabel);
    const known = trustedSongDuration(audio?.duration || duration, catalogSeconds);
    if (audio && isPrematureTrackEnd(audio.currentTime, known)) {
      // A stub `ended` about a second in is not the end of the song. play() here is
      // outside the tap, so iOS starts the file again and then drops it.
      markPhonePlayFailed();
      return;
    }
    if (repeatOneRef.current) return;
    const catalog = albumRef.current;
    const index = activeRef.current;
    if (!catalog || index === null) return;
    const next = indexAfterTrackEnd(index, catalog.tracks.length, playAllRef.current);
    if (next === null) {
      wantPlayingRef.current = false;
      setPlaying(false);
      releaseWake();
      return;
    }
    playAt(next, true, true);
  }

  function seek(event: MouseEvent<HTMLDivElement>) {
    if (panelIndex !== null && active !== null && panelIndex !== active) return;
    const audio = audioRef.current;
    if (!audio || !duration) return;
    const rect = event.currentTarget.getBoundingClientRect();
    audio.currentTime = ((event.clientX - rect.left) / rect.width) * duration;
  }

  const playbackHandlers = useRef({ onEnded, markPhonePlayFailed });
  playbackHandlers.current = { onEnded, markPhonePlayFailed };

  useEffect(() => {
    let detach = () => {};
    const stop = watchPlaybackAudio((audio) => {
      detach();
      if (!audio) {
        detach = () => {};
        return;
      }
      const onTimeUpdate = () => {
        if (!albumOwnsPlayback(audio)) return;
        const time = audio.currentTime;
        setCurrentTime(time);
        if (time > 0.15) resumeTimeRef.current = time;
        if (!audio.paused) setPlaying(true);
        if (time > 2) setPhoneRestartNote(false);
      };
      const onDurationChange = () => {
        if (!albumOwnsPlayback(audio)) return;
        const seconds = audio.duration || 0;
        setDuration(seconds);
        const catalog = albumRef.current;
        const index = activeRef.current;
        const item = catalog && index !== null ? catalog.tracks[index] : null;
        if (item && seconds) setDurations((prev) => ({ ...prev, [item.id]: formatTime(seconds) }));
      };
      const onEndedEvent = () => {
        if (!albumOwnsPlayback(audio)) return;
        playbackHandlers.current.onEnded();
      };
      const onError = () => {
        if (!albumOwnsPlayback(audio)) return;
        playbackHandlers.current.markPhonePlayFailed();
      };
      const onPlay = () => {
        if (!albumOwnsPlayback(audio)) return;
        setPlaying(true);
      };
      const onPause = () => {
        // Do not play() from here. That second start is what a phone plays, then kills.
        // A pause event while the element is still running must not hide the song.
        if (!audio.paused) return;
        if (!albumOwnsPlayback(audio)) return;
        setPlaying(false);
      };
      audio.addEventListener("timeupdate", onTimeUpdate);
      audio.addEventListener("durationchange", onDurationChange);
      audio.addEventListener("ended", onEndedEvent);
      audio.addEventListener("error", onError);
      audio.addEventListener("play", onPlay);
      audio.addEventListener("pause", onPause);
      detach = () => {
        audio.removeEventListener("timeupdate", onTimeUpdate);
        audio.removeEventListener("durationchange", onDurationChange);
        audio.removeEventListener("ended", onEndedEvent);
        audio.removeEventListener("error", onError);
        audio.removeEventListener("play", onPlay);
        audio.removeEventListener("pause", onPause);
      };
    });
    return () => {
      detach();
      stop();
    };
  }, []);

  return (
    <>
      {!openedFromSongLink && error ? (
        <main className="home"><AdminLoginLink /><AlbumsBack onLeave={leaveAlbumForHome} /><p className="error">{error}</p></main>
      ) : !album ? (
        openedFromSongLink ? (
          <div className="share-stage">
            <HomeAlbums embedded />
            <div className="modal open" role="dialog" aria-modal="true" aria-label="Song" onClick={closeModal}>
              <div className="modal-card share-song-loading" onClick={(event) => event.stopPropagation()}>
                <button type="button" className="btn-close" onClick={closeModal} aria-label="Close">
                  <IconClose />
                </button>
                <p>{error || "Loading…"}</p>
              </div>
            </div>
          </div>
        ) : (
          <main className="home"><AdminLoginLink /><AlbumsBack onLeave={leaveAlbumForHome} /><p>Loading…</p></main>
        )
      ) : (
    <div className={openedFromSongLink ? "share-stage" : `layout${modalOpen ? " player-open" : ""}`}>
      {openedFromSongLink ? <HomeAlbums embedded /> : null}
      {openedFromSongLink ? null : (
      <>
      <AdminLoginLink />
      <aside className={`portrait-panel${backgroundUrl ? " has-bg" : ""}${enlargedCover === "portrait" ? " cover-enlarged" : ""}`}>
        <div
          className="portrait-stage"
          style={backgroundUrl ? { backgroundImage: `url("${backgroundUrl}")` } : undefined}
        >
          {backgroundUrl ? (
            <img className="portrait-bg" src={backgroundUrl} alt="" decoding="sync" fetchPriority="high" />
          ) : null}
          {setup.logoUrl && enlargedCover !== "portrait" ? (
            <img className="portrait-logo" src={setup.logoUrl} alt={setup.appName || "Spodazo Music"} />
          ) : null}
          {baseCover.url ? (
            <button
              type="button"
              className={`portrait-cover${enlargedCover === "portrait" ? " enlarged" : ""}`}
              aria-label={
                enlargedCover === "portrait"
                  ? `Shrink ${showingAlbumCover ? album.title : track?.title || album.title} cover`
                  : `Enlarge ${showingAlbumCover ? album.title : track?.title || album.title} cover`
              }
              onClick={() => setEnlargedCover((cur) => (cur === "portrait" ? null : "portrait"))}
            >
              <span className="cover-sizer" aria-hidden="true" />
              <CoverLayers
                imgClass="portrait-img"
                base={baseCover}
                next={nextCover}
                nextReady={nextReady}
                onIncomingLoad={() => setNextReady(true)}
                onIncomingError={() => {
                  if (!nextCover) return;
                  setPortraitFailed(nextCover.url);
                  setNextCover(null);
                  setNextReady(false);
                }}
                onIncomingFaded={() => {
                  if (nextCover) promoteCover(nextCover);
                }}
                onBaseError={() => {
                  if (baseCover.url) setPortraitFailed(baseCover.url);
                }}
              />
            </button>
          ) : null}
        </div>
        <AlbumsBack className="albums-back-on-art" onLeave={leaveAlbumForHome} />
      </aside>
      <section className="track-panel">
        <div className="album-head">
          <div className="album-head-nav">
            <AlbumsBack onLeave={leaveAlbumForHome} />
            <Link href="/playlists" className="playlist-jump">Playlists</Link>
          </div>
          <div className="album-title-box">
            <div className="album-title-top">
              {albumCoverUrl ? (
                <button
                  type="button"
                  className={`art-chip${showingAlbumCover ? " on" : ""}`}
                  title={showingAlbumCover ? "Show song cover" : "Show album cover"}
                  aria-label={showingAlbumCover ? "Show song cover" : "Show album cover"}
                  aria-pressed={showingAlbumCover}
                  onClick={() => showPortrait("album")}
                >
                  <img
                    className={imageIsHot(albumCoverThumb) ? "is-hot" : undefined}
                    src={albumCoverThumb}
                    alt=""
                    decoding="sync"
                    fetchPriority="high"
                    ref={(img) => revealLoadedImage(img, albumCoverThumb)}
                    onLoad={(event) => revealLoadedImage(event.currentTarget, albumCoverThumb)}
                  />
                  <ZoomGlass />
                </button>
              ) : null}
              <h1 className="alb-name2">{album.title}</h1>
            </div>
            {mainArtistUrl || guest1Url || guest2Url ? (
              <div className="album-art-row">
                {mainArtistUrl ? (
                  <button
                    type="button"
                    className={`art-chip${showingArtistPhoto ? " on" : ""}`}
                    aria-label={
                      showingArtistPhoto
                        ? `Show song cover instead of ${album.artists || "the main artist"}`
                        : `Show photo of ${album.artists || "the main artist"}`
                    }
                    aria-pressed={showingArtistPhoto}
                    onClick={() => showPortrait("artist")}
                  >
                    <img
                      className={imageIsHot(mainArtistThumb) ? "is-hot" : undefined}
                      src={mainArtistThumb}
                      alt={album.artists || "Main artist"}
                      fetchPriority="high"
                      decoding="sync"
                      ref={(img) => revealLoadedImage(img, mainArtistThumb)}
                      onLoad={(event) => revealLoadedImage(event.currentTarget, mainArtistThumb)}
                    />
                    <ZoomGlass />
                    <span className="art-note">Main Artists</span>
                  </button>
                ) : null}
                {guest1Url ? (
                  <button
                    type="button"
                    className={`art-chip${showingGuest1 ? " on" : ""}`}
                    aria-label={showingGuest1 ? "Show song cover instead of guest artist 1" : "Show guest artist 1"}
                    aria-pressed={showingGuest1}
                    onClick={() => showPortrait("guest1")}
                  >
                    <img
                      className={imageIsHot(guest1Thumb) ? "is-hot" : undefined}
                      src={guest1Thumb}
                      alt="Guest artist 1"
                      decoding="sync"
                      ref={(img) => revealLoadedImage(img, guest1Thumb)}
                      onLoad={(event) => revealLoadedImage(event.currentTarget, guest1Thumb)}
                    />
                    <ZoomGlass />
                    <span className="art-note">Guest Artist</span>
                  </button>
                ) : null}
                {guest2Url ? (
                  <button
                    type="button"
                    className={`art-chip${showingGuest2 ? " on" : ""}`}
                    aria-label={showingGuest2 ? "Show song cover instead of guest artist 2" : "Show guest artist 2"}
                    aria-pressed={showingGuest2}
                    onClick={() => showPortrait("guest2")}
                  >
                    <img
                      className={imageIsHot(guest2Thumb) ? "is-hot" : undefined}
                      src={guest2Thumb}
                      alt="Guest artist 2"
                      decoding="sync"
                      ref={(img) => revealLoadedImage(img, guest2Thumb)}
                      onLoad={(event) => revealLoadedImage(event.currentTarget, guest2Thumb)}
                    />
                    <ZoomGlass />
                    <span className="art-note">Guest Artist</span>
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
          <p className="alb-tag">{album.tagline}</p>
          {creditLine(album.artists, album.credits) ? (
            <p className="alb-credit">{creditLine(album.artists, album.credits)}</p>
          ) : null}
        </div>
        <div className="album-hero">
          <div className="album-stats">
            <span className="song-count">{album.tracks.length} Songs</span>
            {listeningTime ? (
              <span className="listening-time">
                Total Listening Time
                <span>{listeningTime}</span>
              </span>
            ) : null}
          </div>
          <div className="hero-play">
            <button
              type="button"
              className={`btn-play-all${playAll ? " on" : ""}`}
              aria-pressed={playAll}
              title={playAll ? "Play All on — click to play only this song" : "Play All"}
              onPointerDown={() => warm()}
              onClick={togglePlayAll}
            >
              <IconPlay />
              Play All
            </button>
            <span className="share-album">
              <button
                type="button"
                className="btn-share-album"
                onClick={() => {
                  const url = albumShareUrl(window.location.origin, album.slug);
                  void copyText(url).then((ok) => {
                    if (!ok) return;
                    setAlbumLinkCopied(true);
                    window.setTimeout(() => setAlbumLinkCopied(false), 2000);
                  });
                }}
              >
                Share Album
              </button>
              {albumLinkCopied ? <span className="share-album-pop" role="status">Link copied</span> : null}
            </span>
          </div>
          {phoneRestartNote ? (
            <p className="phone-restart-note" role="status">
              If this keeps happening, restart your phone once.
            </p>
          ) : null}
        </div>
        <div className="tracks">
          {album.tracks.map((item, index) => (
            <TrackRow
              key={item.id}
              track={item}
              albumSlug={album.slug}
              albumTitle={album.title}
              albumHidden={album.hidden}
              index={index}
              durationLabel={durations[item.id] || item.durationLabel}
              active={active === index}
              isPlaying={active === index && playing}
              repeatOneOn={active === index && repeatOne}
              infoOpen={modalOpen && (panelIndex ?? active) === index}
              coverOn={shownSongId === item.id}
              onShowCover={item.imageUrl ? () => showPortrait("song", item.id) : undefined}
              onWarm={() => warm()}
              onOpen={() => openInfo(index)}
              onSelect={() => {
                if (!modalOpen) return;
                setPanelIndex(index);
                showPortrait("song", item.id);
              }}
              onPlayPause={() => {
                if (active === index && currentUrlRef.current && playing) {
                  showPlayingCover();
                  togglePlay();
                  return;
                }
                if (active === index && currentUrlRef.current) {
                  openAt(index, false);
                  togglePlay();
                  return;
                }
                openAt(index, true);
              }}
              onToggleRepeat={() => {
                if (active === index) {
                  toggleRepeatOne();
                  return;
                }
                setRepeatOne(true);
                setPlayAll(false);
                playAt(index, true);
              }}
              onPlayAgain={() => {
                if (active === index && currentUrlRef.current) {
                  restartSong();
                  if (audioRef.current?.paused) togglePlay();
                  return;
                }
                playAt(index, true);
              }}
            />
          ))}
        </div>
        <footer className="site-footer">
          <CopyrightLines text={album.copyright || DEFAULT_PLAYER_SETUP.copyright} />
          <SdgFooter imageUrl={setup.footerImageUrl} />
        </footer>
      </section>
      </>
      )}

      {openedFromSongLink && !(panelSong && modalOpen) ? (
        <div className="modal open" role="dialog" aria-modal="true" aria-label="Song" onClick={closeModal}>
          <div className="modal-card share-song-loading" onClick={(event) => event.stopPropagation()}>
            <button type="button" className="btn-close" onClick={closeModal} aria-label="Close">
              <IconClose />
            </button>
            <p>Loading…</p>
          </div>
        </div>
      ) : null}
      {panelSong && modalOpen ? (
        <div
          className="modal open"
          role="dialog"
          aria-modal="true"
          aria-label={panelSong.title}
          onClick={openedFromSongLink ? closeModal : undefined}
        >
          <div
            className={`modal-card${enlargedCover === `player:${panelSong.id}` ? " cover-enlarged" : ""}`}
            onClick={openedFromSongLink ? (event) => event.stopPropagation() : undefined}
          >
            <div className="modal-head">
              <div className={`m-art${backgroundUrl ? " has-bg" : ""}`}>
                {backgroundUrl ? (
                  <img className="m-art-bg" src={backgroundUrl} alt="" decoding="sync" fetchPriority="high" />
                ) : null}
                {baseCover.url ? (
                  <button
                    type="button"
                    className={`m-cover${enlargedCover === `player:${panelSong.id}` ? " enlarged" : ""}`}
                    aria-label={enlargedCover === `player:${panelSong.id}` ? `Shrink ${panelSong.title} cover` : `Enlarge ${panelSong.title} cover`}
                    onClick={() => setEnlargedCover((cur) => (cur === `player:${panelSong.id}` ? null : `player:${panelSong.id}`))}
                  >
                    <span className="cover-sizer" aria-hidden="true" />
                    <CoverLayers
                      imgClass="m-cover-layer"
                      base={baseCover}
                      next={nextCover}
                      nextReady={nextReady}
                      onIncomingLoad={() => setNextReady(true)}
                      onIncomingError={() => {
                        if (!nextCover) return;
                        setPortraitFailed(nextCover.url);
                        setNextCover(null);
                        setNextReady(false);
                      }}
                      onIncomingFaded={() => {
                        if (nextCover) promoteCover(nextCover);
                      }}
                      onBaseError={() => {
                        if (baseCover.url) setPortraitFailed(baseCover.url);
                      }}
                    />
                  </button>
                ) : (
                  <div className="m-cover">
                    <span className="cover-sizer" aria-hidden="true" />
                  </div>
                )}
              </div>
              <div className="song-nav">
                <button
                  type="button"
                  className="albums-back songs-back"
                  onClick={closeModal}
                  aria-label={openedFromSongLink ? "Close and show albums" : "Back to songs"}
                >
                  <IconBack />
                  {openedFromSongLink ? "Albums" : "Songs"}
                </button>
                <button
                  type="button"
                  className={`btn-play-all song-nav-play-all${playAll ? " on" : ""}`}
                  aria-pressed={playAll}
                  title={playAll ? "Play All on — click to play only this song" : "Play All"}
                  onPointerDown={() => warm()}
                  onClick={togglePlayAll}
                >
                  <IconPlay />
                  Play All
                </button>
              </div>
            </div>
            <div className="transport">
              <div className="progress-wrap">
                <span className="time">{formatTime(panelIndex === null || panelIndex === active ? currentTime : 0)}</span>
                <div className="prog-bar" onClick={seek}>
                  <div
                    className="prog-fill"
                    style={{
                      width:
                        panelIndex === null || panelIndex === active
                          ? duration
                            ? `${(currentTime / duration) * 100}%`
                            : "0%"
                          : "0%",
                    }}
                  />
                </div>
                <span className="time">
                  {formatTime(
                    panelIndex === null || panelIndex === active
                      ? duration
                      : parseDurationLabel(durations[panelSong.id] || panelSong.durationLabel),
                  )}
                </span>
              </div>
              {phoneRestartNote ? (
                <p className="phone-restart-note" role="status">
                  If this keeps happening, restart your phone once.
                </p>
              ) : null}
              <div className="controls">
                <button
                  className="ctrl"
                  onClick={() => {
                    if (panelIndex !== null && panelIndex !== active) return;
                    restartSong();
                  }}
                  title="Back to beginning"
                  aria-label="Back to beginning"
                >
                  <IconRestart />
                </button>
                <button className="ctrl" onClick={() => navigate(-1)} title="Previous" aria-label="Previous">
                  <IconPrev />
                </button>
                <button className="btn-play-modal" onClick={() => {
                  if (panelIndex !== null && panelIndex !== active) {
                    playAt(panelIndex, true);
                    return;
                  }
                  togglePlay();
                }} title="Play / Pause" aria-label={playing && (panelIndex === null || panelIndex === active) ? "Pause" : "Play"}>
                  {playing && (panelIndex === null || panelIndex === active) ? <IconPause /> : <IconPlay />}
                </button>
                <button className="ctrl" onClick={() => navigate(1)} title="Next" aria-label="Next">
                  <IconNext />
                </button>
                <button
                  className={`ctrl repeat-one${repeatOne ? " on" : ""}`}
                  onClick={toggleRepeatOne}
                  title={repeatOne ? "Repeat song on — click to turn off" : "Repeat song"}
                  aria-pressed={repeatOne}
                  aria-label="Repeat song"
                >
                  <IconRepeatOne />
                </button>
              </div>
            </div>
            {isMobilePlayback() ? null : (
            <div className="vol-wrap">
              <IconVolume />
              <input
                className="vol-slider"
                type="range"
                min="0"
                max="1"
                step="0.02"
                defaultValue="0.85"
                aria-label="Volume"
                onPointerDown={(event) => event.stopPropagation()}
                onInput={(event) => {
                  const volume = Number(event.currentTarget.value);
                  if (!Number.isFinite(volume)) return;
                  userVolRef.current = volume;
                  restoreMobileOutput(audioRef.current, volume);
                }}
              />
            </div>
            )}
            <div className="m-meta">
              <div className="m-title-row">
                <div className="m-title-stack">
                  <div className="m-title">{panelSong.title}</div>
                  {panelSong.scripture ? <div className="m-subtitle">{panelSong.scripture}</div> : null}
                  {panelSong.vocals ? <div className="m-vocals">{panelSong.vocals}</div> : null}
                </div>
                <button className="btn-close" onClick={closeModal} title="Close" aria-label="Close">
                  <IconClose />
                </button>
              </div>
            </div>
            {trackHasLyrics(panelSong) && !lyricsOpen ? (
              <button type="button" className="sing-along-btn" onClick={openLyricsSheet}>
                SING ALONG...
              </button>
            ) : null}
            <div className={`lyrics-dock${lyricsOpen && trackHasLyrics(panelSong) ? " has-sheet" : ""}`}>
              <div className="lyrics-section lyrics-static">
                {introduction ? (
                  <div className="introduction-text">
                    <LinkedText text={introduction} />
                  </div>
                ) : null}
                {panelSong.lyrics.trim() || !panelSong.instrumental ? (
                  <>
                    <div className="lyrics-label">Lyrics</div>
                    <LyricsText text={panelSong.lyrics || (panelSong.instrumental ? "" : "Lyrics can be added in Admin.")} />
                  </>
                ) : null}
              </div>
              {lyricsOpen && trackHasLyrics(panelSong) ? (
                <div className="lyrics-sheet" ref={lyricsSheetRef}>
                  <button
                    type="button"
                    className="lyrics-handle"
                    title="Drag down to close"
                    aria-label="Drag down to close lyrics"
                    onPointerDown={onSheetHandleDown}
                    onPointerMove={onSheetHandleMove}
                    onPointerUp={onSheetHandleUp}
                    onPointerCancel={onSheetHandleUp}
                  >
                    <IconChevronDown />
                  </button>
                  <div
                    className="lyrics-section lyrics-scroll"
                    ref={lyricsRef}
                    onPointerDown={onLyricsPointerDown}
                    onPointerMove={onLyricsPointerMove}
                    onPointerUp={onLyricsPointerUp}
                    onPointerCancel={onLyricsPointerUp}
                  >
                    <div className="lyrics-scroll-track" ref={lyricsTrackRef}>
                      {panelSong.lyrics.trim() || !panelSong.instrumental ? (
                        <>
                          <div className="lyrics-label">Lyrics</div>
                          <LyricsText text={panelSong.lyrics || (panelSong.instrumental ? "" : "Lyrics can be added in Admin.")} />
                        </>
                      ) : null}
                      <div className="lyrics-scroll-pad" aria-hidden="true" />
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
            <footer className="site-footer player-footer">
              <CopyrightLines text={album.copyright || DEFAULT_PLAYER_SETUP.copyright} />
              <SdgFooter imageUrl={setup.footerImageUrl} />
            </footer>
          </div>
        </div>
      ) : null}

    </div>
      )}
    </>
  );
}

function PlayingBars() {
  return (
    <span className="t-eq" aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

function ZoomGlass() {
  return (
    <span className="zoom-glass" aria-hidden="true">
      <svg viewBox="0 0 24 24">
        <circle cx="10.5" cy="10.5" r="6.25" fill="none" stroke="currentColor" strokeWidth="2" />
        <path d="M15.2 15.2 L20.5 20.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
    </span>
  );
}

function TrackRow({
  track,
  albumSlug,
  albumTitle,
  albumHidden,
  index,
  durationLabel,
  active,
  isPlaying,
  repeatOneOn,
  infoOpen,
  coverOn,
  onShowCover,
  onWarm,
  onOpen,
  onSelect,
  onPlayPause,
  onToggleRepeat,
  onPlayAgain,
}: {
  track: PublicTrack;
  albumSlug: string;
  albumTitle: string;
  albumHidden: boolean;
  index: number;
  durationLabel?: string;
  active: boolean;
  isPlaying: boolean;
  repeatOneOn: boolean;
  infoOpen: boolean;
  coverOn?: boolean;
  onShowCover?: () => void;
  onWarm: () => void;
  onOpen: () => void;
  onSelect: () => void;
  onPlayPause: () => void;
  onToggleRepeat: () => void;
  onPlayAgain: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const thumbSrc = track.imageUrl ? withImageWidth(track.imageUrl, LIST_THUMB_WIDTH) : "";
  const infoLabel = songInfoLink(Boolean(track.instrumental), track.introduction);

  async function copyLink(event: MouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    const url = songShareUrl(window.location.origin, albumSlug, track.slug, albumHidden);
    if (await copyText(url)) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    }
  }

  return (
    <div
      className={`track-row${active ? " active" : ""}${isPlaying ? " playing" : ""}`}
      data-i={index}
      aria-current={isPlaying ? "true" : undefined}
      onPointerDown={onWarm}
      onClick={onSelect}
    >
      <div className="t-lead">
      {isPlaying ? (
        <PlayingBars />
      ) : (
        <span className="t-num">{pad(track.n)}</span>
      )}
      {track.imageUrl && onShowCover ? (
        <button
          type="button"
          className={`t-thumb art-chip${coverOn ? " on" : ""}`}
          aria-label={coverOn ? `Showing ${track.title} cover` : `Show ${track.title} cover`}
          aria-pressed={coverOn}
          onClick={(event) => {
            event.stopPropagation();
            onShowCover();
          }}
        >
          <img
            className={imageIsHot(thumbSrc) ? "is-hot" : undefined}
            src={thumbSrc}
            alt=""
            loading="eager"
            decoding="sync"
            fetchPriority={index < 8 ? "high" : "auto"}
            ref={(img) => revealLoadedImage(img, thumbSrc)}
            onLoad={(event) => revealLoadedImage(event.currentTarget, thumbSrc)}
          />
          <ZoomGlass />
        </button>
      ) : null}
      </div>
      <div className="t-info">
        <div className="t-title">
          {track.title}
          {track.instrumental ? (
            <>
              <br />
              <span className="t-instrumental">(Instrumental)</span>
            </>
          ) : null}
        </div>
        {isPlaying ? <div className="t-now">Playing</div> : null}
        {track.scripture ? <div className="t-subtitle">{track.scripture}</div> : null}
        {track.vocals ? <div className="t-vocals">{track.vocals}</div> : null}
      </div>
      <div className="t-actions-col">
        <div className="t-actions">
          <AddToPlaylist
            song={playlistSongFromTrack(
              { slug: albumSlug, title: albumTitle },
              durationLabel ? { ...track, durationLabel } : track,
            )}
          />
          <button
            type="button"
            className={`t-repeat${repeatOneOn ? " on" : ""}`}
            title={repeatOneOn ? "Repeat song on — click to turn off" : "Repeat song"}
            aria-pressed={repeatOneOn}
            aria-label={repeatOneOn ? `Turn off repeat for ${track.title}` : `Repeat ${track.title}`}
            onClick={(event) => {
              event.stopPropagation();
              onToggleRepeat();
            }}
          >
            <IconRepeatOne />
          </button>
          <button
            type="button"
            className="t-again"
            title="Play again"
            aria-label={`Play ${track.title} again from the beginning`}
            onClick={(event) => {
              event.stopPropagation();
              onPlayAgain();
            }}
          >
            <IconRestart />
          </button>
          <button
            type="button"
            className={`t-copy${copied ? " on" : ""}`}
            data-tip={copied ? "Copied" : "Copy link to send this song to your friends.."}
            aria-label={copied ? `Copied link to ${track.title}` : "Copy link to send this song to your friends.."}
            onClick={copyLink}
          >
            {copied ? "Copied" : <IconLink />}
          </button>
        </div>
        {infoOpen || !infoLabel ? null : (
          <button
            type="button"
            className="t-lyrics"
            onClick={(event) => {
              event.stopPropagation();
              onOpen();
            }}
          >
            {infoLabel}
          </button>
        )}
      </div>
      <span className="t-dur">{durationLabel || "—"}</span>
      <button
        type="button"
        className="t-play-icon"
        title={isPlaying ? "Pause" : "Play"}
        aria-label={isPlaying ? `Pause ${track.title}` : `Play ${track.title}`}
        onClick={(event) => {
          event.stopPropagation();
          onPlayPause();
        }}
      >
        {isPlaying ? <IconPause /> : <IconPlay />}
      </button>
    </div>
  );
}

function IconLink() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3.9 12a5 5 0 0 1 5-5h3v2h-3a3 3 0 1 0 0 6h3v2h-3a5 5 0 0 1-5-5zm7-1h2.2v2H10.9zm3.2-4h3a5 5 0 0 1 0 10h-3v-2h3a3 3 0 1 0 0-6h-3z" />
    </svg>
  );
}

function IconChevronDown() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10l5 6 5-6z" /></svg>
  );
}

function IconPlay() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
  );
}

function IconPause() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" /></svg>
  );
}

function IconRestart() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z" />
    </svg>
  );
}

function IconPrev() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6h2v12H6zm3.5 6 8.5 6V6z" /></svg>
  );
}

function IconNext() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 18l8.5-6L6 6v12zm2-8.14L11.03 12 8 14.14V9.86zM16 6h2v12h-2z" /></svg>
  );
}

function IconRepeatOne() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z" />
      <path d="M13 15V9h-1.1L10 10.1v1.1l1.4-.9H11.5V15H13z" />
    </svg>
  );
}

function IconClose() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" /></svg>
  );
}

function IconVolume() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02z" /></svg>
  );
}
