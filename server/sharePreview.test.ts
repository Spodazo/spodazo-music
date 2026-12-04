import assert from "node:assert/strict";
import test from "node:test";
import { htmlWithSharePreview } from "./sharePreview";

test("share preview puts the cover in the first HTML, not the app icon", () => {
  const html = "<head><title>Spodazo Music</title></head>";
  const next = htmlWithSharePreview(html, {
    title: "Restored",
    description: "Songs of contemplation",
    image: "https://spodazomusic.com/media/share/restored.jpg",
    url: "https://spodazomusic.com/restored",
  });
  assert.match(next, /<title>Restored<\/title>/);
  assert.match(next, /property="og:image" content="https:\/\/spodazomusic.com\/media\/share\/restored.jpg"/);
  assert.equal(next.includes("apple-touch-icon"), false);
  assert.equal(htmlWithSharePreview(html, null), html);
});
