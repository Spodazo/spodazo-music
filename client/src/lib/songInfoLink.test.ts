import assert from "node:assert/strict";
import test from "node:test";
import { songInfoLink } from "./songInfoLink";

test("sung songs keep the lyrics and info link", () => {
  assert.equal(songInfoLink(false, ""), "Lyrics and info...");
  assert.equal(songInfoLink(false, "A note"), "Lyrics and info...");
});

test("instrumentals only link to info when an introduction exists", () => {
  assert.equal(songInfoLink(true, ""), null);
  assert.equal(songInfoLink(true, "Introduction\n\nA note about this piece."), "Info");
  assert.equal(songInfoLink(true, "See the book."), "Info");
});
