import assert from "node:assert/strict";
import test from "node:test";
import { isVerseChorusRefrainLabel, lyricLines, lyricSectionLabel, lyricsWithoutVerseChorusRefrain } from "./lyrics";

test("section labels drop square brackets and stay headings", () => {
  const lines = lyricLines(`[Verse 1]
Blessed the man who trusts the Lord,
whose hope in Him is stayed;

[Chorus]
He does not fear when heat shall come,
[Bridge — Spoken Word]
[Acoustic Guitar Ensemble Break]`);

  assert.deepEqual(
    lines.filter((line) => line.heading).map((line) => line.text),
    [],
  );
  assert.equal(lines.some((line) => line.text.includes("[") || line.text.includes("]")), false);
  assert.deepEqual(lines[0], {
    heading: false,
    text: "Blessed the man who trusts the Lord,",
  });
  assert.equal(lines[2].text, "");
});

test("code that mentions a section word is not a lyric label", () => {
  assert.equal(isVerseChorusRefrainLabel("instrumental?: boolean;"), false);
  assert.equal(isVerseChorusRefrainLabel("instrumental: true,"), false);
  assert.equal(isVerseChorusRefrainLabel("instrumental: Boolean(track.instrumental),"), false);
});

test("named sections without brackets are still headings", () => {
  assert.equal(lyricSectionLabel("Chorus"), "Chorus");
  assert.equal(lyricSectionLabel("  Verse 2  "), "Verse 2");
  assert.equal(lyricSectionLabel("like a tree beside the stream,"), null);
});

test("verse, chorus, and refrain labels are removed and the words stay", () => {
  const cleaned = lyricsWithoutVerseChorusRefrain(`[Verse 1]
Be Thou my vision, O Lord of my heart,

[Refrain]
Still be my vision, O Ruler of all.

Chorus 2
Great King of Glory, my treasure Thou art.

[Bridge — Spoken Word]
I will remember.`);
  assert.equal(cleaned.includes("Verse"), false);
  assert.equal(cleaned.includes("Refrain"), false);
  assert.equal(cleaned.includes("Chorus"), false);
  assert.equal(cleaned.includes("Bridge"), false);
  assert.match(cleaned, /Be Thou my vision/);
  assert.match(cleaned, /Still be my vision/);
  assert.match(cleaned, /Great King of Glory/);
  assert.match(cleaned, /I will remember\./);
});

test("speaker labels, scripture headings, and other section labels are removed", () => {
  const cleaned = lyricsWithoutVerseChorusRefrain(`[Spoken Word — Brody KInloch]
The heavens declare the glory of God.

Genesis 1

John 1: 1-4
In the beginning was the Word.

Pre-Chorus
The past is a record that's already played

Final Chorus
Happy birthday — your song's just begun

—
The steadfast love of the Lord never ceases`);
  assert.equal(cleaned.includes("Spoken Word"), false);
  assert.equal(cleaned.includes("Brody KInloch"), false);
  assert.equal(cleaned.includes("Genesis"), false);
  assert.equal(cleaned.includes("John 1"), false);
  assert.equal(cleaned.includes("Pre-Chorus"), false);
  assert.equal(cleaned.includes("Final Chorus"), false);
  assert.equal(cleaned.split("\n").some((line) => line.trim() === "—"), false);
  assert.match(cleaned, /The heavens declare the glory of God\./);
  assert.match(cleaned, /In the beginning was the Word\./);
  assert.match(cleaned, /The past is a record that's already played/);
  assert.match(cleaned, /Happy birthday — your song's just begun/);
  assert.match(cleaned, /The steadfast love of the Lord never ceases/);
});
