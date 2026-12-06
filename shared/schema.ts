import { boolean, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const albums = pgTable("albums", {
  id: text("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  title: text("title").notNull(),
  tagline: text("tagline").notNull().default(""),
  credits: text("credits").notNull().default(""),
  artists: text("artists").notNull().default(""),
  copyright: text("copyright").notNull().default(""),
  heroPortrait: text("hero_portrait").notNull().default(""),
  thumb: text("thumb").notNull().default(""),
  artistThumb: text("artist_thumb").notNull().default(""),
  guestArtist1: text("guest_artist_1").notNull().default(""),
  guestArtist2: text("guest_artist_2").notNull().default(""),
  color: text("color").notNull().default("ink"),
  sortOrder: integer("sort_order").notNull().default(0),
  hidden: boolean("hidden").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
});

export const curator = pgTable("curator", {
  id: text("id").primaryKey(),
  firstName: text("first_name").notNull().default(""),
  lastName: text("last_name").notNull().default(""),
  email: text("email").notNull().default(""),
  passwordHash: text("password_hash").notNull().default(""),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
});

export const playerSetup = pgTable("player_setup", {
  id: text("id").primaryKey(),
  appName: text("app_name").notNull().default(""),
  theme: text("theme").notNull().default(""),
  credits: text("credits").notNull().default(""),
  copyright: text("copyright").notNull().default(""),
  collectionCover: text("collection_cover").notNull().default(""),
  logo: text("logo").notNull().default(""),
  favicon: text("favicon").notNull().default(""),
  footerImage: text("footer_image").notNull().default(""),
  collectionColor: text("collection_color").notNull().default("ink"),
  playlistColor: text("playlist_color").notNull().default("forest"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
});

export const tracks = pgTable("tracks", {
  id: text("id").primaryKey(),
  albumId: text("album_id")
    .notNull()
    .references(() => albums.id, { onDelete: "cascade" }),
  n: integer("n").notNull(),
  title: text("title").notNull(),
  scripture: text("scripture").notNull().default(""),
  vocals: text("vocals").notNull().default(""),
  file: text("file").notNull().default(""),
  img: text("img").notNull().default(""),
  key: text("key").notNull().default(""),
  lyrics: text("lyrics").notNull().default(""),
  introduction: text("introduction").notNull().default(""),
  instrumental: boolean("instrumental").notNull().default(false),
  slug: text("slug").notNull().default(""),
  archived: boolean("archived").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
});
