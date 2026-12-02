export type LyricLine = {
  heading: boolean;
  text: string;
};

const BRACKETED_LINE = /^\[([^\]\n]+)\]$/;
const NAMED_SECTION =
  /^((?:Verse|Chorus|Refrain|Bridge|Spoken Word|Instrumental)\b[^\]\n]*)$/i;

/** Label for a verse, chorus, or other section line, without square brackets. */
export function lyricSectionLabel(line: string): string | null {
  const trimmed = line.trim();
  const bracketed = trimmed.match(BRACKETED_LINE);
  if (bracketed) return bracketed[1].replace(/\s+/g, " ").trim();
  const named = trimmed.match(NAMED_SECTION);
  if (named) return named[1].replace(/\s+/g, " ").trim();
  return null;
}

const EXTRA_SECTION =
  /^(?:pre[-\s]?chorus|final chorus|last chorus|tribute|lyrics|introduction)$/i;
const SCRIPTURE_BOOK =
  "(?:Genesis|Exodus|Leviticus|Numbers|Deuteronomy|Joshua|Judges|Ruth|Samuel|Kings|Chronicles|Ezra|Nehemiah|Esther|Job|Psalms?|Proverbs|Ecclesiastes|Song of Solomon|Isaiah|Jeremiah|Lamentations|Ezekiel|Daniel|Hosea|Joel|Amos|Obadiah|Jonah|Micah|Nahum|Habakkuk|Zephaniah|Haggai|Zechariah|Malachi|Matthew|Mark|Luke|John|Acts|Romans|Corinthians|Galatians|Ephesians|Philippians|Colossians|Thessalonians|Timothy|Titus|Philemon|Hebrews|James|Peter|Jude|Revelation)";
const SCRIPTURE_HEADING = new RegExp(
  `^(?:[1-3]\\s+)?${SCRIPTURE_BOOK}(?:\\s+\\d+(?:\\s*:\\s*\\d+(?:\\s*[-–]\\s*\\d+)?)?)?$`,
  "i",
);
const ONLY_MARK = /^[-–—]+$/;

const PLAIN_SECTION =
  /^(?:\[)?(?:verse|chorus|refrain|bridge|spoken word|instrumental)\b[A-Za-z0-9 '’—–-]*\]?$/i;

/** True when a line is a section label rather than a lyric line. */
export function isVerseChorusRefrainLabel(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  if (/[?;{}=,]/.test(trimmed)) return false;
  const label = lyricSectionLabel(trimmed);
  if (label && (PLAIN_SECTION.test(trimmed) || /^\[[^\]]+\]$/.test(trimmed))) return true;
  return EXTRA_SECTION.test(trimmed) || SCRIPTURE_HEADING.test(trimmed) || ONLY_MARK.test(trimmed);
}

/** Drop section labels so only the lyric lines remain. */
export function lyricsWithoutVerseChorusRefrain(raw: string): string {
  const newline = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = raw.split(/\r?\n/);
  const kept = lines.filter((line) => !isVerseChorusRefrainLabel(line));
  while (kept.length && kept[0].trim() === "") kept.shift();
  while (kept.length && kept[kept.length - 1].trim() === "") kept.pop();
  if (!kept.length) return "";
  const body = kept.join(newline);
  return raw.endsWith("\n") ? `${body}${newline}` : body;
}

/** Split lyrics into lines. Section labels become headings with the brackets removed. */
export function lyricLines(raw: string): LyricLine[] {
  return lyricsWithoutVerseChorusRefrain(raw).replace(/\r\n/g, "\n").split("\n").map((line) => {
    const label = lyricSectionLabel(line);
    if (label) return { heading: true, text: label };
    return { heading: false, text: line.replace(/[\[\]]/g, "") };
  });
}
