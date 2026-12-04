import assert from "node:assert/strict";
import test from "node:test";
import { htmlWithSharePreview } from "./sharePreview";

test("share preview puts the cover in the first HTML, not the app icon", () => {
  const html = `<head><title>Spodazo Music</title>
    <link rel="apple-touch-icon" href="/touch-site.png" />
  </head>`;
  const preview = {
    title: "Restored",
    description: "Songs of contemplation",
    image: "https://spodazomusic.com/media/share/album/restored.jpg",
    icon: "https://spodazomusic.com/media/share/album/restored.png",
    url: "https://spodazomusic.com/restored",
  };
  const next = htmlWithSharePreview(html, preview);
  assert.match(next, /<title>Restored<\/title>/);
  assert.match(next, /<head>\s*<meta property="og:image" content="https:\/\/spodazomusic.com\/media\/share\/album\/restored.jpg"/);
  assert.match(next, /apple-touch-icon" href="https:\/\/spodazomusic.com\/media\/share\/album\/restored.png"/);
  assert.equal(next.includes("/touch-site.png"), false);
  assert.equal(htmlWithSharePreview(html, null), html);
});
