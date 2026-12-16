import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { watchAppUpdates } from "./lib/appUpdate";
import { dropLegacyAudioCaches } from "./lib/audioCache";
import { isNavigationReload, persistedSessionRestoreAllowed, restoreLastPlace, shouldKeepAddressHash } from "./lib/lastPlace";
import { prefetchHome, readCachedAlbums, readCachedSetup } from "./lib/homeCache";
import { prefetchCachedImages } from "./lib/images";
import { restorePalette } from "./lib/palette";
import { songAddressFromLocation, songSharePath } from "./lib/shareLink";
import { applySiteIcons } from "./lib/siteIcons";
import "./index.css";

const linkedSong = songAddressFromLocation(window.location.pathname, window.location.search);
if (linkedSong && !window.location.pathname.startsWith("/song/")) {
  window.history.replaceState(window.history.state, "", songSharePath(linkedSong.album, linkedSong.track));
}

restorePalette();
const cachedSetup = readCachedSetup();
if (cachedSetup) applySiteIcons(cachedSetup);
prefetchHome();
const cachedAlbums = readCachedAlbums();
prefetchCachedImages([
  cachedSetup?.logoUrl,
  cachedSetup?.collectionCoverUrl,
  ...cachedAlbums.map((album) => album.thumbUrl),
]);
void dropLegacyAudioCaches();
const allowSessionRestore = persistedSessionRestoreAllowed();
const lastPath = allowSessionRestore
  ? restoreLastPlace(window.location.pathname)
  : window.location.pathname;
if (lastPath !== window.location.pathname) {
  window.history.replaceState(window.history.state, "", lastPath + window.location.search + window.location.hash);
} else if (window.location.hash && !shouldKeepAddressHash(allowSessionRestore, isNavigationReload())) {
  window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
}
watchAppUpdates();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
