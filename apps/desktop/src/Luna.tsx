import { useEffect, useState, type CSSProperties } from "react";
import type { Mood } from "../../../packages/shared-schemas/index.ts";
import type {
  CharacterId,
  PetExpression,
  PetMode,
} from "../../../packages/shared-schemas/preferences.ts";
import { SpriteCanvas } from "./SpriteCanvas";
import { spriteFrame } from "./spriteFrames";
import { characters, lunaPose } from "./lunaModel";
/** Two-layer crossfade keeps the character visible during expression changes. */
export function Luna({
  mood,
  mouth = 0,
  mode = "auto",
  expression = "auto",
  effects = true,
  character = "luna",
  direction = 0,
}: {
  mood: Mood;
  mouth?: number;
  mode?: PetMode;
  expression?: PetExpression;
  effects?: boolean;
  character?: CharacterId;
  direction?: number;
}) {
  const pose = lunaPose(mood, mode, expression);
  const model = characters[character];
  const [tick, setTick] = useState(0);
  const moving = mode === "walk" || mode === "run";
  useEffect(() => {
    setTick(0);
    if (!moving) return;
    const timer = setInterval(
      () => setTick((t) => t + 1),
      mode === "run" ? 85 : 140,
    );
    return () => clearInterval(timer);
  }, [moving, mode, character]);
  const selected = spriteFrame(
    character,
    pose,
    mode,
    direction,
    tick,
    expression === "auto",
  );
  const frame = {
    ...selected,
    key: `${character}-${selected.image}-${selected.column}-${selected.row}-${selected.mirror}`,
  };
  const [frames, setFrames] = useState([frame]);
  useEffect(() => {
    setFrames((old) =>
      moving
        ? [frame]
        : old.at(-1)?.key === frame.key
          ? old
          : [old.at(-1)!, frame],
    );
    const timer = setTimeout(
      () => setFrames((old) => (old.length > 1 ? [old[old.length - 1]] : old)),
      380,
    );
    return () => clearTimeout(timer);
  }, [frame.key]);
  const clampedMouth = Math.max(
    0,
    Math.min(1, Number.isFinite(mouth) ? mouth : 0),
  );
  const speaking = pose === "speaking" || clampedMouth > 0.04;
  const effectiveEmotion = expression === "auto" ? mood : expression;
  const effect =
    pose === "happy" || pose === "shy" || pose === "love" || pose === "wink"
      ? "hearts"
      : pose === "celebrating" ||
          pose === "dancing" ||
          pose === "excited" ||
          pose === "proud"
        ? "sparkles"
        : pose === "sleeping"
          ? "dreams"
          : pose === "thinking" || pose === "confused"
            ? "thoughts"
            : pose === "determined"
              ? "focus"
              : pose === "listening"
                ? "listening"
                : pose === "angry"
                  ? "anger"
                  : pose === "crying"
                    ? "tears"
                    : pose === "sad"
                      ? "rain"
                      : pose === "surprised"
                        ? "alert"
                        : pose === "joking" || pose === "teasing"
                          ? "playful"
                          : speaking
                            ? "voice"
                            : "none";
  const resolvedEffect =
    effectiveEmotion === "bored"
      ? "bored"
      : effectiveEmotion === "nervous"
        ? "sweat"
        : effectiveEmotion === "relieved"
          ? "relieved"
          : effectiveEmotion === "embarrassed"
            ? "blush"
            : effect;
  const motionClass =
    effectiveEmotion === "bored" ||
    effectiveEmotion === "nervous" ||
    effectiveEmotion === "relieved" ||
    effectiveEmotion === "embarrassed"
      ? effectiveEmotion
      : pose;
  const glyphs: Record<string, string> = {
    hearts: "♡",
    dreams: "z",
    thoughts: "·",
    rain: "•",
    tears: "💧",
    anger: "╬",
    listening: ")",
    playful: "♪",
    alert: "!",
    voice: "·",
    bored: "…",
    sweat: "💧",
    relieved: "~",
    blush: "///",
    focus: "✧",
    sparkles: "✦",
  };
  return (
    <div
      className={`luna-model motion-${motionClass} mode-${mode}${speaking ? " is-speaking" : ""}`}
      style={{ "--mouth": clampedMouth } as CSSProperties}
      data-model={character}
      data-emotion={mood}
      data-pose={pose}
      data-frame={frame.key}
      data-direction={selected.facing}
      role="img"
      aria-label={`${model.name} 2D companion, ${pose}`}
    >
      {frames.map((item, index) => (
        <SpriteCanvas
          key={moving ? `locomotion-${index}` : item.key}
          frame={item}
          className={`luna-sprite ${frames.length > 1 && index === frames.length - 1 ? "luna-sprite-enter" : ""}`}
        />
      ))}
      {effects && resolvedEffect !== "none" && (
        <div
          className={`luna-effects effect-${resolvedEffect}`}
          aria-hidden="true"
        >
          {[0, 1, 2].map((index) => (
            <span
              key={index}
              style={{ "--effect-index": index } as CSSProperties}
            >
              {glyphs[resolvedEffect] ?? "✦"}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
