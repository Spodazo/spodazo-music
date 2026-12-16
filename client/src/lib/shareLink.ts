export function songSharePath(albumSlug: string, trackSlug: string, _hidden = false): string {
  const album = encodeURIComponent(albumSlug);
  const track = encodeURIComponent(trackSlug);
  return `/song/${album}/${track}`;
}

export type SongAddress = { album: string; track: string };

/** A copied song link, including the older album address with ?song=. */
export function songAddressFromLocation(pathname: string, search = ""): SongAddress | null {
  const parts = pathname.split("/").filter(Boolean).map((part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return part;
    }
  });
  if (parts[0] === "song" && parts.length === 3 && parts[1] && parts[2]) {
    return { album: parts[1], track: parts[2] };
  }
  const song = new URLSearchParams(search).get("song") || "";
  if (!song || parts.length !== 1) return null;
  if (parts[0] === "admin" || parts[0] === "playlists") return null;
  return { album: parts[0], track: song };
}

export function songShareUrl(origin: string, albumSlug: string, trackSlug: string, hidden = false): string {
  return `${origin.replace(/\/$/, "")}${songSharePath(albumSlug, trackSlug, hidden)}`;
}

export function albumShareUrl(origin: string, albumSlug: string): string {
  return `${origin.replace(/\/$/, "")}/${encodeURIComponent(albumSlug)}`;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const field = document.createElement("textarea");
      field.value = text;
      field.setAttribute("readonly", "");
      field.style.position = "fixed";
      field.style.left = "-9999px";
      document.body.appendChild(field);
      field.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(field);
      return ok;
    } catch {
      return false;
    }
  }
}
