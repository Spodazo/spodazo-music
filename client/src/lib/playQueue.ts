/** Next song after one finishes. Null means stop when this song ends. */
export function indexAfterTrackEnd(index: number, count: number, playAll: boolean): number | null {
  if (!playAll || count < 1 || index < 0) return null;
  if (index < count - 1) return index + 1;
  return null;
}
