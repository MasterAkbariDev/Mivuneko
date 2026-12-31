import type { Mood } from "./index.ts";
// Character voice pack (assets/characters/<id>/voice/voice.json). Speaker blends are
// resolved natively; the app only needs the delivery numbers. See docs/VOICE.md.
export interface MoodStyle {
  speed?: number;
  pause?: number;
  gain?: number;
}
export interface VoicePack {
  engine: "kokoro";
  speed: number;
  gain: number;
  moods?: Record<string, MoodStyle>;
}
export interface Delivery {
  // Synthesis speed (Kokoro length scale inverse): below 1 is slower.
  speed: number;
  gain: number;
  // Multiplies every pause between phrases.
  pauseScale: number;
}
// Used when a pack does not define a mood: gentle changes in tempo, loudness and pauses.
const MOODS: Record<string, Required<MoodStyle>> = {
  idle: { speed: 1, pause: 1, gain: 1 },
  happy: { speed: 1.07, pause: 0.82, gain: 1.04 },
  celebrating: { speed: 1.13, pause: 0.72, gain: 1.1 },
  excited: { speed: 1.12, pause: 0.74, gain: 1.09 },
  surprised: { speed: 1.09, pause: 0.78, gain: 1.06 },
  curious: { speed: 1.02, pause: 1.06, gain: 1.01 },
  thinking: { speed: 0.94, pause: 1.24, gain: 0.96 },
  confused: { speed: 0.92, pause: 1.32, gain: 0.96 },
  concerned: { speed: 0.91, pause: 1.26, gain: 0.94 },
  sad: { speed: 0.86, pause: 1.48, gain: 0.86 },
  crying: { speed: 0.82, pause: 1.6, gain: 0.84 },
  angry: { speed: 1.08, pause: 0.76, gain: 1.12 },
  determined: { speed: 1.05, pause: 0.88, gain: 1.08 },
  proud: { speed: 1.03, pause: 0.92, gain: 1.06 },
  love: { speed: 0.93, pause: 1.18, gain: 0.94 },
  shy: { speed: 0.92, pause: 1.22, gain: 0.88 },
  embarrassed: { speed: 1.04, pause: 1.15, gain: 0.9 },
  nervous: { speed: 1.08, pause: 1.12, gain: 0.94 },
  bored: { speed: 0.88, pause: 1.35, gain: 0.89 },
  relieved: { speed: 0.94, pause: 1.16, gain: 0.95 },
  sleeping: { speed: 0.8, pause: 1.55, gain: 0.78 },
  wink: { speed: 1.05, pause: 0.88, gain: 1.02 },
  joking: { speed: 1.08, pause: 0.84, gain: 1.05 },
  teasing: { speed: 1.04, pause: 0.9, gain: 1.02 },
};
const clamp = (n: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, n));
export function deliveryFor(mood: Mood | string, pack: VoicePack): Delivery {
  const fallback = MOODS[mood] ?? MOODS.idle;
  const own = pack.moods?.[mood] ?? {};
  return {
    speed: clamp(pack.speed * (own.speed ?? fallback.speed), 0.5, 1.6),
    gain: clamp(pack.gain * (own.gain ?? fallback.gain), 0.2, 1.5),
    pauseScale: clamp(own.pause ?? fallback.pause, 0.3, 3),
  };
}
export interface Phrase {
  text: string;
  // Silence after this phrase, before the next one starts.
  pauseMs: number;
}
const PAUSES: Record<string, number> = {
  ".": 480,
  "!": 420,
  "?": 520,
  "…": 700,
  ";": 320,
  ":": 300,
  ",": 200,
  "—": 240,
};
// Splits speech into phrases so the first can start playing while the rest are
// still being synthesized, with a human-sized pause after each.
export function splitSpeech(text: string, maxChars = 140): Phrase[] {
  const clean = text.replace(/[ \t]+/g, " ").trim();
  if (!clean) return [];
  const phrases: Phrase[] = [];
  const parts = clean.split(/(?<=[.!?…;:])\s+|\n+/);
  for (const part of parts) {
    const piece = part.trim();
    if (!/[\p{L}\p{N}]/u.test(piece)) continue;
    const end = piece.match(/(\.\.\.|…|[.!?;:])["')\]]*$/)?.[1] ?? "";
    const base = PAUSES[end === "..." ? "…" : end] ?? 300;
    if (piece.length <= maxChars) {
      phrases.push({ text: piece, pauseMs: base });
      continue;
    }
    // Long run-on: break at commas, with a shorter pause.
    let buffer = "";
    for (const clause of piece.split(/(?<=,)\s+/)) {
      if (buffer && (buffer + " " + clause).length > maxChars) {
        phrases.push({ text: buffer, pauseMs: PAUSES[","] });
        buffer = clause;
      } else buffer = buffer ? `${buffer} ${clause}` : clause;
    }
    if (buffer) phrases.push({ text: buffer, pauseMs: base });
  }
  // The last phrase needs no trailing silence.
  if (phrases.length) phrases[phrases.length - 1].pauseMs = 0;
  return phrases;
}
