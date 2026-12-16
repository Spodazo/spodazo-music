import assert from "node:assert/strict";
import test from "node:test";
import { albumShareUrl, songAddressFromLocation, songSharePath, songShareUrl } from "./shareLink";

test("song share links open that song, not the album", () => {
  assert.equal(songSharePath("come-see-the-child", "rudolph-the-red-nosed-reindeer"), "/song/come-see-the-child/rudolph-the-red-nosed-reindeer");
  assert.equal(
    songShareUrl("https://spodazomusic.com", "vision", "house-of-many-mansions"),
    "https://spodazomusic.com/song/vision/house-of-many-mansions",
  );
  assert.equal(
    songSharePath("heart-songs", "our-song", true),
    "/song/heart-songs/our-song",
  );
  assert.equal(albumShareUrl("https://spodazomusic.com/", "echoes-of-storms"), "https://spodazomusic.com/echoes-of-storms");
});

test("an older album link with ?song= still names that song", () => {
  assert.deepEqual(
    songAddressFromLocation("/come-see-the-child", "?song=rudolph-the-red-nosed-reindeer"),
    { album: "come-see-the-child", track: "rudolph-the-red-nosed-reindeer" },
  );
  assert.deepEqual(
    songAddressFromLocation("/song/come-see-the-child/rudolph-the-red-nosed-reindeer"),
    { album: "come-see-the-child", track: "rudolph-the-red-nosed-reindeer" },
  );
  assert.equal(songAddressFromLocation("/come-see-the-child"), null);
});
