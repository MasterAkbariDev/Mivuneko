import { gestureConfig } from "./procedural-gesture.ts";
import type { CompanionAction } from "./companion-actions.ts";
import { illustratedExpressions } from "./pet-expressions.ts";

const EXPRESSION_ALIASES: Record<string, string> = {
  neutral: "idle",
  calm: "idle",
  curious: "thinking",
  thoughtful: "thinking",
  pondering: "thinking",
  sleepy: "sleeping",
  tired: "sleeping",
  drowsy: "sleeping",
  annoyed: "angry",
  frustrated: "angry",
  mad: "angry",
  smile: "happy",
  smiling: "happy",
  joyful: "happy",
  cheerful: "happy",
  blush: "shy",
  blushing: "shy",
  bashful: "shy",
  laugh: "joking",
  laughing: "joking",
  playful: "teasing",
  worried: "sad",
  concerned: "sad",
  scared: "nervous",
  anxious: "nervous",
  shocked: "surprised",
  amazed: "surprised",
  loving: "love",
  affectionate: "love",
  cry: "crying",
  tears: "crying",
};

const GESTURE_VERBS = new Set([
  "wave",
  "nod",
  "shake",
  "tilt",
  "bow",
  "clap",
  "stretch",
  "raised",
  "open",
  "folded",
]);

export function parseCompanionActions(value: unknown): CompanionAction[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 8)
    throw Error("Invalid companion action plan");
  return value.map((item) => {
    if (!item || typeof item !== "object")
      throw Error("Invalid companion action");
    const a = item as Record<string, unknown>;
    const rawKind = String(a.kind ?? "")
      .trim()
      .toLowerCase();
    if (rawKind === "gesture" || rawKind === "pose" || rawKind === "emote") {
      const g = gestureConfig({
        ...a,
        arms: a.arms ?? "rest",
        head: a.head ?? "neutral",
      });
      if (!g) throw Error("Invalid procedural gesture");
      const { started, ...fields } = g;
      return { kind: "gesture", ...fields } as CompanionAction;
    }
    if (GESTURE_VERBS.has(rawKind)) {
      const isHead = ["nod", "shake", "tilt", "bow"].includes(rawKind);
      const g = gestureConfig({
        ...a,
        arms: isHead ? "rest" : rawKind,
        head: isHead ? rawKind : "neutral",
      });
      if (!g) throw Error("Invalid procedural gesture");
      const { started, ...fields } = g;
      return { kind: "gesture", ...fields } as CompanionAction;
    }
    if (
      (rawKind === "move" || rawKind === "walk" || rawKind === "run") &&
      typeof a.destination === "string"
    ) {
      const gait = rawKind === "walk" || rawKind === "run" ? rawKind : a.gait;
      const dest = a.destination.trim().toLowerCase();
      if (
        (gait === "walk" || gait === "run") &&
        /^(?:left|right|up|down|top-left|top-right|bottom-left|bottom-right|center|elsewhere|unobtrusive|monitor-(?:other|left|right|up|down|[1-9]\d*))$/.test(
          dest,
        )
      )
        return {
          kind: "move",
          gait,
          destination: dest,
        } as CompanionAction;
    }
    if (
      rawKind === "sit" ||
      rawKind === "lie" ||
      rawKind === "stand" ||
      rawKind === "automatic" ||
      rawKind === "hide"
    )
      return { kind: rawKind };
    if (rawKind === "expression" && typeof a.expression === "string") {
      const key = a.expression.trim().toLowerCase();
      const resolved = EXPRESSION_ALIASES[key] ?? key;
      if (illustratedExpressions.includes(resolved))
        return {
          kind: "expression",
          expression: resolved,
        } as CompanionAction;
    }
    throw Error(
      "Unsupported companion action; no part of the plan was executed",
    );
  });
}

/**
 * Tolerant item-by-item parser for live LLM outputs so a single unexpected or
 * misspelled motion cue never aborts an otherwise valid chat reply.
 */
export function safeParseCompanionActions(value: unknown): CompanionAction[] {
  if (!Array.isArray(value)) return [];
  const valid: CompanionAction[] = [];
  for (const item of value.slice(0, 8)) {
    try {
      const parsed = parseCompanionActions([item]);
      if (parsed.length) valid.push(parsed[0]);
    } catch {
      // Skip unrecognized single action without crashing the turn.
    }
  }
  return valid;
}
