import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import sharp from "sharp";
import test from "node:test";
import { execFile } from "child_process";
import { promisify } from "util";
import { assetVersion, audioFileVersion, audioUrl, bumpContentRevision, COLLECTION_COVER_WIDTH, contentRevision, convertStoredImages, convertUploadedImage, encodeIco, ensureMobileBoost, FAVICON_PUBLIC_FILES, faviconPublicPath, formatDuration, HOME_CARD_WIDTH, imageUrl, isVbrMp3, LIST_THUMB_WIDTH, mp3DataOffset, mp3DurationSeconds, mp3SampleRate, parseImageWidth, prepareFaviconSet, prepareMp3, preparedImagePath, readyMobileBoost, removeSongFile, shouldConvertImageUpload, shouldStripAudioUpload, stripMp3Tags, stripUploadedSong, trackDownloadName, trimWhiteMargins, warmHomeCardImages, xingFrameLength } from "./media";

function mpegFrame(header: number[], size: number, fill = 0x22) {
  const frame = Buffer.alloc(size, fill);
  frame[0] = header[0];
  frame[1] = header[1];
  frame[2] = header[2];
  frame[3] = header[3];
  return frame;
}

const CBR192 = [0xff, 0xfb, 0xb4, 0x44];
const VBR320 = [0xff, 0xfb, 0xe4, 0x64];
const VBR160 = [0xff, 0xfb, 0xa4, 0x64];

test("media urls stay on this app", () => {
  const v = assetVersion();
  assert.equal(imageUrl("Echoes of the Storm.webp"), `/media/images/Echoes%20of%20the%20Storm.webp?v=${v}`);
  assert.equal(
    imageUrl("Echoes of the Storm.webp", HOME_CARD_WIDTH),
    `/media/images/Echoes%20of%20the%20Storm.webp?v=${v}&w=${HOME_CARD_WIDTH}`,
  );
  assert.equal(imageUrl("Echoes of the Storm.webp", 99), `/media/images/Echoes%20of%20the%20Storm.webp?v=${v}`);
  assert.match(
    audioUrl("Echoes of the Storm (Job 5).mp3"),
    new RegExp(`^/media/audio/Echoes%20of%20the%20Storm%20\\(Job%205\\)\\.mp3/play\\?v=${v}(-\\d+)?$`),
  );
  assert.equal(imageUrl(""), "");
  assert.equal(audioUrl(""), "");
  assert.equal(parseImageWidth("720"), 720);
  assert.equal(parseImageWidth("360"), LIST_THUMB_WIDTH);
  assert.equal(parseImageWidth("99"), undefined);
});

test("audioUrl stamps the file mtime so a replaced MP3 cannot reuse an immutable URL", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "spodazo-audio-v-"));
  const previous = process.env.MUSIC_DATA_DIR;
  process.env.MUSIC_DATA_DIR = root;
  try {
    const songs = path.join(root, "songs");
    fs.mkdirSync(songs, { recursive: true });
    const name = "Revised.mp3";
    const full = path.join(songs, name);
    fs.writeFileSync(full, Buffer.concat([mpegFrame(CBR192, 627), mpegFrame(CBR192, 627)]));
    const first = audioUrl(name);
    assert.match(first, new RegExp(`^/media/audio/Revised\\.mp3/play\\?v=${assetVersion()}-\\d+$`));
    const firstStamp = audioFileVersion(name);
    const later = new Date(Date.now() + 2000);
    fs.utimesSync(full, later, later);
    assert.notEqual(audioFileVersion(name), firstStamp);
    assert.notEqual(audioUrl(name), first);
    assert.equal(removeSongFile(name), true);
    assert.equal(fs.existsSync(full), false);
  } finally {
    if (previous === undefined) delete process.env.MUSIC_DATA_DIR;
    else process.env.MUSIC_DATA_DIR = previous;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("contentRevision bumps when catalog media changes", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "spodazo-rev-"));
  const previous = process.env.MUSIC_DATA_DIR;
  process.env.MUSIC_DATA_DIR = root;
  try {
    assert.equal(contentRevision(), "0");
    const first = bumpContentRevision();
    assert.equal(contentRevision(), first);
    const second = bumpContentRevision();
    assert.notEqual(second, first);
    assert.equal(contentRevision(), second);
  } finally {
    if (previous === undefined) delete process.env.MUSIC_DATA_DIR;
    else process.env.MUSIC_DATA_DIR = previous;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("trackDownloadName keeps the live MP3 filename", () => {
  assert.equal(trackDownloadName({ file: "Our Light.mp3", title: "Our Light" }), "Our Light.mp3");
  assert.equal(trackDownloadName({ file: "", title: "Our Light" }), "Our Light.mp3");
});

test("iPhone songs must be 44.1 kHz, and the live files are 48 kHz", () => {
  const at48 = Buffer.alloc(8);
  at48.set([0xff, 0xfb, 0xb4, 0x44]);
  const at441 = Buffer.alloc(8);
  at441.set([0xff, 0xfb, 0xb0, 0x44]);
  assert.equal(mp3SampleRate(at48), 48000);
  assert.equal(mp3SampleRate(at441), 44100);
});

test("a 48 kHz upload is resampled to 44.1 before it can scratch on iPhone", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "spodazo-resample-"));
  const previous = process.env.MUSIC_DATA_DIR;
  process.env.MUSIC_DATA_DIR = root;
  const songs = path.join(root, "songs");
  fs.mkdirSync(songs);
  const file = path.join(songs, "carol.mp3");
  try {
    await promisify(execFile)("ffmpeg", [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=0.4",
      "-ar",
      "48000",
      "-codec:a",
      "libmp3lame",
      "-b:a",
      "192k",
      file,
    ]);
    assert.equal(mp3SampleRate(fs.readFileSync(file)), 48000);
    await stripUploadedSong("carol.mp3");
    const prepared = fs.readFileSync(file);
    assert.equal(mp3SampleRate(prepared), 44100);
    assert.equal(prepared.subarray(0, 3).toString("ascii") === "ID3", false);
    if (isVbrMp3(prepared)) assert.ok(xingFrameLength(prepared, 0) > 0);
  } finally {
    if (previous === undefined) delete process.env.MUSIC_DATA_DIR;
    else process.env.MUSIC_DATA_DIR = previous;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("mp3DataOffset skips an ID3v2 tag and leaves a raw MP3 alone", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spodazo-mp3-"));
  const raw = path.join(dir, "raw.mp3");
  const tagged = path.join(dir, "tagged.mp3");
  const audio = Buffer.from([0xff, 0xfb, 0x54, 0x00, ...Array(200).fill(0)]);
  fs.writeFileSync(raw, audio);
  const payload = Buffer.alloc(100, 0x41);
  const size = Buffer.from([
    (payload.length >> 21) & 0x7f,
    (payload.length >> 14) & 0x7f,
    (payload.length >> 7) & 0x7f,
    payload.length & 0x7f,
  ]);
  fs.writeFileSync(tagged, Buffer.concat([Buffer.from("ID3\u0003\u0000\u0000"), size, payload, audio]));
  assert.equal(mp3DataOffset(raw), 0);
  assert.equal(mp3DataOffset(tagged), 10 + payload.length);
});

test("stripMp3Tags removes tags only when the audio frame is still valid", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spodazo-mp3-"));
  const tagged = path.join(dir, "tagged.mp3");
  const audio = Buffer.from([0xff, 0xfb, 0x54, 0x00, ...Array(1200).fill(0)]);
  const payload = Buffer.alloc(80, 0x41);
  const size = Buffer.from([
    (payload.length >> 21) & 0x7f,
    (payload.length >> 14) & 0x7f,
    (payload.length >> 7) & 0x7f,
    payload.length & 0x7f,
  ]);
  const footer = Buffer.concat([Buffer.from("TAG"), Buffer.alloc(125, 0x20)]);
  fs.writeFileSync(tagged, Buffer.concat([Buffer.from("ID3\u0003\u0000\u0000"), size, payload, audio, footer]));
  assert.equal(stripMp3Tags(tagged), true);
  const cleaned = fs.readFileSync(tagged);
  assert.deepEqual(cleaned.subarray(0, 4), Buffer.from([0xff, 0xfb, 0x54, 0x00]));
  assert.equal(cleaned.length, audio.length);
  assert.equal(stripMp3Tags(tagged), false);
  assert.equal(mp3DataOffset(tagged), 0);
});

test("CBR songs lose Xing so Safari does not play the header as a scratch", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spodazo-mp3-"));
  const file = path.join(dir, "horsemen.mp3");
  const xing = Buffer.alloc(576, 0);
  xing[0] = 0xff;
  xing[1] = 0xfb;
  xing[2] = 0xb4;
  xing.write("Xing", 36);
  const audio = Buffer.concat([mpegFrame(CBR192, 576), mpegFrame(CBR192, 576)]);
  fs.writeFileSync(file, Buffer.concat([xing, audio]));
  assert.equal(mp3DataOffset(file), 0);
  assert.equal(prepareMp3(file), true);
  const cleaned = fs.readFileSync(file);
  assert.deepEqual(cleaned.subarray(0, 4), Buffer.from(CBR192));
  assert.equal(cleaned.length, audio.length);
  assert.equal(xingFrameLength(cleaned, 0), 0);
});

test("VBR songs like Echoes get a Xing map back so Safari can decode them", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spodazo-mp3-"));
  const file = path.join(dir, "echoes.mp3");
  const audio = Buffer.concat([mpegFrame(VBR320, 960), mpegFrame(VBR160, 480), mpegFrame(VBR320, 960)]);
  fs.writeFileSync(file, audio);
  assert.equal(isVbrMp3(audio), true);
  assert.equal(xingFrameLength(audio, 0), 0);
  assert.equal(prepareMp3(file), true);
  const prepared = fs.readFileSync(file);
  const xing = xingFrameLength(prepared, 0);
  assert.ok(xing > 0);
  assert.deepEqual(prepared.subarray(xing, xing + 4), Buffer.from(VBR320));
  assert.equal(prepareMp3(file), false);
});

test("Suno comment and where-from URL tags are stripped from uploads", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spodazo-mp3-"));
  const file = path.join(dir, "heavens.mp3");
  const audio = Buffer.concat([mpegFrame(CBR192, 576), mpegFrame(CBR192, 576)]);
  const payload = Buffer.from("COMM made with suno; id=ee22cdec\0WOAF blob:https://suno.com/b89ed6ae");
  const size = Buffer.from([
    (payload.length >> 21) & 0x7f,
    (payload.length >> 14) & 0x7f,
    (payload.length >> 7) & 0x7f,
    payload.length & 0x7f,
  ]);
  const commentTail = Buffer.concat([Buffer.from("TAG"), Buffer.alloc(125, 0x20)]);
  fs.writeFileSync(file, Buffer.concat([Buffer.from("ID3\u0003\u0000\u0000"), size, payload, audio, commentTail]));
  assert.equal(prepareMp3(file), true);
  const cleaned = fs.readFileSync(file);
  assert.equal(cleaned.includes(Buffer.from("suno")), false);
  assert.equal(cleaned.includes(Buffer.from("COMM")), false);
  assert.equal(cleaned.includes(Buffer.from("WOAF")), false);
  assert.equal(cleaned.includes(Buffer.from("TAG")), false);
  assert.deepEqual(cleaned.subarray(0, 4), Buffer.from(CBR192));
});

test("ID3v2 footers do not leave Suno comments on the file", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spodazo-mp3-"));
  const file = path.join(dir, "footer.mp3");
  const audio = Buffer.concat([mpegFrame(CBR192, 576), mpegFrame(CBR192, 576)]);
  const payload = Buffer.from("made with suno; created=2026-09-18");
  const size = [
    (payload.length >> 21) & 0x7f,
    (payload.length >> 14) & 0x7f,
    (payload.length >> 7) & 0x7f,
    payload.length & 0x7f,
  ];
  const head = Buffer.from([0x49, 0x44, 0x33, 0x04, 0x00, 0x10, ...size]);
  const foot = Buffer.from([0x33, 0x44, 0x49, 0x04, 0x00, 0x10, ...size]);
  fs.writeFileSync(file, Buffer.concat([head, payload, foot, audio]));
  assert.equal(mp3DataOffset(file), head.length + payload.length + foot.length);
  assert.equal(prepareMp3(file), true);
  const cleaned = fs.readFileSync(file);
  assert.equal(cleaned.includes(Buffer.from("suno")), false);
  assert.deepEqual(cleaned.subarray(0, 4), Buffer.from(CBR192));
});

test("VBR uploads keep an existing Xing header and only lose ID3", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spodazo-mp3-"));
  const file = path.join(dir, "upload.mp3");
  const xing = Buffer.alloc(384, 0);
  xing[0] = 0xff;
  xing[1] = 0xfb;
  xing[2] = 0x94;
  xing[3] = 0x64;
  xing.write("Xing", 36);
  const audio = Buffer.concat([mpegFrame(VBR320, 960), mpegFrame(VBR160, 480)]);
  const payload = Buffer.alloc(40, 0x41);
  const size = Buffer.from([
    (payload.length >> 21) & 0x7f,
    (payload.length >> 14) & 0x7f,
    (payload.length >> 7) & 0x7f,
    payload.length & 0x7f,
  ]);
  fs.writeFileSync(file, Buffer.concat([Buffer.from("ID3\u0003\u0000\u0000"), size, payload, xing, audio]));
  assert.equal(mp3DataOffset(file), 10 + payload.length);
  assert.equal(prepareMp3(file), true);
  const prepared = fs.readFileSync(file);
  assert.ok(xingFrameLength(prepared, 0) > 0);
  assert.deepEqual(prepared.subarray(0, 4), Buffer.from([0xff, 0xfb, 0x94, 0x64]));
});

test("formatDuration skips sub-second lengths", () => {
  assert.equal(formatDuration(0), "");
  assert.equal(formatDuration(0.4), "");
  assert.equal(formatDuration(61), "1:01");
  assert.equal(formatDuration(421), "7:01");
});

test("CBR duration comes from bitrate and file size", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spodazo-mp3-"));
  const file = path.join(dir, "cbr.mp3");
  const frames = Array.from({ length: 84 }, () => mpegFrame(CBR192, 576));
  fs.writeFileSync(file, Buffer.concat(frames));
  const seconds = mp3DurationSeconds(file);
  assert.ok(Math.abs(seconds - 2.016) < 0.02);
  assert.equal(formatDuration(seconds), "0:02");
});

test("VBR duration comes from the Xing frame count", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spodazo-mp3-"));
  const file = path.join(dir, "vbr.mp3");
  const xing = Buffer.alloc(576, 0);
  xing[0] = 0xff;
  xing[1] = 0xfb;
  xing[2] = 0xb4;
  xing[3] = 0x44;
  xing.write("Xing", 36);
  xing.writeUInt32BE(1, 40);
  xing.writeUInt32BE(417, 44);
  fs.writeFileSync(file, Buffer.concat([xing, mpegFrame(VBR160, 480)]));
  const seconds = mp3DurationSeconds(file);
  assert.ok(Math.abs(seconds - 10.008) < 0.02);
  assert.equal(formatDuration(seconds), "0:10");
});

test("shouldStripAudioUpload matches every future song upload", () => {
  assert.equal(shouldStripAudioUpload({ fieldname: "audio", mimetype: "audio/mpeg", originalname: "Song.mp3" }), true);
  assert.equal(shouldStripAudioUpload({ fieldname: "file", mimetype: "audio/mp3", originalname: "Song" }), true);
  assert.equal(shouldStripAudioUpload({ fieldname: "track", mimetype: "application/octet-stream", originalname: "Hymn.mp3" }), true);
  assert.equal(shouldStripAudioUpload({ fieldname: "artwork", mimetype: "image/webp", originalname: "Cover.webp" }), false);
});

test("shouldConvertImageUpload matches album and song artwork", () => {
  assert.equal(shouldConvertImageUpload({ fieldname: "hero", mimetype: "image/jpeg", originalname: "Portrait.jpg" }), true);
  assert.equal(shouldConvertImageUpload({ fieldname: "thumb", mimetype: "image/png", originalname: "Cover.png" }), true);
  assert.equal(shouldConvertImageUpload({ fieldname: "artwork", mimetype: "application/octet-stream", originalname: "Song.tif" }), true);
  assert.equal(shouldConvertImageUpload({ fieldname: "audio", mimetype: "audio/mpeg", originalname: "Song.mp3" }), false);
});

test("preparedImagePath writes a card-sized WebP once", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spodazo-thumbs-"));
  process.env.MUSIC_DATA_DIR = dir;
  const source = path.join(dir, "Cover.webp");
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  fs.writeFileSync(path.join(dir, "Cover.png"), png);
  const name = await convertUploadedImage("Cover.png", dir);
  const full = path.join(dir, name);
  const first = await preparedImagePath(full, HOME_CARD_WIDTH);
  const second = await preparedImagePath(full, HOME_CARD_WIDTH);
  assert.equal(first, second);
  assert.notEqual(first, full);
  const webp = fs.readFileSync(first);
  assert.equal(webp.subarray(0, 4).toString("ascii"), "RIFF");
});

test("warmHomeCardImages writes card thumbs without blocking missing files", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spodazo-warm-"));
  process.env.MUSIC_DATA_DIR = dir;
  const images = path.join(dir, "images");
  fs.mkdirSync(images, { recursive: true });
  const pixels = Buffer.alloc(320 * 320 * 3, 0x44);
  for (let i = 0; i < pixels.length; i += 3) pixels[i] = i % 256;
  await sharp(pixels, { raw: { width: 320, height: 320, channels: 3 } })
    .webp({ quality: 80 })
    .toFile(path.join(images, "Cover.webp"));
  await warmHomeCardImages([{ thumb: "Cover.webp", heroPortrait: "missing.webp" }], ["also-missing.webp"]);
  const thumbs = fs.readdirSync(path.join(dir, "image-thumbs"));
  assert.equal(thumbs.some((file) => file.includes(`${HOME_CARD_WIDTH}-`) && file.endsWith(".webp")), true);
  assert.equal(thumbs.some((file) => file.includes(`${LIST_THUMB_WIDTH}-`) && file.endsWith(".webp")), true);
  assert.equal(thumbs.some((file) => file.includes(`${COLLECTION_COVER_WIDTH}-`) && file.endsWith(".webp")), true);
});

test("convertUploadedImage stores album art as WebP", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spodazo-img-"));
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  fs.writeFileSync(path.join(dir, "Cover.png"), png);
  const name = await convertUploadedImage("Cover.png", dir);
  assert.equal(name, "Cover.webp");
  assert.equal(fs.existsSync(path.join(dir, "Cover.png")), false);
  const webp = fs.readFileSync(path.join(dir, "Cover.webp"));
  assert.equal(webp.subarray(0, 4).toString("ascii"), "RIFF");
  assert.equal(webp.subarray(8, 12).toString("ascii"), "WEBP");
});

test("convertStoredImages turns leftover PNG covers into WebP", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spodazo-img-"));
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  fs.writeFileSync(path.join(dir, "Horsemens Praise.png"), png);
  fs.writeFileSync(path.join(dir, "favicon-32.png"), png);
  fs.writeFileSync(path.join(dir, "Keep.webp"), Buffer.from("RIFF....WEBP"));
  const renamed = await convertStoredImages(dir);
  assert.equal(renamed.get("Horsemens Praise.png"), "Horsemens Praise.webp");
  assert.equal(renamed.has("favicon-32.png"), false);
  assert.equal(fs.existsSync(path.join(dir, "Horsemens Praise.png")), false);
  assert.equal(fs.existsSync(path.join(dir, "Horsemens Praise.webp")), true);
  assert.equal(fs.existsSync(path.join(dir, "favicon-32.png")), true);
});

test("encodeIco writes an ICO header and PNG entries", async () => {
  const png = await sharp({
    create: { width: 16, height: 16, channels: 4, background: { r: 20, g: 80, b: 40, alpha: 1 } },
  })
    .png()
    .toBuffer();
  const ico = encodeIco([png]);
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt16LE(4), 1);
  assert.equal(ico.readUInt8(6), 16);
  assert.equal(ico.readUInt8(7), 16);
  assert.equal(ico[22], 0x89);
  assert.equal(ico.subarray(23, 26).toString("ascii"), "PNG");
});

test("prepareFaviconSet writes every browser icon size from any source image", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spodazo-favicon-"));
  process.env.MUSIC_DATA_DIR = dir;
  const images = path.join(dir, "images");
  fs.mkdirSync(images, { recursive: true });
  const pixels = Buffer.alloc(240 * 180 * 3, 0x44);
  for (let i = 0; i < pixels.length; i += 3) pixels[i] = i % 256;
  await sharp(pixels, { raw: { width: 240, height: 180, channels: 3 } })
    .jpeg({ quality: 80 })
    .toFile(path.join(images, "Mark.jpg"));
  const written = await prepareFaviconSet("Mark.jpg");
  assert.deepEqual(written, [...FAVICON_PUBLIC_FILES]);
  for (const name of FAVICON_PUBLIC_FILES) {
    const full = faviconPublicPath(name);
    assert.ok(full, name);
    assert.ok(fs.statSync(full!).size > 32, name);
  }
  const png32 = await sharp(faviconPublicPath("favicon-32x32.png")!).metadata();
  assert.equal(png32.width, 32);
  assert.equal(png32.height, 32);
  assert.equal(png32.format, "png");
  const apple = await sharp(faviconPublicPath("apple-touch-icon.png")!).metadata();
  assert.equal(apple.width, 180);
  const chrome = await sharp(faviconPublicPath("android-chrome-512x512.png")!).metadata();
  assert.equal(chrome.width, 512);
  const ico = fs.readFileSync(faviconPublicPath("favicon.ico")!);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt16LE(4), 3);
  assert.equal(faviconPublicPath("nope.png"), null);
});

test("trimWhiteMargins removes a white mat and keeps the artwork", async () => {
  const width = 200;
  const height = 160;
  const raw = Buffer.alloc(width * height * 3, 255);
  for (let y = 12; y < height - 12; y += 1) {
    for (let x = 16; x < width - 16; x += 1) {
      const i = (y * width + x) * 3;
      raw[i] = 180;
      raw[i + 1] = 40;
      raw[i + 2] = 40;
    }
  }
  const png = await sharp(raw, { raw: { width, height, channels: 3 } }).png().toBuffer();
  const fitted = await trimWhiteMargins(png);
  const meta = await sharp(fitted).metadata();
  assert.ok((meta.width || 0) < width);
  assert.ok((meta.height || 0) < height);
  assert.ok((meta.width || 0) >= 120);
  assert.ok((meta.height || 0) >= 96);
});

test("a phone boost is a louder copy and leaves the stored song alone", async () => {
  const exec = promisify(execFile);
  try {
    await exec("ffmpeg", ["-version"]);
  } catch {
    return;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spodazo-boost-"));
  const previous = process.env.MUSIC_DATA_DIR;
  process.env.MUSIC_DATA_DIR = dir;
  const source = path.join(dir, "quiet.mp3");
  try {
    await exec("ffmpeg", [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=1:sample_rate=44100",
      "-af",
      "volume=-20dB",
      "-codec:a",
      "libmp3lame",
      "-q:a",
      "2",
      source,
    ]);
    const before = await meanVolume(source);
    const sourceBytes = fs.readFileSync(source);
    const boosted = await ensureMobileBoost(source);
    assert.ok(boosted);
    assert.notEqual(boosted, source);
    assert.equal(readyMobileBoost(source), boosted);
    const after = await meanVolume(boosted);
    assert.ok(after > before + 4, `expected a louder phone copy, before ${before} after ${after}`);
    assert.deepEqual(fs.readFileSync(source), sourceBytes);
  } finally {
    if (previous === undefined) delete process.env.MUSIC_DATA_DIR;
    else process.env.MUSIC_DATA_DIR = previous;
  }
});

async function meanVolume(file: string): Promise<number> {
  const { stderr } = await promisify(execFile)(
    "ffmpeg",
    ["-hide_banner", "-i", file, "-af", "volumedetect", "-f", "null", "-"],
    { encoding: "utf8" },
  );
  const match = stderr.match(/mean_volume:\s*(-?\d+(?:\.\d+)?) dB/);
  assert.ok(match, stderr);
  return Number(match[1]);
}
