import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  attachmentDisposition,
  buildShortLinkUrl,
  createFileShortLinks,
  directFileRequest,
  downloadPage,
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

test("an iCloud share page becomes the original file, not the cloud page", () => {
  const inner = "https://cvws.icloud-content.com/B/abc/${uk}?o=1&k=${uk}";
  const page = `https://www.icloud.com/attachment/?u=${encodeURIComponent(inner)}&uk=SECRET&f=Photo.png&sz=10`;
  const direct = directFileRequest(page);
  assert.equal(direct?.fileName, "Photo.png");
  assert.equal(direct?.url.includes("icloud.com/attachment"), false);
  assert.equal(direct?.url.startsWith("https://cvws.icloud-content.com/"), true);
  assert.equal(direct?.url.includes("${uk}"), false);
  assert.equal(direct?.url.includes("k=SECRET"), true);
  assert.match(attachmentDisposition("Photo.png"), /filename="Photo\.png"/);
});

test("the download page appears before the file", () => {
  const page = downloadPage("sharifa-and-shakayla", "Photo.png");
  assert.match(page, /Spodazo is downloading…/);
  assert.match(page, /Photo\.png/);
  assert.match(page, /\/link\/sharifa-and-shakayla\/file/);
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
