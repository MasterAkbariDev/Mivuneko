import { safeParseCompanionActions } from "./pet-actions.ts";
import type { AgentReply, Mood } from "./index.ts";
function cleanRepeatedTokens(text: string): string {
  // Collapse runaway local-model emoji/quote repetition loops (e.g. `” 🎨” 🎨” 🎨...`),
  // strip inline curly-quote+emoji noise anywhere in the text, and drop unpaired surrogates.
  return text
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/g, "")
    .replace(/(^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "$1")
    .replace(/(.{1,6}?)\1{3,}/gu, "$1")
    .replace(
      /[“”"]?\s*[\u{1F300}-\u{1FAFF}\u2600-\u27BF]+(?:\uFE0F|\u200D[\u{1F300}-\u{1FAFF}\u2600-\u27BF]+)*\s*[“”"]?/gu,
      " ",
    )
    .replace(/[“”]/g, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([.!?,;:…])/g, "$1")
    .trim();
}
function salvageJsonObject(raw: string): Record<string, any> | null {
  const src = raw
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
  if (!src.startsWith("{")) return null;
  const pickString = (key: string): string | undefined => {
    const m = src.match(new RegExp(`"${key}"\\s*:\\s*"([^"]*)"`));
    return m ? m[1] : undefined;
  };
  const route = pickString("route");
  const appQuery = pickString("appQuery");
  const computerTask = pickString("computerTask");
  const emotion = pickString("emotion");
  const speech = pickString("speech");
  let text = pickString("text");
  if (text === undefined) {
    // Handle an unclosed trailing `"text": "...` where the model used curly quotes or hit token limit.
    const idx = src.search(/"text"\s*:\s*"/);
    if (idx >= 0) {
      const start = src.indexOf('"', src.indexOf(":", idx)) + 1;
      text = src
        .slice(start)
        .replace(/["}\s]+$/, "")
        .replace(/\\n/g, "\n")
        .replace(/\\"/g, '"');
    }
  }
  if (text === undefined && !appQuery && !computerTask) return null;
  return {
    route,
    appQuery,
    computerTask,
    emotion,
    speech,
    companionActions: [],
    text: text ?? "",
  };
}
export function parseAgentReply(raw: string): AgentReply {
  let json: any;
  try {
    json = JSON.parse(
      raw.replace(/^```(?:json)?\s*/, "").replace(/\s*```$/, ""),
    );
  } catch {
    json = salvageJsonObject(raw);
    if (!json) return { text: cleanRepeatedTokens(raw), mood: "idle" };
  }
  const explicitReply = json?.route === "reply";
  const toolOnly =
    json &&
    typeof json === "object" &&
    !explicitReply &&
    ((typeof json.computerTask === "string" &&
      json.computerTask.trim() &&
      json.computerTask.length <= 4000) ||
      (typeof json.appQuery === "string" &&
        json.appQuery.trim() &&
        json.appQuery.length <= 200) ||
      (Array.isArray(json.companionActions) &&
        json.companionActions.length > 0));
  const rawText =
    typeof json?.text === "string"
      ? json.text
      : json?.text === undefined && toolOnly
        ? ""
        : null;
  const text = rawText !== null ? cleanRepeatedTokens(rawText) : null;
  const moods: Mood[] = [
    "idle",
    "angry",
    "sad",
    "surprised",
    "happy",
    "curious",
    "confused",
    "concerned",
    "celebrating",
    "crying",
    "shy",
    "love",
    "excited",
    "teasing",
    "joking",
    "wink",
    "proud",
    "determined",
    "bored",
    "nervous",
    "relieved",
    "embarrassed",
    "sleeping",
  ];
  if (
    json &&
    typeof json === "object" &&
    text !== null &&
    (text.trim() || toolOnly) &&
    text.length <= 8000
  )
    return {
      text,
      ...(typeof json.computerTask === "string" &&
      !explicitReply &&
      json.computerTask.trim() &&
      json.computerTask.length <= 4000
        ? { computerTask: json.computerTask.trim() }
        : {}),
      ...(json.companionActions !== undefined
        ? {
            companionActions:
              !explicitReply && json.appQuery
                ? []
                : safeParseCompanionActions(json.companionActions),
          }
        : {}),
      ...(typeof json.appQuery === "string" &&
      !explicitReply &&
      json.appQuery.trim() &&
      json.appQuery.length <= 200
        ? { appQuery: json.appQuery }
        : {}),
      ...(typeof json.speech === "string" &&
      json.speech.trim() &&
      json.speech.length <= 300
        ? { speech: json.speech.trim() }
        : {}),
      mood: moods.includes(json.emotion) ? json.emotion : "idle",
    };
  return { text: raw, mood: "idle" };
}
export function boundedMessages(
  history: { role: string; text: string }[],
  text: string,
) {
  const all = [...history.slice(-30), { role: "user", text }];
  let budget = 40000;
  const messages: { role: string; content: string }[] = [];
  for (const item of all.reverse()) {
    if (item.role !== "user" && item.role !== "assistant") continue;
    const content = item.text.slice(0, 4000);
    if (content.length * 3 > budget) break;
    budget -= content.length * 3;
    messages.unshift({ role: item.role, content });
  }
  return messages;
}
