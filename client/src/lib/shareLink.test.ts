import assert from "node:assert/strict";
import test from "node:test";
import { albumShareUrl, songSharePath, songShareUrl } from "./shareLink";

test("song share links use the album path and song hash", () => {
  assert.equal(songSharePath("echoes", "our-light"), "/echoes?song=our-light");
  assert.equal(
    songShareUrl("https://spodazomusic.com", "vision", "house-of-many-mansions"),
    "https://spodazomusic.com/vision?song=house-of-many-mansions",
  );
  assert.equal(
    songSharePath("heart-songs", "our-song", true),
    "/heart-songs?song=our-song",
  );
  assert.equal(albumShareUrl("https://spodazomusic.com/", "echoes-of-storms"), "https://spodazomusic.com/echoes-of-storms");
});
