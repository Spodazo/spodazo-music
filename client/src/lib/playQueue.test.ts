import assert from "node:assert/strict";
import test from "node:test";
import { indexAfterTrackEnd, syncPlaybackLoop } from "./playQueue";

test("a song ends and stops unless Play All is on", () => {
  assert.equal(indexAfterTrackEnd(0, 4, false), null);
  assert.equal(indexAfterTrackEnd(2, 4, false), null);
  assert.equal(indexAfterTrackEnd(0, 4, true), 1);
  assert.equal(indexAfterTrackEnd(2, 4, true), 3);
  assert.equal(indexAfterTrackEnd(3, 4, true), null);
});

test("Play All can clear a leftover song loop", () => {
  const audio = { loop: true };
  syncPlaybackLoop(audio, false);
  assert.equal(audio.loop, false);
  syncPlaybackLoop(audio, true);
  assert.equal(audio.loop, true);
});
