import { Component, lazy, Suspense, useEffect, useState, useRef, type ReactNode } from "react";
import { Route, Switch, useLocation } from "wouter";
import { recordVisit, adminMe } from "./lib/api";
import { bindPlaybackAudio, watchPlaybackRemount } from "./lib/audioCache";
import AdminPage from "./pages/Admin";
import AlbumPage from "./pages/Album";
import HomePage from "./pages/Home";
import { CATALOG_REFRESH_EVENT } from "./lib/appUpdate";
import { syncAdminPlaylists } from "./lib/playlistSync";
import { hasPlaylistRecord } from "./lib/playlists";

const PlaylistsPage = lazy(() => import("./pages/Playlists"));
const SongPage = lazy(() => import("./pages/Song"));

function RouteRecovery({ children, label }: { children: ReactNode; label: string }) {
  return <RouteRecoveryBoundary label={label}>{children}</RouteRecoveryBoundary>;
}

class RouteRecoveryBoundary extends Component<{ children: ReactNode; label: string }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return (
        <main className="home">
          <p>{this.props.label} did not load.</p>
          <button type="button" className="btn-play-all" onClick={() => window.location.reload()}>Try again</button>
        </main>
      );
    }
    return this.props.children;
  }
}

function PlaylistsRoute() {
  return (
    <RouteRecovery label="Playlists">
      <Suspense fallback={<main className="home"><p>Loading…</p></main>}>
        <PlaylistsPage />
      </Suspense>
    </RouteRecovery>
  );
}

function SongRoute() {
  return (
    <RouteRecovery label="This song">
      <Suspense fallback={<main className="home"><p>Loading…</p></main>}>
        <SongPage />
      </Suspense>
    </RouteRecovery>
  );
}

function PlaybackAudio() {
  const [generation, setGeneration] = useState(0);
  useEffect(() => watchPlaybackRemount(() => setGeneration((value) => value + 1)), []);
  return (
    <audio
      key={generation}
      className="playback-audio"
      ref={bindPlaybackAudio}
      preload="none"
      playsInline
    />
  );
}

export default function App() {
  const [location] = useLocation();
  const allowImageSave = useRef(false);

  useEffect(() => {
    const refreshPlaylists = () => {
      if (!hasPlaylistRecord()) return;
      void syncAdminPlaylists();
    };
    refreshPlaylists();
    window.addEventListener(CATALOG_REFRESH_EVENT, refreshPlaylists);
    return () => window.removeEventListener(CATALOG_REFRESH_EVENT, refreshPlaylists);
  }, []);

  useEffect(() => {
    const blockImage = (event: Event) => {
      if (allowImageSave.current) return;
      const target = event.target;
      if (target instanceof HTMLImageElement) event.preventDefault();
    };
    document.addEventListener("contextmenu", blockImage, true);
    document.addEventListener("dragstart", blockImage, true);
    return () => {
      document.removeEventListener("contextmenu", blockImage, true);
      document.removeEventListener("dragstart", blockImage, true);
      document.documentElement.classList.remove("allow-image-save");
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void adminMe()
      .then((me) => {
        if (cancelled) return;
        allowImageSave.current = me.admin;
        document.documentElement.classList.toggle("allow-image-save", me.admin);
      })
      .catch(() => {
        if (cancelled) return;
        allowImageSave.current = false;
        document.documentElement.classList.remove("allow-image-save");
      });
    return () => {
      cancelled = true;
    };
  }, [location]);

  useEffect(() => {
    window.dispatchEvent(new Event("spodazo-route"));
  }, [location]);

  useEffect(() => {
    if (location.startsWith("/admin")) return;
    recordVisit(location || "/");
  }, [location]);

  return (
    <>
    <PlaybackAudio />
    <Switch>
      <Route path="/" component={HomePage} />
      <Route path="/admin" component={AdminPage} />
      <Route path="/playlists/:id" component={PlaylistsRoute} />
      <Route path="/playlists" component={PlaylistsRoute} />
      <Route path="/song/:album/:track" component={SongRoute} />
      <Route path="/:slug" component={AlbumPage} />
    </Switch>
    </>
  );
}
