import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { Link, useLocation, useRoute } from "wouter";
import IconBack from "../components/IconBack";
import { isLinkOnlyAlbum } from "@shared/privateAlbums";
import {
  assignSrc,
  dropLegacyAudioCaches,
  isMobilePlayback,
  isPrematureTrackEnd,
  pipelineIsDead,
  playSong,
  releaseOutputForRouteChange,
  restoreMobileOutput,
  sameSong,
  setPlaybackSession,
  settleRoutePlayback,
  startBackgroundPlaybackGuard,
  trustedSongDuration,
  unlockAudio,
  watchPlaybackRoute,
} from "../lib/audioCache";
import { adminMe, fetchAlbums } from "../lib/api";
import { prefetchAlbum, readCachedAlbum } from "../lib/albumCache";
import { loadHomeAlbums, loadHomeSetup, readCachedAlbums, readCachedSetup } from "../lib/homeCache";
import { applyPalette } from "../lib/palette";
import { parseDurationLabel } from "../lib/listeningTime";
import { imageIsHot, LIST_THUMB_WIDTH, revealLoadedImage, withImageWidth } from "../lib/images";
import { indexAfterTrackEnd, syncPlaybackLoop } from "../lib/playQueue";
import { songInfoLink } from "../lib/songInfoLink";
import { copyText, songShareUrl } from "../lib/shareLink";
import LinkedText from "../components/LinkedText";
import { lyricLines } from "@shared/lyrics";
import {
  addPlaylistSong,
  albumsForPlaylistPicker,
  createPlaylist,
  deletePlaylist,
  playlistSongFromTrack,
  PLAYLIST_CATALOG_EVENT,
  PLAYLISTS_CHANGED_EVENT,
  readPlaylists,
  removePlaylistSong,
  renamePlaylist,
  subscribePlaylists,
  type PlaylistSongRef,
  type UserPlaylist,
} from "../lib/playlists";
import { syncAdminPlaylists } from "../lib/playlistSync";
import type { AlbumListItem, PublicAlbum, PublicTrack } from "@shared/types";

const VOLUME = 0.85;

export default function PlaylistsPage() {
  const [, params] = useRoute("/playlists/:id");
  return <PlaylistIndex initialOpenId={params?.id || null} />;
}

export function HomePlaylists() {
  return <PlaylistIndex initialOpenId={null} home />;
}

function PlaylistIndex({ initialOpenId, home = false }: { initialOpenId: string | null; home?: boolean }) {
  const [, navigate] = useLocation();
  const [playlists, setPlaylists] = useState<UserPlaylist[]>(() => readPlaylists());
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [onAccount, setOnAccount] = useState(false);
  const [openId, setOpenId] = useState<string | null>(initialOpenId);
  const [logoUrl, setLogoUrl] = useState(() => (home ? "" : readCachedSetup()?.logoUrl || ""));
  const [appName, setAppName] = useState(() => (home ? "" : readCachedSetup()?.appName || "Spodazo Music"));

  useEffect(() => subscribePlaylists(() => setPlaylists(readPlaylists())), []);

  useEffect(() => {
    setOpenId(initialOpenId);
  }, [initialOpenId]);

  useEffect(() => {
    if (home) return;
    const cached = readCachedSetup();
    applyPalette(cached?.playlistColor || "forest");
    if (cached?.logoUrl) setLogoUrl(cached.logoUrl);
    if (cached?.appName) setAppName(cached.appName);
    void loadHomeSetup()
      .then((setup) => {
        applyPalette(setup.playlistColor || "forest");
        setLogoUrl(setup.logoUrl || "");
        setAppName(setup.appName || "Spodazo Music");
      })
      .catch(() => undefined);
  }, [home]);

  useEffect(() => {
    let cancelled = false;
    const pull = () => {
      void syncAdminPlaylists().then((list) => {
        if (cancelled || !list) return;
        setOnAccount(true);
        setPlaylists(readPlaylists());
      });
    };
    pull();
    const onVisible = () => {
      if (!document.hidden) pull();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  function onCreate(event: FormEvent) {
    event.preventDefault();
    const result = createPlaylist(name);
    if ("error" in result) {
      setError(result.error);
      return;
    }
    setName("");
    setError("");
    setPlaylists(readPlaylists());
  }

  const list = (
      <div className="playlist-index-main">
        {home ? null : <h1>Your playlists</h1>}
        <p className="playlist-device-note">
          {onAccount
            ? "Saved to your login, so this computer and your phone show the same playlists."
            : "Saved on this device. No account needed."}
        </p>
        <form className="playlist-create" onSubmit={onCreate}>
          <input
            value={name}
            maxLength={60}
            placeholder="Playlist name"
            aria-label="Playlist name"
            onChange={(event) => setName(event.target.value)}
          />
          <button type="submit" className="btn-play-all">Create</button>
        </form>
        {error ? <p className="error">{error}</p> : null}
        {playlists.length ? (
          <ul className="playlist-index-list">
            {playlists.map((playlist) => {
              const open = openId === playlist.id;
              return (
                <li key={playlist.id} className={open ? "open" : ""}>
                  <button
                    type="button"
                    className="playlist-index-toggle"
                    aria-expanded={open}
                    onClick={() => {
                      const next = open ? null : playlist.id;
                      setOpenId(next);
                      if (!next && window.location.pathname.startsWith("/playlists/")) navigate("/playlists");
                    }}
                  >
                    <span className="playlist-index-name">{playlist.name}</span>
                    <span>{playlist.songs.length} {playlist.songs.length === 1 ? "song" : "songs"}</span>
                  </button>
                  {open ? (
                    <PlaylistDetail
                      key={playlist.id}
                      id={playlist.id}
                      embedded
                      onClose={() => setOpenId(null)}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="playlist-device-note">Create a playlist, then add songs from any album.</p>
        )}
      </div>
  );

  if (home) return <div className="home-playlist-drop">{list}</div>;

  return (
    <main className="home playlist-index">
      <div className="home-brand">
        {logoUrl ? (
          <img className="home-logo" src={logoUrl} alt={appName} decoding="sync" fetchPriority="high" />
        ) : (
          <div className="home-logo home-logo-placeholder" aria-label={appName}>
            Logo
          </div>
        )}
      </div>
      <Link href="/" className="albums-back playlist-back"><IconBack />Albums</Link>
      {list}
    </main>
  );
}

function PlaylistDetail({ id, embedded = false, onClose }: { id: string; embedded?: boolean; onClose?: () => void }) {
  const [, navigate] = useLocation();
  const [playlist, setPlaylist] = useState<UserPlaylist | null>(() => readPlaylists().find((item) => item.id === id) || null);
  const [name, setName] = useState(playlist?.name || "");
  const [onAccount, setOnAccount] = useState(false);
  const [adding, setAdding] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [active, setActive] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playAll, setPlayAll] = useState(false);
  const [repeatOne, setRepeatOne] = useState(false);
  const [phoneRestartNote, setPhoneRestartNote] = useState(false);
  const [playError, setPlayError] = useState("");
  const [infoIndex, setInfoIndex] = useState<number | null>(null);
  const [infoTrack, setInfoTrack] = useState<PublicTrack | null>(null);
  const [introByTrack, setIntroByTrack] = useState<Record<string, string>>({});
  const [audioGen, setAudioGen] = useState(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const songsRef = useRef<PlaylistSongRef[]>(playlist?.songs || []);
  const activeRef = useRef<number | null>(null);
  const wantPlayingRef = useRef(false);
  const currentUrlRef = useRef("");
  const playAllRef = useRef(false);
  const repeatOneRef = useRef(false);
  const rerouteRef = useRef<{ time: number; playing: boolean; keepAudible?: boolean } | null>(null);
  const stopRouteSettleRef = useRef<(() => void) | null>(null);
  const wakeRef = useRef<WakeLockSentinel | null>(null);
  const volumeRef = useRef(VOLUME);
  const playlistRef = useRef<UserPlaylist | null>(playlist);
  const infoIndexRef = useRef<number | null>(null);
  const infoRequestRef = useRef(0);

  useEffect(() => {
    if (infoIndex === null) return;
    document.documentElement.classList.add("playlist-player-open");
    return () => document.documentElement.classList.remove("playlist-player-open");
  }, [infoIndex]);

  useEffect(() => {
    playlistRef.current = playlist;
    songsRef.current = playlist?.songs || [];
    const intros: Record<string, string> = {};
    for (const song of playlist?.songs || []) {
      const track = readCachedAlbum(song.albumSlug)?.tracks.find((item) => item.id === song.trackId);
      if (track) intros[song.trackId] = track.introduction || "";
    }
    setIntroByTrack(intros);
  }, [playlist]);

  useEffect(() => {
    infoIndexRef.current = infoIndex;
  }, [infoIndex]);

  useEffect(() => {
    const adopt = () => {
      const next = readPlaylists().find((item) => item.id === id) || null;
      const previous = playlistRef.current;
      const activeId = activeRef.current !== null ? previous?.songs[activeRef.current]?.trackId : null;
      const infoId = infoIndexRef.current !== null ? previous?.songs[infoIndexRef.current]?.trackId : null;
      songsRef.current = next?.songs || [];
      playlistRef.current = next;
      setPlaylist(next);
      if (next && previous && next.name !== previous.name) setName(next.name);
      if (!next) return;
      if (activeId) {
        const index = next.songs.findIndex((song) => song.trackId === activeId);
        if (index < 0) {
          wantPlayingRef.current = false;
          currentUrlRef.current = "";
          audioRef.current?.pause();
          setActive(null);
          setPlaying(false);
          setCurrentTime(0);
        } else if (index !== activeRef.current) {
          setActive(index);
        }
      }
      if (infoId) {
        const index = next.songs.findIndex((song) => song.trackId === infoId);
        if (index < 0) {
          setInfoIndex(null);
          setInfoTrack(null);
        } else {
          setInfoIndex(index);
          const track = readCachedAlbum(next.songs[index].albumSlug)?.tracks.find((item) => item.id === infoId) || null;
          setInfoTrack(track);
        }
      }
      const intros: Record<string, string> = {};
      for (const song of next.songs) {
        const track = readCachedAlbum(song.albumSlug)?.tracks.find((item) => item.id === song.trackId);
        if (track) intros[song.trackId] = track.introduction || "";
      }
      setIntroByTrack(intros);
    };
    window.addEventListener(PLAYLISTS_CHANGED_EVENT, adopt);
    window.addEventListener(PLAYLIST_CATALOG_EVENT, adopt);
    return () => {
      window.removeEventListener(PLAYLISTS_CHANGED_EVENT, adopt);
      window.removeEventListener(PLAYLIST_CATALOG_EVENT, adopt);
    };
  }, [id]);

  useEffect(() => {
    let cancelled = false;
    const pull = () => {
      void syncAdminPlaylists().then((list) => {
        if (cancelled || !list) return;
        setOnAccount(true);
      });
    };
    pull();
    const onVisible = () => {
      if (!document.hidden) pull();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [id]);

  useEffect(() => {
    activeRef.current = active;
  }, [active]);

  useEffect(() => {
    playAllRef.current = playAll;
  }, [playAll]);

  useEffect(() => {
    repeatOneRef.current = repeatOne;
    syncPlaybackLoop(audioRef.current, repeatOne);
  }, [repeatOne, audioGen]);

  function markPhonePlayFailed() {
    if (!isMobilePlayback()) return;
    setPhoneRestartNote(true);
  }

  async function acquireWake() {
    try {
      if ("wakeLock" in navigator) wakeRef.current = await navigator.wakeLock.request("screen");
    } catch {
      /* denied */
    }
  }

  function releaseWake() {
    void wakeRef.current?.release().catch(() => undefined);
    wakeRef.current = null;
  }

  function warm() {
    unlockAudio(audioRef.current);
  }

  function playAt(index: number, keepAudible = false) {
    const song = songsRef.current[index];
    const audio = audioRef.current;
    if (!song?.audioUrl || !audio) return;
    currentUrlRef.current = song.audioUrl;
    syncPlaybackLoop(audio, repeatOneRef.current);
    setActive(index);
    setPlayError("");
    setPhoneRestartNote(false);
    wantPlayingRef.current = true;
    const force = Boolean(audio.src) && (pipelineIsDead(audio) || !sameSong(audio, song.audioUrl));
    void playSong(audio, song.audioUrl, 0, force, volumeRef.current, keepAudible)
      .then(() => {
        setPlaying(true);
        window.setTimeout(() => void acquireWake(), 400);
      })
      .catch(() => {
        wantPlayingRef.current = false;
        setPlaying(false);
        setPlayError("This song could not be played.");
        markPhonePlayFailed();
      });
    if (infoIndexRef.current !== null && infoIndexRef.current !== index) openInfo(index);
  }

  function openInfo(index: number) {
    const song = songsRef.current[index];
    if (!song) return;
    const request = infoRequestRef.current + 1;
    infoRequestRef.current = request;
    setInfoIndex(index);
    infoIndexRef.current = index;
    const cached = readCachedAlbum(song.albumSlug)?.tracks.find((track) => track.id === song.trackId) || null;
    setInfoTrack(cached);
    void prefetchAlbum(song.albumSlug)
      .then((album) => {
        if (infoRequestRef.current !== request) return;
        setInfoTrack(album.tracks.find((track) => track.id === song.trackId) || cached);
      })
      .catch(() => undefined);
  }

  function playInfo() {
    if (infoIndex === null) return;
    if (active === infoIndex && currentUrlRef.current) {
      togglePlay();
      return;
    }
    playAt(infoIndex, false);
  }

  function moveInfo(delta: number) {
    const count = songsRef.current.length;
    if (!count || infoIndex === null) return;
    const next = (infoIndex + delta + count) % count;
    const keepPlaying = playing && active === infoIndex;
    openInfo(next);
    if (keepPlaying) playAt(next, true);
  }

  function togglePlayAll() {
    const next = !playAll;
    setPlayAll(next);
    playAllRef.current = next;
    if (!next || !songsRef.current.length) return;
    setRepeatOne(false);
    repeatOneRef.current = false;
    syncPlaybackLoop(audioRef.current, false);
    if (playing) return;
    const index = active ?? 0;
    if (active === index && currentUrlRef.current) {
      togglePlay();
      return;
    }
    playAt(index, false);
  }

  function toggleRepeatOne(index: number) {
    if (active === index && repeatOne) {
      setRepeatOne(false);
      return;
    }
    setRepeatOne(true);
    setPlayAll(false);
    if (active !== index || !currentUrlRef.current) playAt(index, false);
  }

  function playAgain(index: number) {
    const audio = audioRef.current;
    if (active === index && audio && currentUrlRef.current) {
      audio.currentTime = 0;
      setCurrentTime(0);
      if (audio.paused) togglePlay();
      return;
    }
    playAt(index, false);
  }

  function togglePlay() {
    const audio = audioRef.current;
    const url = currentUrlRef.current;
    if (!audio || !url) return;
    if (!audio.paused) {
      wantPlayingRef.current = false;
      audio.pause();
      setPlaying(false);
      releaseWake();
      return;
    }
    const resumeTime = audio.currentTime > 0.15 ? audio.currentTime : 0;
    unlockAudio(audio);
    wantPlayingRef.current = true;
    const fromStart = resumeTime < 0.2;
    const play = fromStart
      ? playSong(audio, url, 0, pipelineIsDead(audio), volumeRef.current, false)
      : pipelineIsDead(audio)
        ? playSong(audio, url, resumeTime, true, volumeRef.current)
        : audio.play().then(() => undefined);
    void play.then(() => {
      setPlaying(true);
      void acquireWake();
    }).catch(() => {
      wantPlayingRef.current = false;
      setPlaying(false);
      markPhonePlayFailed();
    });
  }

  function rebuildAudioAfterRouteChange(time: number, shouldPlay: boolean) {
    rerouteRef.current = { time, playing: shouldPlay, keepAudible: true };
    releaseOutputForRouteChange(audioRef.current);
    audioRef.current?.pause();
    setAudioGen((value) => value + 1);
  }

  useEffect(() => {
    setPlaybackSession();
    void dropLegacyAudioCaches();
    const onVisibility = () => {
      if (document.hidden) return;
      const audio = audioRef.current;
      const url = currentUrlRef.current;
      if (wantPlayingRef.current && audio && url) {
        restoreMobileOutput(audio, volumeRef.current);
        if (audio.paused) {
          void audio.play().then(() => setPlaying(true)).catch(() => undefined);
        }
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    const stopRoute = watchPlaybackRoute(
      () => audioRef.current,
      (snapshot) => {
        rebuildAudioAfterRouteChange(snapshot.time, snapshot.playing || wantPlayingRef.current);
      },
      () => volumeRef.current,
    );
    const stopGuard = startBackgroundPlaybackGuard(
      () => audioRef.current,
      () => wantPlayingRef.current,
      () => volumeRef.current,
    );
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      stopRoute();
      stopGuard();
      stopRouteSettleRef.current?.();
      wantPlayingRef.current = false;
      currentUrlRef.current = "";
      const audio = audioRef.current;
      releaseOutputForRouteChange(audio);
      if (audio) {
        audio.pause();
        audio.removeAttribute("src");
      }
      releaseWake();
    };
  }, []);

  useEffect(() => {
    const pending = rerouteRef.current;
    const audio = audioRef.current;
    const url = currentUrlRef.current;
    if (!pending || !audio || !url) return;
    rerouteRef.current = null;
    if (!pending.playing) {
      assignSrc(audio, url, pending.time);
      return;
    }
    wantPlayingRef.current = true;
    void playSong(audio, url, pending.time, true, volumeRef.current, pending.keepAudible)
      .then(() => {
        restoreMobileOutput(audio, volumeRef.current);
        setPlaying(true);
        void acquireWake();
        if (pending.keepAudible) {
          stopRouteSettleRef.current?.();
          stopRouteSettleRef.current = settleRoutePlayback(
            () => audioRef.current,
            () => wantPlayingRef.current,
            () => volumeRef.current,
          );
        }
      })
      .catch(() => {
        wantPlayingRef.current = false;
        setPlaying(false);
        markPhonePlayFailed();
      });
  }, [audioGen]);

  function onEnded() {
    const audio = audioRef.current;
    const index = activeRef.current;
    const song = index === null ? null : songsRef.current[index];
    const known = trustedSongDuration(audio?.duration || duration, parseDurationLabel(song?.durationLabel));
    if (audio && isPrematureTrackEnd(audio.currentTime, known)) {
      markPhonePlayFailed();
      return;
    }
    if (repeatOneRef.current) return;
    if (index === null) return;
    const next = indexAfterTrackEnd(index, songsRef.current.length, playAllRef.current);
    if (next === null) {
      wantPlayingRef.current = false;
      setPlaying(false);
      releaseWake();
      return;
    }
    playAt(next, true);
  }

  function seek(event: MouseEvent<HTMLDivElement>) {
    const audio = audioRef.current;
    if (!audio || !duration) return;
    const rect = event.currentTarget.getBoundingClientRect();
    audio.currentTime = ((event.clientX - rect.left) / rect.width) * duration;
  }

  function setVolume(volume: number) {
    volumeRef.current = volume;
    restoreMobileOutput(audioRef.current, volume);
  }

  function onRemove(trackId: string) {
    const current = songsRef.current;
    const removedAt = current.findIndex((song) => song.trackId === trackId);
    const next = removePlaylistSong(id, trackId);
    if (!next) return;
    const playingIndex = activeRef.current;
    if (playingIndex !== null && removedAt === playingIndex) {
      wantPlayingRef.current = false;
      currentUrlRef.current = "";
      audioRef.current?.pause();
      setActive(null);
      setPlaying(false);
      setCurrentTime(0);
      releaseWake();
    } else if (playingIndex !== null && removedAt > -1 && removedAt < playingIndex) {
      setActive(playingIndex - 1);
    }
    setPlaylist(next);
  }

  function onRename() {
    if (!playlist) return;
    const result = renamePlaylist(id, name);
    if ("error" in result) {
      setName(playlist.name);
      return;
    }
    setPlaylist(result.playlist);
    setName(result.playlist.name);
  }

  if (!playlist) {
    return (
      <main className="home">
        <Link href="/playlists" className="albums-back playlist-back"><IconBack />Playlists</Link>
        <p className="error">That playlist is not on this device.</p>
      </main>
    );
  }

  const songs = playlist.songs;

  return (
    <div className={`layout playlist-layout${embedded ? " playlist-embedded" : ""}${infoIndex !== null ? " player-open" : ""}`}>
      <audio
        key={`${id}-${audioGen}`}
        ref={audioRef}
        preload="none"
        playsInline
        onTimeUpdate={(event) => {
          const time = event.currentTarget.currentTime;
          setCurrentTime(time);
          if (!event.currentTarget.paused) setPlaying(true);
          if (time > 2) setPhoneRestartNote(false);
        }}
        onDurationChange={(event) => setDuration(event.currentTarget.duration || 0)}
        onEnded={onEnded}
        onError={() => {
          setPlayError("This song could not be played.");
          markPhonePlayFailed();
        }}
        onPlay={() => setPlaying(true)}
        onPause={(event) => {
          if (!event.currentTarget.paused) return;
          setPlaying(false);
        }}
      />
      <section className="track-panel playlist-panel">
        <div className="album-head">
          <div className="album-head-nav">
            <Link href="/" className="playlist-nav-link"><IconBack />Albums</Link>
            <Link href="/playlists" className="playlist-nav-link"><IconBack />Back to Playlists</Link>
          </div>
          <form
            className="playlist-name-form"
            onSubmit={(event) => {
              event.preventDefault();
              onRename();
            }}
          >
            <input
              value={name}
              maxLength={60}
              aria-label="Playlist name"
              onChange={(event) => setName(event.target.value)}
              onBlur={onRename}
            />
          </form>
          <p className="alb-tag">
            {songs.length} {songs.length === 1 ? "song" : "songs"}
            {onAccount ? " · saved to your login" : " · saved on this device"}
          </p>
        </div>
        <div className="album-hero">
          <div className="hero-play">
            <button
              type="button"
              className={`btn-play-all${playAll ? " on" : ""}`}
              disabled={!songs.length}
              aria-pressed={playAll}
              title={playAll ? "Play All on — click to play only this song" : "Play All"}
              onPointerDown={warm}
              onClick={togglePlayAll}
            >
              Play All
            </button>
            <button type="button" className="playlist-text-btn" onClick={() => setAdding((value) => !value)}>
              {adding ? "Close" : "Add songs"}
            </button>
            {confirmDelete ? (
              <button
                type="button"
                className="playlist-text-btn danger"
                onClick={() => {
                  deletePlaylist(id);
                  onClose?.();
                  navigate("/playlists");
                }}
              >
                Delete playlist
              </button>
            ) : (
              <button type="button" className="playlist-text-btn" onClick={() => setConfirmDelete(true)}>
                Delete
              </button>
            )}
          </div>
          {phoneRestartNote ? (
            <p className="phone-restart-note" role="status">If this keeps happening, restart your phone once.</p>
          ) : null}
          {playError ? <p className="error">{playError}</p> : null}
          {active !== null && songs[active] ? (
            <div className="playlist-now">
              <span>{songs[active].title}</span>
              <div className="progress-wrap">
                <span className="time">{formatTime(currentTime)}</span>
                <div className="prog-bar" onClick={seek}>
                  <div className="prog-fill" style={{ width: duration ? `${(currentTime / duration) * 100}%` : "0%" }} />
                </div>
                <span className="time">{formatTime(duration)}</span>
              </div>
            </div>
          ) : null}
        </div>
        <div className="tracks">
          {adding ? (
            <SongAdder
              playlist={playlist}
              onChange={(next) => {
                setPlaylist(next);
                setName(next.name);
              }}
            />
          ) : null}
          {songs.map((song, index) => (
            <PlaylistRow
              key={song.trackId}
              song={song}
              index={index}
              active={active === index}
              isPlaying={active === index && playing}
              repeatOneOn={active === index && repeatOne}
              onWarm={warm}
              onOpen={() => {
                if (infoIndex !== null) openInfo(index);
              }}
              onPlayPause={() => {
                if (active === index && currentUrlRef.current && playing) {
                  togglePlay();
                  return;
                }
                if (active === index && currentUrlRef.current) {
                  openInfo(index);
                  togglePlay();
                  return;
                }
                playAt(index, false);
                openInfo(index);
              }}
              onToggleRepeat={() => toggleRepeatOne(index)}
              onPlayAgain={() => playAgain(index)}
              infoOpen={infoIndex === index}
              infoLabel={songInfoLink(song.instrumental, introByTrack[song.trackId] || "")}
              onOpenInfo={() => openInfo(index)}
              onRemove={() => onRemove(song.trackId)}
            />
          ))}
          {!songs.length && !adding ? (
            <p className="playlist-empty">This playlist is empty. Add songs from any album.</p>
          ) : null}
        </div>
      </section>
      {infoIndex !== null && songs[infoIndex] ? (
        <PlaylistInfo
          song={songs[infoIndex]}
          track={infoTrack}
          playing={playing && active === infoIndex}
          currentTime={active === infoIndex ? currentTime : 0}
          duration={active === infoIndex ? duration : 0}
          repeatOne={repeatOne && active === infoIndex}
          playAll={playAll}
          onTogglePlayAll={togglePlayAll}
          onWarm={warm}
          onClose={() => {
            setInfoIndex(null);
            setInfoTrack(null);
          }}
          onTogglePlay={playInfo}
          onPrev={() => moveInfo(-1)}
          onNext={() => moveInfo(1)}
          introduction={infoTrack?.introduction || introByTrack[songs[infoIndex].trackId] || ""}
          onRestart={() => playAgain(infoIndex)}
          onToggleRepeat={() => toggleRepeatOne(infoIndex)}
          onSeek={(event) => {
            if (active !== infoIndex) return;
            seek(event);
          }}
          onVolume={setVolume}
        />
      ) : null}
    </div>
  );
}

function PlaylistInfo({
  song,
  track,
  playing,
  currentTime,
  duration,
  repeatOne,
  playAll,
  onTogglePlayAll,
  onWarm,
  onClose,
  onTogglePlay,
  onPrev,
  onNext,
  introduction: introductionText,
  onRestart,
  onToggleRepeat,
  onSeek,
  onVolume,
}: {
  song: PlaylistSongRef;
  track: PublicTrack | null;
  playing: boolean;
  currentTime: number;
  duration: number;
  repeatOne: boolean;
  playAll: boolean;
  onTogglePlayAll: () => void;
  onWarm: () => void;
  introduction: string;
  onClose: () => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onRestart: () => void;
  onToggleRepeat: () => void;
  onSeek: (event: MouseEvent<HTMLDivElement>) => void;
  onVolume: (volume: number) => void;
}) {
  const introduction = introductionText.replace(/^\s*Introduction\s*\r?\n+/i, "").trim();
  const lyrics = track?.instrumental ? "" : track?.lyrics || "";
  const lines = lyricLines(lyrics);
  const cover = (track?.id === song.trackId ? track.imageUrl : "") || song.imageUrl;
  return (
    <div className="modal open playlist-modal" role="dialog" aria-label={`Lyrics and info for ${song.title}`}>
      <div className="modal-card">
        <div className="modal-head">
          <div className="m-art">
            {cover ? (
              <div className="m-cover">
                <img key={song.trackId} className="m-cover-layer" src={withImageWidth(cover, 1200)} alt="" />
              </div>
            ) : (
              <div className="m-cover">
                <span className="cover-sizer" aria-hidden="true" />
              </div>
            )}
          </div>
          <div className="song-nav">
            <button type="button" className="albums-back songs-back" onClick={onClose} aria-label="Back to songs">
              <IconBack />
              Songs
            </button>
            <button
              type="button"
              className={`btn-play-all song-nav-play-all${playAll ? " on" : ""}`}
              aria-pressed={playAll}
              title={playAll ? "Play All on — click to play only this song" : "Play All"}
              onPointerDown={onWarm}
              onClick={onTogglePlayAll}
            >
              <IconPlay />
              Play All
            </button>
          </div>
        </div>
        <div className="m-meta">
          <div className="m-title-row">
            <div className="m-title-stack">
              <div className="m-title">{song.title}</div>
              {song.scripture ? <div className="m-subtitle">{song.scripture}</div> : null}
              {track?.vocals ? <div className="m-vocals">{track.vocals}</div> : null}
            </div>
            <button className="btn-close" onClick={onClose} title="Close" aria-label="Close">
              <IconClose />
            </button>
          </div>
        </div>
        <div className="transport">
          <div className="progress-wrap">
            <span className="time">{formatTime(currentTime)}</span>
            <div className="prog-bar" onClick={onSeek}>
              <div className="prog-fill" style={{ width: duration ? `${(currentTime / duration) * 100}%` : "0%" }} />
            </div>
            <span className="time">{formatTime(duration)}</span>
          </div>
          <div className="controls">
            <button className="ctrl" onClick={onRestart} title="Back to beginning" aria-label="Back to beginning">
              <IconRestart />
            </button>
            <button className="ctrl" onClick={onPrev} title="Previous" aria-label="Previous">
              <IconPrev />
            </button>
            <button className="btn-play-modal" onClick={onTogglePlay} title="Play / Pause" aria-label={playing ? "Pause" : "Play"}>
              {playing ? <IconPause /> : <IconPlay />}
            </button>
            <button className="ctrl" onClick={onNext} title="Next" aria-label="Next">
              <IconNext />
            </button>
            <button
              className={`ctrl repeat-one${repeatOne ? " on" : ""}`}
              onClick={onToggleRepeat}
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
                onVolume(volume);
              }}
            />
          </div>
        )}
        <div className="lyrics-dock">
          <div className="lyrics-section lyrics-static">
            {introduction ? (
              <div className="introduction-text">
                <LinkedText text={introduction} />
              </div>
            ) : null}
            {lyrics.trim() ? (
              <>
                <div className="lyrics-label">Lyrics</div>
                <div className="lyrics-text">
                  {lines.map((line, index) => (
                    <span key={index}>
                      {index > 0 ? "\n" : null}
                      {line.heading ? <strong className="lyrics-heading">{line.text}</strong> : line.text}
                    </span>
                  ))}
                </div>
              </>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

function PlaylistRow({
  song,
  index,
  active,
  isPlaying,
  repeatOneOn,
  onWarm,
  onOpen,
  onPlayPause,
  onToggleRepeat,
  onPlayAgain,
  infoOpen,
  infoLabel,
  onOpenInfo,
  onRemove,
}: {
  song: PlaylistSongRef;
  index: number;
  active: boolean;
  isPlaying: boolean;
  repeatOneOn: boolean;
  onWarm: () => void;
  onOpen: () => void;
  onPlayPause: () => void;
  onToggleRepeat: () => void;
  onPlayAgain: () => void;
  infoOpen: boolean;
  infoLabel: string | null;
  onOpenInfo: () => void;
  onRemove: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const thumbSrc = song.imageUrl ? withImageWidth(song.imageUrl, LIST_THUMB_WIDTH) : "";

  async function copyLink(event: MouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    const cached = readCachedAlbum(song.albumSlug);
    const known = cached?.tracks.find((track) => track.id === song.trackId)?.slug;
    const slug = known || (await prefetchAlbum(song.albumSlug).catch(() => null))?.tracks.find((track) => track.id === song.trackId)?.slug;
    if (!slug) return;
    if (await copyText(songShareUrl(window.location.origin, song.albumSlug, slug))) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    }
  }

  return (
    <div
      className={`track-row${active ? " active" : ""}${isPlaying ? " playing" : ""}`}
      onPointerDown={onWarm}
      onClick={onOpen}
    >
      <span className="t-num">{String(index + 1).padStart(2, "0")}</span>
      {thumbSrc ? (
        <div className="t-thumb">
          <img
            className={imageIsHot(thumbSrc) ? "is-hot" : undefined}
            src={thumbSrc}
            alt=""
            decoding="async"
            ref={(img) => revealLoadedImage(img, thumbSrc)}
            onLoad={(event) => revealLoadedImage(event.currentTarget, thumbSrc)}
          />
        </div>
      ) : (
        <div className="t-thumb" />
      )}
      <div className="t-info">
        <div className="t-title">{song.title}</div>
        <div className="t-subtitle">{song.albumTitle}</div>
        {song.scripture ? <div className="t-subtitle">{song.scripture}</div> : null}
      </div>
      <div className="t-actions-col">
        <div className="t-actions">
          <button
            type="button"
            className={`t-repeat${repeatOneOn ? " on" : ""}`}
            title={repeatOneOn ? "Repeat song on — click to turn off" : "Repeat song"}
            aria-pressed={repeatOneOn}
            aria-label={repeatOneOn ? `Turn off repeat for ${song.title}` : `Repeat ${song.title}`}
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
            aria-label={`Play ${song.title} again from the beginning`}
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
            aria-label={copied ? `Copied link to ${song.title}` : "Copy link to send this song to your friends.."}
            onClick={copyLink}
          >
            {copied ? "Copied" : <IconLink />}
          </button>
          <button
            type="button"
            className="playlist-text-btn"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              onRemove();
            }}
          >
            Remove
          </button>
        </div>
        {infoOpen || !infoLabel ? null : (
          <button
            type="button"
            className="t-lyrics"
            onClick={(event) => {
              event.stopPropagation();
              onOpenInfo();
            }}
          >
            {infoLabel}
          </button>
        )}
      </div>
      <span className="t-dur">{song.durationLabel || "—"}</span>
      <button
        type="button"
        className="t-play-icon"
        title={isPlaying ? "Pause" : "Play"}
        aria-label={isPlaying ? `Pause ${song.title}` : `Play ${song.title}`}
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

function SongAdder({
  playlist,
  onChange,
}: {
  playlist: UserPlaylist;
  onChange: (playlist: UserPlaylist) => void;
}) {
  const [albums, setAlbums] = useState<AlbumListItem[]>(() => albumsForPlaylistPicker(readCachedAlbums(), false));
  const [album, setAlbum] = useState<PublicAlbum | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let admin = false;
      try {
        admin = (await adminMe()).admin;
      } catch {
        admin = false;
      }
      if (cancelled) return;
      try {
        const list = admin ? await fetchAlbums() : await loadHomeAlbums();
        if (!cancelled) setAlbums(albumsForPlaylistPicker(list, admin));
      } catch (err) {
        if (!cancelled && albumsForPlaylistPicker(readCachedAlbums(), false).length === 0) {
          setError(err instanceof Error ? err.message : "Could not load albums");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  function choose(slug: string) {
    setError("");
    const cached = readCachedAlbum(slug);
    setAlbum(cached);
    void prefetchAlbum(slug)
      .then((next) => setAlbum(next))
      .catch((err: Error) => setError(err.message));
  }

  function addTrack(track: PublicAlbum["tracks"][number]) {
    if (!album) return;
    const result = addPlaylistSong(playlist.id, playlistSongFromTrack(album, track));
    if ("error" in result) {
      setError(result.error);
      return;
    }
    onChange(result.playlist);
  }

  function removeTrack(trackId: string) {
    const next = removePlaylistSong(playlist.id, trackId);
    if (next) onChange(next);
  }

  return (
    <div className="song-adder">
      <p className="song-adder-label">Albums</p>
      <div className="song-adder-albums">
        {albums.map((item) => (
          <button
            key={item.id}
            type="button"
            className={album?.slug === item.slug ? "on" : ""}
            onClick={() => choose(item.slug)}
          >
            {item.title}
            {item.hidden ? <span className="hidden-badge">{isLinkOnlyAlbum(item) ? "Link only" : "Hidden"}</span> : null}
          </button>
        ))}
      </div>
      {error ? <p className="error">{error}</p> : null}
      {album ? (
        <ul className="song-adder-tracks">
          {album.tracks.map((track) => {
            const included = playlist.songs.some((song) => song.trackId === track.id);
            return (
              <li key={track.id}>
                <span>{track.title}</span>
                <button type="button" onClick={() => (included ? removeTrack(track.id) : addTrack(track))}>
                  {included ? "Added" : "Add"}
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="playlist-device-note">Choose an album to add its songs.</p>
      )}
    </div>
  );
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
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

function IconRepeatOne() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z" />
      <path d="M13 15V9h-1.1L10 10.1v1.1l1.4-.9H11.5V15H13z" />
    </svg>
  );
}

function IconLink() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3.9 12a5 5 0 0 1 5-5h3v2h-3a3 3 0 1 0 0 6h3v2h-3a5 5 0 0 1-5-5zm7-1h2.2v2H10.9zm3.2-4h3a5 5 0 0 1 0 10h-3v-2h3a3 3 0 1 0 0-6h-3z" />
    </svg>
  );
}
