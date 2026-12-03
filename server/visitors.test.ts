import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { AddressInfo } from "node:net";
import express from "express";
import { registerRoutes } from "./routes";
import { sessionMiddleware } from "./session";
import { resetStoreForTests } from "./storage";
import { isAutomatedVisit, pagePath, resetVisitorsForTests, summarizeVisits, type Visit } from "./visitors";

test("automated visitors are recognised and ordinary browsers are not", () => {
  assert.equal(isAutomatedVisit("curl/8.0"), true);
  assert.equal(isAutomatedVisit("Mozilla/5.0 (compatible; QlyzeBot/1.0)"), true);
  assert.equal(isAutomatedVisit("Mozilla/5.0 (iPhone; CPU iPhone OS 13_2_3 like Mac OS X)"), true);
  assert.equal(
    isAutomatedVisit("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.6.2 Safari/605.1.15"),
    false,
  );
});

test("only public pages are counted", () => {
  assert.equal(pagePath("/echoes-of-storms"), "/echoes-of-storms");
  assert.equal(pagePath("/admin"), null);
  assert.equal(pagePath("/api/albums"), null);
  assert.equal(pagePath("https://spodazomusic.com"), null);
});

test("the summary leaves out the owner and scanners", () => {
  const visits: Visit[] = [
    visit("guest", "/", false, false),
    visit("guest", "/restored", false, false),
    visit("owner", "/", true, false),
    visit("scanner", "/", false, true),
  ];
  const summary = summarizeVisits(visits);
  assert.equal(summary.opens, 2);
  assert.equal(summary.people, 1);
  assert.equal(summary.yours, 1);
  assert.equal(summary.scanners, 1);
  assert.deepEqual(summary.pages.map((page) => page.path), ["/", "/restored"]);
});

test("a repeat of the same page within half an hour is one open", async () => {
  const previous = process.env.MUSIC_DATA_DIR;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spodazo-visits-"));
  process.env.MUSIC_DATA_DIR = dir;
  delete process.env.DATABASE_URL;
  resetStoreForTests();
  resetVisitorsForTests();
  const app = express();
  app.use(express.json());
  app.use(sessionMiddleware());
  registerRoutes(app);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const api = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const first = await fetch(`${api}/api/visits`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": safari },
      body: JSON.stringify({ path: "/" }),
    });
    const cookie = (first.headers.get("set-cookie") || "").split(";")[0];
    await fetch(`${api}/api/visits`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": safari, Cookie: cookie },
      body: JSON.stringify({ path: "/" }),
    });
    await fetch(`${api}/api/visits`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": safari, Cookie: cookie },
      body: JSON.stringify({ path: "/echoes-of-storms" }),
    });
    const saved = JSON.parse(fs.readFileSync(path.join(dir, "visits.json"), "utf8")) as { visits: Visit[] };
    assert.equal(saved.visits.length, 2);
  } finally {
    server.close();
    if (previous === undefined) delete process.env.MUSIC_DATA_DIR;
    else process.env.MUSIC_DATA_DIR = previous;
    resetVisitorsForTests();
    resetStoreForTests();
  }
});

const safari = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.6.2 Safari/605.1.15";

function visit(visitorId: string, visitPath: string, owner: boolean, bot: boolean): Visit {
  return { id: visitorId + visitPath, visitorId, path: visitPath, at: 1, owner, bot, browser: "Safari", country: "NZ" };
}
