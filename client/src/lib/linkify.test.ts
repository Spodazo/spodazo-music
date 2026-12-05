import assert from "node:assert/strict";
import test from "node:test";
import { linkify } from "./linkify";

test("a web address in an introduction becomes a link", () => {
  const parts = linkify("See our Sing-along Book here:\nhttps://books.spodazo.com/Rudolph");
  assert.deepEqual(parts, [
    { type: "text", value: "See our Sing-along Book here:\n" },
    { type: "link", href: "https://books.spodazo.com/Rudolph", value: "https://books.spodazo.com/Rudolph" },
  ]);
});

test("punctuation after a link stays outside the address", () => {
  const parts = linkify("Read https://books.spodazo.com/Rudolph.");
  assert.equal(parts[1]?.type, "link");
  assert.equal(parts[1]?.type === "link" ? parts[1].href : "", "https://books.spodazo.com/Rudolph");
  assert.deepEqual(parts[2], { type: "text", value: "." });
});
