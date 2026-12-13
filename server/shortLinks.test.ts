import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildShortLinkUrl,
  createFileShortLinks,
  ensureShortLinkForFile,
  slugFromFileName,
} from "./shortLinks";

test("a file name becomes the short path, without an extra prefix", () => {
  assert.equal(
    slugFromFileName("Sharifa_and_Shakayla_Final_No_Shells_2000x1520mm.png"),
    "sharifa-and-shakayla-final-no-shells-2000x1520mm",
  );
  const url = buildShortLinkUrl("sharifa-and-shakayla-final-no-shells-2000x1520mm");
  assert.equal(url.endsWith("/link/sharifa-and-shakayla-final-no-shells-2000x1520mm"), true);
  assert.equal(url.startsWith("https://"), true);
});

test("the same file name refreshes the download address", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spodazo-short-"));
  const store = createFileShortLinks(path.join(dir, "short-links.json"));
  const first = await ensureShortLinkForFile(store, "Song.wav", "https://example.com/old");
  const second = await ensureShortLinkForFile(store, "Song.wav", "https://example.com/new");
  assert.equal(first.slug, "song");
  assert.equal(second.slug, "song");
  assert.equal(second.targetUrl, "https://example.com/new");
  assert.equal((await store.bySlug("song"))?.targetUrl, "https://example.com/new");
});
