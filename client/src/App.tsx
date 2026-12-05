import { Component, lazy, Suspense, useEffect, type ReactNode } from "react";
import { Route, Switch, useLocation } from "wouter";
import { recordVisit } from "./lib/api";
import AdminPage from "./pages/Admin";
import AlbumPage from "./pages/Album";
import HomePage from "./pages/Home";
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

export default function App() {
  const [location] = useLocation();

  useEffect(() => {
    if (!hasPlaylistRecord()) return;
    void syncAdminPlaylists();
  }, []);

  useEffect(() => {
    window.dispatchEvent(new Event("spodazo-route"));
  }, [location]);

  useEffect(() => {
    if (location.startsWith("/admin")) return;
    recordVisit(location || "/");
  }, [location]);

  return (
    <Switch>
      <Route path="/" component={HomePage} />
      <Route path="/admin" component={AdminPage} />
      <Route path="/playlists/:id" component={PlaylistsRoute} />
      <Route path="/playlists" component={PlaylistsRoute} />
      <Route path="/song/:album/:track" component={SongRoute} />
      <Route path="/:slug" component={AlbumPage} />
    </Switch>
  );
}
