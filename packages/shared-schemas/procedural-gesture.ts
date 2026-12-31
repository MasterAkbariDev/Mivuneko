export type GestureArms =
  | "rest"
  | "open"
  | "raised"
  | "folded"
  | "point-left"
  | "point-right"
  | "wave"
  | "clap"
  | "stretch";

export type GestureHead = "neutral" | "nod" | "shake" | "tilt" | "bow";

export type GazeTarget = "camera" | "left" | "right" | "up" | "down" | "away";

export type BoneEuler = [number, number, number];

export interface PoseKeyframe {
  /** Normalized progress along the gesture duration (0..1). */
  at: number;
  bones?: Record<string, BoneEuler>;
  face?: Record<string, number>;
  gaze?: GazeTarget;
}

export interface ProceduralGesture {
  arms: GestureArms;
  head: GestureHead;
  intensity: number;
  tempo: number;
  duration: number;
  started: number;
  /** Optional free-form safe bounded bone rotations in radians (normalized VRM bone names). */
  bones?: Record<string, BoneEuler>;
  /** Optional free-form VRM expression morph weights (0..1). */
  face?: Record<string, number>;
  /** Optional eye/head gaze direction. */
  gaze?: GazeTarget;
  /** Optional timed keyframe sequence (up to 6 keyframes) smoothly interpolated across duration. */
  keyframes?: PoseKeyframe[];
  /** Optional breathing rate/depth multiplier (0.3..2.0). */
  breathing?: number;
  /** Optional subtle organic body sway (0..1). */
  sway?: number;
}

const VALID_ARMS = new Set<GestureArms>([
  "rest",
  "open",
  "raised",
  "folded",
  "point-left",
  "point-right",
  "wave",
  "clap",
  "stretch",
]);

const VALID_HEAD = new Set<GestureHead>([
  "neutral",
  "nod",
  "shake",
  "tilt",
  "bow",
]);

const VALID_GAZE = new Set<GazeTarget>([
  "camera",
  "left",
  "right",
  "up",
  "down",
  "away",
]);

export const SAFE_FACE_MORPHS = [
  "happy",
  "angry",
  "sad",
  "relaxed",
  "surprised",
  "aa",
  "ih",
  "ou",
  "ee",
  "oh",
  "blink",
  "blinkLeft",
  "blinkRight",
  "lookUp",
  "lookDown",
  "lookLeft",
  "lookRight",
  "neutral",
] as const;

const FACE_SET = new Set<string>(SAFE_FACE_MORPHS);

// Anatomical Euler radian bounds: [minX, maxX, minY, maxY, minZ, maxZ]
export const SAFE_BONE_LIMITS: Record<
  string,
  [number, number, number, number, number, number]
> = {
  hips: [-0.8, 0.8, -0.8, 0.8, -1.55, 1.55],
  spine: [-0.6, 0.8, -0.6, 0.6, -0.5, 0.5],
  chest: [-0.5, 0.65, -0.55, 0.55, -0.45, 0.45],
  upperChest: [-0.4, 0.5, -0.45, 0.45, -0.35, 0.35],
  neck: [-0.6, 0.6, -0.8, 0.8, -0.55, 0.55],
  head: [-0.7, 0.7, -1.0, 1.0, -0.65, 0.65],
  leftShoulder: [-0.35, 0.35, -0.35, 0.35, -0.4, 0.45],
  rightShoulder: [-0.35, 0.35, -0.35, 0.35, -0.45, 0.4],
  leftUpperArm: [-1.8, 1.6, -1.6, 1.6, -2.1, 1.2],
  rightUpperArm: [-1.8, 1.6, -1.6, 1.6, -1.2, 2.1],
  leftLowerArm: [-0.5, 0.5, -2.3, 0.2, -0.8, 1.5],
  rightLowerArm: [-0.5, 0.5, -0.2, 2.3, -1.5, 0.8],
  leftHand: [-1.1, 1.1, -0.9, 0.9, -1.1, 1.1],
  rightHand: [-1.1, 1.1, -0.9, 0.9, -1.1, 1.1],
  leftUpperLeg: [-1.8, 1.1, -0.7, 0.7, -0.9, 0.5],
  rightUpperLeg: [-1.8, 1.1, -0.7, 0.7, -0.5, 0.9],
  leftLowerLeg: [-0.1, 2.2, -0.3, 0.3, -0.2, 0.2],
  rightLowerLeg: [-0.1, 2.2, -0.3, 0.3, -0.2, 0.2],
  leftFoot: [-0.8, 0.9, -0.4, 0.4, -0.4, 0.4],
  rightFoot: [-0.8, 0.9, -0.4, 0.4, -0.4, 0.4],
};

const FINGER_RE =
  /^(?:left|right)(?:Thumb(?:Metacarpal|Proximal|Distal)|(?:Index|Middle|Ring|Little)(?:Proximal|Intermediate|Distal))$/;

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function finiteNumber(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  return typeof value === "number" && Number.isFinite(value)
    ? clamp(value, min, max)
    : fallback;
}

export function sanitizeBones(
  input: unknown,
): Record<string, BoneEuler> | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input))
    return undefined;
  const out: Record<string, BoneEuler> = {};
  let count = 0;
  for (const [name, raw] of Object.entries(input as Record<string, unknown>)) {
    if (count >= 40) break;
    if (!Array.isArray(raw) || raw.length !== 3) continue;
    const [rx, ry, rz] = raw;
    if (
      typeof rx !== "number" ||
      typeof ry !== "number" ||
      typeof rz !== "number" ||
      !Number.isFinite(rx) ||
      !Number.isFinite(ry) ||
      !Number.isFinite(rz)
    )
      continue;
    const bounds = SAFE_BONE_LIMITS[name];
    if (bounds) {
      out[name] = [
        clamp(rx, bounds[0], bounds[1]),
        clamp(ry, bounds[2], bounds[3]),
        clamp(rz, bounds[4], bounds[5]),
      ];
      count++;
    } else if (FINGER_RE.test(name)) {
      out[name] = [
        clamp(rx, -0.6, 0.6),
        clamp(ry, -0.6, 0.6),
        clamp(rz, -1.5, 1.5),
      ];
      count++;
    }
  }
  return count ? out : undefined;
}

export function sanitizeFace(
  input: unknown,
): Record<string, number> | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input))
    return undefined;
  const out: Record<string, number> = {};
  let count = 0;
  for (const [name, raw] of Object.entries(input as Record<string, unknown>)) {
    if (count >= 18) break;
    if (!FACE_SET.has(name)) continue;
    if (typeof raw !== "number" || !Number.isFinite(raw)) continue;
    out[name] = clamp(raw, 0, 1);
    count++;
  }
  return count ? out : undefined;
}

export function sanitizeGaze(input: unknown): GazeTarget | undefined {
  return typeof input === "string" && VALID_GAZE.has(input as GazeTarget)
    ? (input as GazeTarget)
    : undefined;
}

export function sanitizeKeyframes(input: unknown): PoseKeyframe[] | undefined {
  if (!Array.isArray(input) || !input.length) return undefined;
  const frames: PoseKeyframe[] = [];
  for (const item of input.slice(0, 6)) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const at = finiteNumber(row.at, -1, 0, 1);
    if (at < 0) continue;
    const bones = sanitizeBones(row.bones);
    const face = sanitizeFace(row.face);
    const gaze = sanitizeGaze(row.gaze);
    if (!bones && !face && !gaze) continue;
    frames.push({ at, bones, face, gaze });
  }
  if (!frames.length) return undefined;
  frames.sort((a, b) => a.at - b.at);
  return frames;
}

export function gestureConfig(
  value: unknown,
  started = Date.now(),
): ProceduralGesture | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const bones = sanitizeBones(v.bones);
  const face = sanitizeFace(v.face);
  const gaze = sanitizeGaze(v.gaze);
  const keyframes = sanitizeKeyframes(v.keyframes);
  const hasFreeform = !!(bones || face || gaze || keyframes);
  const arms =
    typeof v.arms === "string" && VALID_ARMS.has(v.arms as GestureArms)
      ? (v.arms as GestureArms)
      : hasFreeform
        ? "rest"
        : null;
  const head =
    typeof v.head === "string" && VALID_HEAD.has(v.head as GestureHead)
      ? (v.head as GestureHead)
      : hasFreeform
        ? "neutral"
        : null;
  if (!arms || !head) return null;
  const result: ProceduralGesture = {
    arms,
    head,
    intensity: finiteNumber(v.intensity, 0.75, 0.1, 1),
    tempo: finiteNumber(v.tempo, 1, 0.3, 2),
    duration: finiteNumber(v.duration, 4, 0.5, 12),
    started: finiteNumber(v.started, started, 0, Date.now() + 1000),
  };
  if (bones) result.bones = bones;
  if (face) result.face = face;
  if (gaze) result.gaze = gaze;
  if (keyframes) result.keyframes = keyframes;
  if (typeof v.breathing === "number" && Number.isFinite(v.breathing))
    result.breathing = clamp(v.breathing, 0.3, 2.0);
  if (typeof v.sway === "number" && Number.isFinite(v.sway))
    result.sway = clamp(v.sway, 0, 1);
  return result;
}

function smoothstep(x: number): number {
  const c = clamp(x, 0, 1);
  return c * c * (3 - 2 * c);
}

export interface SampledGesturePose {
  envelope: number;
  bones: Record<string, BoneEuler>;
  face: Record<string, number>;
  gaze?: GazeTarget;
}

/**
 * Samples interpolated free-form bones, face morphs, and gaze target for a running gesture.
 * Returns null if the gesture has finished.
 */
export function sampleGesturePose(
  gesture: ProceduralGesture | null | undefined,
  now = Date.now(),
): SampledGesturePose | null {
  if (!gesture) return null;
  const elapsed = (now - gesture.started) / 1000;
  if (elapsed < 0 || elapsed >= gesture.duration) return null;
  const fade = Math.min(0.4, gesture.duration * 0.25);
  const envelope =
    Math.min(1, elapsed / fade, (gesture.duration - elapsed) / fade) *
    gesture.intensity;
  const u = clamp(elapsed / gesture.duration, 0, 1);
  const bones: Record<string, BoneEuler> = { ...(gesture.bones ?? {}) };
  const face: Record<string, number> = { ...(gesture.face ?? {}) };
  let gaze: GazeTarget | undefined = gesture.gaze;

  const frames = gesture.keyframes;
  if (frames?.length) {
    let prev = frames[0];
    let next = frames[frames.length - 1];
    for (let i = 0; i < frames.length; i++) {
      if (frames[i].at <= u) prev = frames[i];
      if (frames[i].at >= u) {
        next = frames[i];
        break;
      }
    }
    const span = next.at - prev.at;
    const t = span > 1e-4 ? smoothstep((u - prev.at) / span) : 0;
    const boneNames = new Set([
      ...Object.keys(prev.bones ?? {}),
      ...Object.keys(next.bones ?? {}),
    ]);
    for (const name of boneNames) {
      const a = prev.bones?.[name] ?? [0, 0, 0];
      const b = next.bones?.[name] ?? a;
      bones[name] = [
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
      ];
    }
    const morphNames = new Set([
      ...Object.keys(prev.face ?? {}),
      ...Object.keys(next.face ?? {}),
    ]);
    for (const name of morphNames) {
      const a = prev.face?.[name] ?? 0;
      const b = next.face?.[name] ?? a;
      face[name] = a + (b - a) * t;
    }
    gaze = (t < 0.5 ? prev.gaze : next.gaze) ?? prev.gaze ?? next.gaze ?? gaze;
  }

  return { envelope, bones, face, gaze };
}
