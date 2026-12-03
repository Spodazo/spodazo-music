import { randomUUID } from "crypto";
import fs from "fs";
import path from "path";
import type { Request, Response } from "express";
import pg from "pg";
import { dataDir, ensureDataDirs } from "./paths";

const COOKIE = "spodazo.visitor";
const YEAR_MS = 365 * 24 * 60 * 60 * 1000;
const REPEAT_MS = 30 * 60 * 1000;
const FILE_NAME = "visits.json";

export type Visit = {
  id: string;
  visitorId: string;
  path: string;
  at: number;
  owner: boolean;
  bot: boolean;
  browser: string;
  country: string;
};

type VisitFile = { owners: string[]; visits: Visit[] };

export type VisitSummary = {
  since: string | null;
  opens: number;
  people: number;
  yours: number;
  scanners: number;
  pages: Array<{ path: string; opens: number }>;
  recent: Array<{ at: string; path: string; browser: string; country: string }>;
};

export function isAutomatedVisit(userAgent: string): boolean {
  const ua = userAgent.trim();
  if (ua.length < 12) return true;
  if (/bot|crawler|spider|slurp|aiohttp|python|curl|wget|headless|scrapy|preview|monitor|scanner/i.test(ua)) return true;
  if (/iPhone OS 13_2_3/.test(ua)) return true;
  if (/Chrome\/[\d.]+/.test(ua) && /Safari\/537\.3(?!6)/.test(ua)) return true;
  return false;
}

export function browserName(userAgent: string): string {
  const ua = userAgent;
  if (/iPhone|iPad/.test(ua)) return /Safari/.test(ua) && !/CriOS|FxiOS/.test(ua) ? "iPhone Safari" : "iPhone";
  if (/Android/.test(ua)) return "Android";
  if (/Edg\//.test(ua)) return "Edge";
  if (/Chrome\//.test(ua) && !/Chromium/.test(ua)) return "Chrome";
  if (/Safari/.test(ua)) return "Safari";
  if (/Firefox\//.test(ua)) return "Firefox";
  return "Browser";
}

export function pagePath(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const pathOnly = value.split("?")[0].split("#")[0].trim();
  if (!pathOnly.startsWith("/") || pathOnly.startsWith("//") || pathOnly.includes("..")) return null;
  if (pathOnly.startsWith("/api") || pathOnly.startsWith("/media") || pathOnly.startsWith("/admin")) return null;
  return pathOnly.slice(0, 180);
}

export function countryCode(value: unknown): string {
  const code = String(value || "").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) && code !== "XX" && code !== "T1" ? code : "";
}

function readCookie(header: string | undefined, name: string): string {
  if (!header) return "";
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return "";
}

function visitorIdFrom(req: Request): string {
  const existing = readCookie(req.headers.cookie, COOKIE);
  return /^[0-9a-f-]{36}$/i.test(existing) ? existing : randomUUID();
}

function setVisitorCookie(res: Response, id: string): void {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.append("Set-Cookie", `${COOKIE}=${id}; Path=/; Max-Age=${Math.floor(YEAR_MS / 1000)}; HttpOnly; SameSite=Lax${secure}`);
}

type VisitStore = {
  ready(): Promise<void>;
  isOwner(visitorId: string): Promise<boolean>;
  rememberOwner(visitorId: string): Promise<void>;
  latest(visitorId: string, page: string): Promise<number | null>;
  insert(visit: Visit): Promise<void>;
  all(): Promise<Visit[]>;
};

let pool: pg.Pool | null = null;

function postgresUrl(): string | undefined {
  const url = process.env.DATABASE_URL;
  return url && /^postgres/i.test(url) ? url : undefined;
}

function postgresStore(): VisitStore {
  const db = pool || (pool = new pg.Pool({ connectionString: postgresUrl() }));
  return {
    async ready() {
      await db.query(`
        CREATE TABLE IF NOT EXISTS page_views (
          id TEXT PRIMARY KEY,
          visitor_id TEXT NOT NULL,
          path TEXT NOT NULL,
          at TIMESTAMPTZ NOT NULL,
          owner BOOLEAN NOT NULL DEFAULT false,
          bot BOOLEAN NOT NULL DEFAULT false,
          browser TEXT NOT NULL DEFAULT '',
          country TEXT NOT NULL DEFAULT ''
        )
      `);
      await db.query(`CREATE TABLE IF NOT EXISTS visitor_owners (visitor_id TEXT PRIMARY KEY)`);
    },
    async isOwner(visitorId) {
      const result = await db.query("SELECT 1 FROM visitor_owners WHERE visitor_id = $1", [visitorId]);
      return (result.rowCount ?? 0) > 0;
    },
    async rememberOwner(visitorId) {
      await db.query("INSERT INTO visitor_owners (visitor_id) VALUES ($1) ON CONFLICT DO NOTHING", [visitorId]);
      await db.query("UPDATE page_views SET owner = true WHERE visitor_id = $1", [visitorId]);
    },
    async latest(visitorId, page) {
      const result = await db.query(
        "SELECT EXTRACT(EPOCH FROM at) * 1000 AS at FROM page_views WHERE visitor_id = $1 AND path = $2 ORDER BY at DESC LIMIT 1",
        [visitorId, page],
      );
      const at = result.rows[0]?.at;
      return at == null ? null : Number(at);
    },
    async insert(visit) {
      await db.query(
        `INSERT INTO page_views (id, visitor_id, path, at, owner, bot, browser, country)
         VALUES ($1, $2, $3, to_timestamp($4 / 1000.0), $5, $6, $7, $8)`,
        [visit.id, visit.visitorId, visit.path, visit.at, visit.owner, visit.bot, visit.browser, visit.country],
      );
    },
    async all() {
      const result = await db.query(
        "SELECT id, visitor_id, path, EXTRACT(EPOCH FROM at) * 1000 AS at, owner, bot, browser, country FROM page_views",
      );
      return result.rows.map((row) => ({
        id: String(row.id),
        visitorId: String(row.visitor_id),
        path: String(row.path),
        at: Number(row.at),
        owner: Boolean(row.owner),
        bot: Boolean(row.bot),
        browser: String(row.browser || ""),
        country: String(row.country || ""),
      }));
    },
  };
}

function filePath(): string {
  return path.join(dataDir(), FILE_NAME);
}

function readFile(): VisitFile {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath(), "utf8")) as VisitFile;
    return {
      owners: Array.isArray(parsed.owners) ? parsed.owners.map(String) : [],
      visits: Array.isArray(parsed.visits) ? parsed.visits : [],
    };
  } catch {
    return { owners: [], visits: [] };
  }
}

function writeFile(data: VisitFile): void {
  ensureDataDirs();
  const full = filePath();
  const tmp = `${full}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, full);
}

function fileStore(): VisitStore {
  return {
    async ready() {
      ensureDataDirs();
    },
    async isOwner(visitorId) {
      return readFile().owners.includes(visitorId);
    },
    async rememberOwner(visitorId) {
      const data = readFile();
      if (!data.owners.includes(visitorId)) data.owners.push(visitorId);
      for (const visit of data.visits) {
        if (visit.visitorId === visitorId) visit.owner = true;
      }
      writeFile(data);
    },
    async latest(visitorId, page) {
      const hits = readFile().visits.filter((visit) => visit.visitorId === visitorId && visit.path === page);
      if (!hits.length) return null;
      return Math.max(...hits.map((visit) => visit.at));
    },
    async insert(visit) {
      const data = readFile();
      data.visits.push(visit);
      if (data.visits.length > 50000) data.visits = data.visits.slice(-50000);
      writeFile(data);
    },
    async all() {
      return readFile().visits;
    },
  };
}

function store(): VisitStore {
  return postgresUrl() ? postgresStore() : fileStore();
}

export function resetVisitorsForTests(): void {
  pool = null;
}

export async function recordVisit(req: Request, res: Response, bodyPath: unknown, now = Date.now()): Promise<void> {
  const page = pagePath(bodyPath);
  const saved = store();
  await saved.ready();
  const visitorId = visitorIdFrom(req);
  setVisitorCookie(res, visitorId);
  if (!page) return;
  const bot = isAutomatedVisit(String(req.headers["user-agent"] || ""));
  const signedIn = Boolean(req.session?.admin);
  if (signedIn) await saved.rememberOwner(visitorId);
  const owner = signedIn || await saved.isOwner(visitorId);
  const previous = await saved.latest(visitorId, page);
  if (previous != null && now - previous < REPEAT_MS) return;
  await saved.insert({
    id: randomUUID(),
    visitorId,
    path: page,
    at: now,
    owner,
    bot,
    browser: browserName(String(req.headers["user-agent"] || "")),
    country: countryCode(req.headers["cf-ipcountry"]),
  });
}

export function summarizeVisits(visits: Visit[]): VisitSummary {
  const guests = visits.filter((visit) => !visit.owner && !visit.bot);
  const pages = new Map<string, number>();
  for (const visit of guests) pages.set(visit.path, (pages.get(visit.path) || 0) + 1);
  const first = visits.reduce((min, visit) => Math.min(min, visit.at), Number.POSITIVE_INFINITY);
  return {
    since: visits.length ? new Date(first).toISOString() : null,
    opens: guests.length,
    people: new Set(guests.map((visit) => visit.visitorId)).size,
    yours: visits.filter((visit) => visit.owner && !visit.bot).length,
    scanners: visits.filter((visit) => visit.bot).length,
    pages: [...pages.entries()]
      .map(([visitPath, opens]) => ({ path: visitPath, opens }))
      .sort((a, b) => b.opens - a.opens || a.path.localeCompare(b.path)),
    recent: [...guests]
      .sort((a, b) => b.at - a.at)
      .slice(0, 12)
      .map((visit) => ({
        at: new Date(visit.at).toISOString(),
        path: visit.path,
        browser: visit.browser,
        country: visit.country,
      })),
  };
}

export async function visitSummary(): Promise<VisitSummary> {
  const saved = store();
  await saved.ready();
  return summarizeVisits(await saved.all());
}
