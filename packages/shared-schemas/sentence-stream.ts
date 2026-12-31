// Incremental sentence splitter for low-latency streaming TTS.
// Returns newly completed sentences without cutting mid-word or speaking partial code blocks.
export function takeCompletedSentences(
  text: string,
  spokenIndex: number,
  flush = false,
): { sentences: string[]; nextIndex: number } {
  if (!text) return { sentences: [], nextIndex: spokenIndex };
  // Never stream fenced code blocks aloud.
  const fenceStart = text.indexOf("```");
  const tildeStart = text.indexOf("~~~");
  const codePos =
    fenceStart >= 0 && tildeStart >= 0
      ? Math.min(fenceStart, tildeStart)
      : Math.max(fenceStart, tildeStart);
  const safe = codePos >= 0 ? text.slice(0, codePos) : text;
  if (spokenIndex >= safe.length) {
    return { sentences: [], nextIndex: spokenIndex };
  }
  const rest = safe.slice(spokenIndex);
  if (flush) {
    const tail = rest.replace(/\s+/g, " ").trim();
    return {
      sentences: tail ? [tail] : [],
      nextIndex: safe.length,
    };
  }
  const sentences: string[] = [];
  let cursor = 0;
  // Require trailing whitespace after terminal punctuation so decimals/abbreviations wait.
  const boundary = /([.!?…]+["')\]”’]?)\s+|\n{2,}/g;
  for (const match of rest.matchAll(boundary)) {
    const end = (match.index ?? 0) + match[0].length;
    const candidate = rest.slice(cursor, end).replace(/\s+/g, " ").trim();
    if (candidate.length >= 16) {
      sentences.push(candidate);
      cursor = end;
    }
  }
  return {
    sentences,
    nextIndex: spokenIndex + cursor,
  };
}
