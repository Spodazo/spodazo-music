import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  buildReloadUrl,
  isAdminArea,
  isCodeUpdate,
  readStoredRevision,
  shouldApplyUpdate,
  shouldHoldAppUpdate,
  shouldReloadForRevision,
  stripBuildParam,
  updateApplyMode,
  versionRevision,
  writeStoredRevision,
} from "./appUpdate";

test("shouldApplyUpdate waits for two different builds", () => {
  assert.equal(shouldApplyUpdate("", "abc"), false);
  assert.equal(shouldApplyUpdate("abc", "abc"), false);
  assert.equal(shouldApplyUpdate("abc", "def"), true);
});

test("versionRevision changes when songs or lyrics change without a deploy", () => {
  assert.equal(versionRevision({ build: "deploy1", catalog: "100" }), "deploy1:100");
  assert.equal(versionRevision({ build: "deploy1", catalog: "100" }), versionRevision({ build: "deploy1", catalog: "100" }));
  assert.notEqual(
    versionRevision({ build: "deploy1", catalog: "100" }),
    versionRevision({ build: "deploy1", catalog: "200" }),
  );
  assert.equal(shouldApplyUpdate("deploy1:100", "deploy1:200"), true);
  assert.equal(isCodeUpdate("deploy1:100", "deploy1:200"), false);
  assert.equal(isCodeUpdate("deploy1:100", "deploy2:100"), true);
  assert.equal(versionRevision({ build: "", catalog: "1" }), "");
});

test("buildReloadUrl stamps the full revision so a lyric or MP3 change cannot reuse the old page", () => {
  assert.equal(
    buildReloadUrl("https://spodazomusic.com/echoes-of-storms#armor-of-god", "railwaysha1234567890"),
    "/echoes-of-storms?_spodazo=railwaysha1234567890#armor-of-god",
  );
  assert.equal(
    buildReloadUrl("https://spodazomusic.com/echoes-of-storms#armor-of-god", "railwaysha1234567890:99"),
    "/echoes-of-storms?_spodazo=railwaysha1234567890-99#armor-of-god",
  );
});

test("stored revision remembers the build that last ran", () => {
  const session = new Map<string, string>();
  const local = new Map<string, string>();
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem(key: string) {
        return session.get(key) ?? null;
      },
      setItem(key: string, value: string) {
        session.set(key, value);
      },
    },
  });
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem(key: string) {
        return local.get(key) ?? null;
      },
      setItem(key: string, value: string) {
        local.set(key, value);
      },
    },
  });
  writeStoredRevision("build-a");
  assert.equal(readStoredRevision(), "build-a");
  session.clear();
  assert.equal(readStoredRevision(), "build-a");
  assert.equal(shouldApplyUpdate(readStoredRevision(), "build-b"), true);
});

test("stripBuildParam removes only the update stamp", () => {
  assert.equal(
    stripBuildParam("https://spodazomusic.com/echoes-of-storms?_spodazo=abc&x=1#armor-of-god"),
    "/echoes-of-storms?x=1#armor-of-god",
  );
  assert.equal(stripBuildParam("https://spodazomusic.com/admin"), "/admin");
});

test("a saved stamp still reloads when the page itself is older", () => {
  assert.equal(shouldReloadForRevision("deploy1:200", "deploy1:100", "deploy1:200"), true);
  assert.equal(shouldReloadForRevision("deploy1:200", "deploy1:200", "deploy1:200"), false);
  assert.equal(shouldReloadForRevision("", "", "deploy1:200"), false);
  assert.equal(shouldReloadForRevision("deploy1:100", "", "deploy1:200"), true);
});

test("visible idle clients cache-bust on deploy and on song, MP3, or lyric changes", () => {
  assert.equal(shouldHoldAppUpdate(false), false);
  assert.equal(shouldHoldAppUpdate(false, 8000), false);
  assert.equal(updateApplyMode("deploy1:100", "deploy1:200"), "reload");
  assert.equal(updateApplyMode("deploy1:100", "deploy2:100"), "reload");
  assert.equal(updateApplyMode("deploy1:100", "deploy1:100"), "none");
});

test("a playing or just-started song is never yanked by a full-page reload", () => {
  assert.equal(shouldHoldAppUpdate(true), true);
  assert.equal(shouldHoldAppUpdate(true, 8000), true);
  assert.equal(shouldHoldAppUpdate(false, 400), true);
  assert.equal(shouldHoldAppUpdate(false, 6000), false);
});

test("editing in admin holds the reload until the admin area closes", () => {
  assert.equal(isAdminArea("/admin"), true);
  assert.equal(isAdminArea("/admin/"), true);
  assert.equal(isAdminArea("/echoes-of-storms"), false);
  assert.equal(shouldHoldAppUpdate(false, 8000, "/admin"), true);
  assert.equal(shouldHoldAppUpdate(false, 8000, "/"), false);
  const src = readFileSync(new URL("./appUpdate.ts", import.meta.url), "utf8");
  assert.match(src, /spodazo-route/);
  assert.match(src, /leftAdmin/);
  assert.match(src, /isAdminArea\(window\.location\.pathname\)/);
});

test("a deploy or catalog cache-bust waits for active playback to pause or end", () => {
  const src = readFileSync(new URL("./appUpdate.ts", import.meta.url), "utf8");
  const apply = src.slice(src.indexOf("async function applyWhenIdle"), src.indexOf("async function check"));
  assert.match(apply, /updateApplyMode\(from, revision\) !== "reload"/);
  assert.match(apply, /applyCatalogRefresh\(\)/);
  assert.match(apply, /isBusy/);
  assert.match(apply, /pendingRevision = revision/);
  assert.match(apply, /await reloadNow\(revision\)/);
  assert.doesNotMatch(apply, /applyCatalog\(revision\)/);
  assert.match(src, /querySelectorAll\("audio"\)/);
  assert.match(src, /addEventListener\(\s*"play"/);
  assert.match(src, /addEventListener\(\s*"pause"/);
  assert.match(src, /addEventListener\(\s*"ended"/);
  assert.equal(updateApplyMode("deploy1:100", "deploy2:100"), "reload");
  assert.equal(updateApplyMode("deploy1:100", "deploy1:200"), "reload");
});

test("the HTML fallback updater cache-busts song and lyric changes too", () => {
  const html = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
  assert.match(html, /spodazo-music-app-rev/);
  assert.match(html, /\/api\/version\?t=/);
  assert.match(html, /location\.replace/);
  assert.match(html, /querySelectorAll\(["']audio["']\)/);
  assert.match(html, /audio\.paused/);
  assert.match(html, /pending/);
  assert.match(html, /addEventListener\(["']play["']/);
  assert.match(html, /addEventListener\(["']pause["']/);
  assert.match(html, /addEventListener\(["']ended["']/);
  assert.match(html, /spodazo-rev/);
  assert.match(html, /needsReload/);
  assert.match(html, /inAdmin\(\)/);
  assert.match(html, /spodazo-route/);
  assert.match(html, /leftAdmin/);
  assert.match(html, /setTimeout\(go, 800\)/);
  assert.doesNotMatch(html, /fromBuild === toBuild/);
});
