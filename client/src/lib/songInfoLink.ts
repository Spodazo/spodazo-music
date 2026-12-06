/** Link label under a song. Instrumentals only show it when they have an introduction. */
export function songInfoLink(instrumental: boolean, introduction = ""): string | null {
  if (!instrumental) return "Lyrics and info...";
  const info = introduction.replace(/^\s*Introduction\s*\r?\n+/i, "").trim();
  return info ? "Info" : null;
}
