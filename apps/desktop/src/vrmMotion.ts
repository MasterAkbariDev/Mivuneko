import * as THREE from "three";
import type { VRM, VRMHumanBoneName } from "@pixiv/three-vrm";
import type { CharacterState } from "../../../packages/character/controller";
import { sampleGesturePose } from "../../../packages/shared-schemas/procedural-gesture";

// Layered organic humanoid animation: natural relaxed stance, smooth breathing,
// emotion-modulated posture/energy, and audio-driven conversational co-speech motion.
const hipOffsets = new WeakMap<VRM, number>();
const origins = new WeakMap<VRM, THREE.Vector3>();
const speechEnergy = new WeakMap<VRM, number>();

export function animateVrm(
  vrm: VRM,
  state: CharacterState,
  time: number,
  delta: number,
  reduced: boolean,
  dragging = false,
) {
  const t = reduced ? 0 : time;
  const mood = state.expression;
  const speaking = state.activity === "speaking" && !reduced && !dragging;
  const targetEnergy = speaking ? THREE.MathUtils.clamp(state.mouth, 0, 1) : 0;
  const prevEnergy = speechEnergy.get(vrm) ?? 0;
  const energyRate = targetEnergy > prevEnergy ? 11 : 4.2;
  const energy = THREE.MathUtils.lerp(
    prevEnergy,
    targetEnergy,
    1 - Math.exp(-energyRate * delta),
  );
  speechEnergy.set(vrm, energy);

  const breathRate =
    state.gesture?.breathing ??
    (["excited", "celebrating", "angry", "nervous"].includes(mood)
      ? 1.28
      : ["sleeping", "relieved", "bored", "sad", "crying"].includes(mood)
        ? 0.72
        : speaking
          ? 1.12
          : 0.96);
  const breath = Math.sin(t * 1.6 * breathRate);
  const breathSub = Math.sin(t * 0.8 * breathRate + 1.1);
  const swayAmp = state.gesture?.sway ?? 0.018;
  const sway =
    Math.sin(t * 0.55) * swayAmp + Math.sin(t * 0.27) * swayAmp * 0.45;
  const wave = Math.sin(t * 2.6);

  // Relaxed anatomical baseline: arms hang gracefully near sides with soft elbows.
  // VRM normalized arms: leftUpperArm z < 0 lowers toward hip; rightUpperArm z > 0 lowers toward hip.
  const pose: Record<string, [number, number, number]> = {
    hips: [0, Math.sin(t * 0.34) * 0.022, sway * 0.65],
    leftShoulder: [0, 0, -0.05 + breath * 0.014],
    rightShoulder: [0, 0, 0.05 - breath * 0.014],
    leftUpperArm: [0.06, -0.08, -1.28 + Math.sin(t * 0.48) * 0.02],
    rightUpperArm: [0.06, 0.08, 1.28 - Math.sin(t * 0.48 + 0.8) * 0.02],
    leftLowerArm: [0.04, -0.26, 0.06 + breath * 0.012],
    rightLowerArm: [0.04, 0.26, -0.06 - breath * 0.012],
    leftHand: [0.04, 0.04, -0.05 + Math.sin(t * 0.78) * 0.022],
    rightHand: [0.04, -0.04, 0.05 - Math.sin(t * 0.78 + 0.9) * 0.022],
    chest: [breath * 0.018 + breathSub * 0.006, sway * 0.45, sway * 0.6],
    spine: [0.02, -sway * 0.25, sway * 0.35],
    neck: [
      breath * 0.008,
      Math.sin(t * 0.39) * 0.025,
      Math.sin(t * 0.29) * 0.018,
    ],
    head: [
      Math.sin(t * 0.68) * 0.016,
      Math.sin(t * 0.41) * 0.045 + Math.sin(t * 0.93) * 0.012,
      Math.sin(t * 0.57) * 0.028,
    ],
    leftUpperLeg: [0.02, 0.03, -0.02],
    rightUpperLeg: [-0.02, -0.03, 0.02],
    leftLowerLeg: [0.03, 0, 0],
    rightLowerLeg: [0.05, 0, 0],
    leftFoot: [0, 0, 0],
    rightFoot: [0, 0, 0],
  };

  // Subtle posture & energy modulation per emotion (never yanks arms into stiff T-pose statues).
  if (["happy", "love", "wink", "joking", "teasing"].includes(mood)) {
    pose.chest[0] -= 0.035;
    pose.chest[2] += Math.sin(t * 1.1) * 0.016;
    pose.head[0] -= 0.025;
    pose.head[2] +=
      (mood === "teasing" ? -0.09 : 0.075) + Math.sin(t * 0.9) * 0.02;
    pose.leftShoulder[2] -= 0.02;
    pose.rightShoulder[2] += 0.02;
    pose.leftLowerArm = [0.06, -0.44, 0.1];
    pose.rightLowerArm = [0.06, 0.44, -0.1];
  } else if (["excited", "celebrating", "proud"].includes(mood)) {
    const bounce =
      mood === "proud" ? 0.01 : Math.abs(Math.sin(t * 2.8)) * 0.022;
    pose.chest[0] -= 0.055;
    pose.chest[2] += Math.sin(t * 2.1) * 0.022;
    pose.head[0] -= 0.05 + bounce;
    pose.head[2] += Math.sin(t * 1.6) * 0.04;
    pose.leftUpperArm = [-0.08, -0.14, -1.14];
    pose.rightUpperArm = [-0.08, 0.14, 1.14];
    pose.leftLowerArm = [0.12, -0.78, 0.16];
    pose.rightLowerArm = [0.12, 0.78, -0.16];
  } else if (["angry", "determined"].includes(mood)) {
    pose.chest[0] += 0.045;
    pose.head[0] += 0.075;
    pose.leftShoulder[2] -= 0.045;
    pose.rightShoulder[2] += 0.045;
    pose.leftUpperArm = [0.12, -0.18, -1.2];
    pose.rightUpperArm = [0.12, 0.18, 1.2];
    pose.leftLowerArm = [0.08, -0.55, 0.14];
    pose.rightLowerArm = [0.08, 0.55, -0.14];
  } else if (["sad", "crying", "concerned"].includes(mood)) {
    const sigh = Math.sin(t * 0.9) * 0.012;
    pose.spine[0] += 0.065;
    pose.chest[0] += 0.04 + sigh;
    pose.head[0] += 0.16 + (mood === "crying" ? Math.sin(t * 4.5) * 0.014 : 0);
    pose.head[2] += 0.06;
    pose.leftShoulder[2] += 0.035;
    pose.rightShoulder[2] -= 0.035;
    pose.leftUpperArm = [0.12, -0.08, -1.33];
    pose.rightUpperArm = [0.12, 0.08, 1.33];
    pose.leftLowerArm = [0.08, -0.42, 0.1];
    pose.rightLowerArm = [0.08, 0.42, -0.1];
  } else if (["curious", "confused", "thinking", "listening"].includes(mood)) {
    pose.chest[0] -= 0.025;
    pose.head[0] += mood === "thinking" ? -0.035 : 0.02;
    pose.head[1] += mood === "thinking" ? 0.11 : Math.sin(t * 0.5) * 0.05;
    pose.head[2] +=
      (mood === "confused" ? 0.15 : 0.11) + Math.sin(t * 0.7) * 0.02;
    pose.rightLowerArm = [0.08, mood === "thinking" ? 0.72 : 0.36, -0.12];
  } else if (["shy", "embarrassed", "nervous"].includes(mood)) {
    pose.spine[0] += 0.03;
    pose.head[0] += 0.13;
    pose.head[1] += mood === "nervous" ? Math.sin(t * 1.4) * 0.08 : -0.12;
    pose.head[2] -= 0.08;
    pose.leftShoulder[2] += 0.03;
    pose.rightShoulder[2] -= 0.03;
    pose.leftUpperArm = [0.14, -0.16, -1.31];
    pose.rightUpperArm = [0.14, 0.16, 1.31];
    pose.leftLowerArm = [0.1, -0.64, 0.14];
    pose.rightLowerArm = [0.1, 0.64, -0.14];
  } else if (mood === "surprised") {
    pose.chest[0] -= 0.05;
    pose.head[0] -= 0.08;
    pose.leftUpperArm = [-0.08, -0.12, -1.16];
    pose.rightUpperArm = [-0.08, 0.12, 1.16];
    pose.leftLowerArm = [0.1, -0.68, 0.16];
    pose.rightLowerArm = [0.1, 0.68, -0.16];
  } else if (mood === "bored") {
    pose.spine[0] += 0.04;
    pose.head[0] += 0.09;
    pose.head[2] += 0.08;
  } else if (mood === "relieved") {
    pose.chest[0] -= 0.025 + Math.sin(t * 0.7) * 0.015;
    pose.head[0] += 0.05;
  } else if (mood === "sleeping") {
    pose.head[0] += 0.18 + Math.sin(t * 0.65) * 0.04;
    pose.head[2] += 0.12;
  }

  // Kyndred-style co-speech conversational life: smooth phrase-driven nods, lean-in,
  // and gentle asymmetric waist-to-chest hand gestures synced to speech amplitude.
  if (speaking && ["idle", "sit"].includes(state.body)) {
    const speakWaveA = Math.sin(t * 1.9);
    const speakWaveB = Math.sin(t * 1.15 + 1.4);
    const phraseEmphasis = 0.3 + 0.7 * energy;
    const warmLift = energy;

    // Gentle forward engagement + subtle rhythmic head nod & tilt.
    pose.chest[0] -= 0.025 * phraseEmphasis;
    pose.chest[1] += speakWaveB * 0.028 * phraseEmphasis;
    pose.chest[2] += Math.sin(t * 0.9) * 0.014;
    pose.neck[0] += speakWaveA * 0.025 * warmLift;
    pose.head[0] += (Math.sin(t * 2.4) * 0.055 - 0.02) * warmLift;
    pose.head[1] += speakWaveB * 0.055 * phraseEmphasis;
    pose.head[2] += Math.sin(t * 1.35 + 0.5) * 0.05 * phraseEmphasis;

    // Fluid natural conversational forearms & palms (stay comfortably below shoulder height).
    const rightActive = Math.max(0, 0.5 + 0.5 * Math.sin(t * 1.3));
    const leftActive = Math.max(0, 0.5 + 0.5 * Math.sin(t * 1.05 + 2.2));
    const rAmt = warmLift * (0.45 + 0.55 * rightActive);
    const lAmt = warmLift * (0.35 + 0.5 * leftActive);
    pose.rightUpperArm[0] -= 0.22 * rAmt;
    pose.rightUpperArm[2] -= 0.16 * rAmt;
    pose.rightLowerArm[0] += 0.14 * rAmt;
    pose.rightLowerArm[1] += 0.62 * rAmt;
    pose.rightLowerArm[2] -= 0.12 * rAmt;
    pose.rightHand[0] += Math.sin(t * 2.3) * 0.08 * rAmt;
    pose.rightHand[2] += Math.cos(t * 1.9) * 0.09 * rAmt;

    pose.leftUpperArm[0] -= 0.18 * lAmt;
    pose.leftUpperArm[2] += 0.12 * lAmt;
    pose.leftLowerArm[0] += 0.1 * lAmt;
    pose.leftLowerArm[1] -= 0.48 * lAmt;
    pose.leftLowerArm[2] += 0.1 * lAmt;
    pose.leftHand[0] += Math.sin(t * 2.1 + 1.0) * 0.06 * lAmt;
    pose.leftHand[2] -= Math.cos(t * 1.7 + 0.8) * 0.07 * lAmt;
  }

  if (state.body === "walk" || state.body === "run") {
    const stride = Math.sin(t * (state.body === "run" ? 9 : 6));
    pose.leftUpperLeg = [stride * (state.body === "run" ? 0.65 : 0.42), 0, 0];
    pose.rightUpperLeg = [-stride * (state.body === "run" ? 0.65 : 0.42), 0, 0];
    pose.leftLowerLeg = [Math.max(0, -stride) * 0.5, 0, 0];
    pose.rightLowerLeg = [Math.max(0, stride) * 0.5, 0, 0];
    pose.leftUpperArm = [-stride * 0.3, 0, -1.35];
    pose.rightUpperArm = [stride * 0.3, 0, 1.35];
  } else if (state.body === "sit") {
    pose.leftUpperLeg = [-1.2, 0, -0.08];
    pose.rightUpperLeg = [-1.2, 0, 0.08];
    pose.leftLowerLeg = [1.35, 0, 0];
    pose.rightLowerLeg = [1.35, 0, 0];
  } else if (state.body === "dance") {
    pose.leftUpperArm = [wave * 0.2, 0, -0.3 + wave * 0.6];
    pose.rightUpperArm = [-wave * 0.2, 0, 0.3 + wave * 0.6];
    pose.leftLowerArm = [0, 0.8, 0];
    pose.rightLowerArm = [0, -0.8, 0];
    pose.chest = [0, Math.sin(t * 2) * 0.15, wave * 0.12];
    pose.leftUpperLeg = [wave * 0.15, 0, -0.06];
    pose.rightUpperLeg = [-wave * 0.15, 0, 0.06];
  } else if (state.body === "lie") {
    pose.hips = [0, 0, -1.45];
    pose.spine = [0, 0, 0];
    pose.chest = [0.05, 0, 0];
    pose.head = [-0.05, 0.08, 0.15];
    pose.leftUpperArm = [-0.2, 0, -1.1];
    pose.leftLowerArm = [0, -1.3, 0];
    pose.rightUpperArm = [0, 0, 1.1];
    pose.rightLowerArm = [0, 0.4, 0];
    pose.leftUpperLeg = [-0.1, 0, -0.12];
    pose.rightUpperLeg = [-0.24, 0, 0.12];
    pose.leftLowerLeg = [0.2, 0, 0];
    pose.rightLowerLeg = [0.4, 0, 0];
  } else if (state.body === "sleep") pose.head = [0.25, 0, 0.22];
  const gesture = state.gesture;
  const sampledFreeform =
    gesture && !reduced && !dragging ? sampleGesturePose(gesture) : null;
  if (
    gesture &&
    !reduced &&
    !dragging &&
    !["walk", "run"].includes(state.body)
  ) {
    const elapsed = (Date.now() - gesture.started) / 1000;
    if (elapsed >= 0 && elapsed < gesture.duration) {
      const envelope =
        Math.min(1, elapsed * 3, (gesture.duration - elapsed) * 3) *
        gesture.intensity;
      const swing = Math.sin(elapsed * gesture.tempo * 5),
        slow = Math.sin(elapsed * gesture.tempo * 2);
      const apply = (bone: string, angles: [number, number, number]) => {
        if (!pose[bone]) pose[bone] = [0, 0, 0];
        pose[bone] = pose[bone].map((v, i) =>
          THREE.MathUtils.lerp(v, angles[i], envelope),
        ) as [number, number, number];
      };
      if (gesture.arms === "wave") {
        apply("rightUpperArm", [0, 0, 0.2]);
        apply("rightLowerArm", [0, 1.5, -0.4]);
        apply("rightHand", [0.1, 0, swing * 0.45]);
      }
      if (gesture.arms === "open" || gesture.arms === "stretch") {
        const raised = gesture.arms === "stretch";
        apply("leftUpperArm", [-0.1, 0, raised ? 0.1 : -0.6]);
        apply("rightUpperArm", [-0.1, 0, raised ? -0.1 : 0.6]);
        apply("leftLowerArm", [0, -0.7, slow * 0.1]);
        apply("rightLowerArm", [0, 0.7, -slow * 0.1]);
      }
      if (gesture.arms === "raised") {
        apply("leftUpperArm", [0, 0, 0.2]);
        apply("rightUpperArm", [0, 0, -0.2]);
        apply("leftLowerArm", [0, -0.6, 0.3]);
        apply("rightLowerArm", [0, 0.6, -0.3]);
      }
      if (gesture.arms === "folded" || gesture.arms === "clap") {
        const clap =
          gesture.arms === "clap" ? 0.25 + 0.2 * Math.abs(swing) : 0.55;
        apply("leftUpperArm", [-0.3, -0.2, -0.8]);
        apply("rightUpperArm", [-0.3, 0.2, 0.8]);
        apply("leftLowerArm", [0, -1.65, clap]);
        apply("rightLowerArm", [0, 1.65, -clap]);
      }
      if (gesture.arms === "point-left") {
        apply("leftUpperArm", [0, 0, -0.05]);
        apply("leftLowerArm", [0, -0.1, 0]);
      }
      if (gesture.arms === "point-right") {
        apply("rightUpperArm", [0, 0, 0.05]);
        apply("rightLowerArm", [0, 0.1, 0]);
      }
      if (gesture.head === "nod") apply("head", [swing * 0.16, 0, 0]);
      if (gesture.head === "shake") apply("head", [0, swing * 0.25, 0]);
      if (gesture.head === "tilt") apply("head", [0.05, 0, 0.2 + slow * 0.05]);
      if (gesture.head === "bow") {
        apply("spine", [0.32, 0, 0]);
        apply("head", [0.25, 0, 0]);
      }
      // Free-form bone/keyframe poses authored directly by the model or Studio sliders.
      if (sampledFreeform) {
        for (const [bone, angles] of Object.entries(sampledFreeform.bones)) {
          apply(bone, angles);
        }
      }
    }
  }
  if (dragging) {
    pose.hips = [0, 0, 0];
    const swing = Math.sin(t * 4) * 0.12;
    pose.leftUpperArm = [0.18 + swing, 0, -1.65];
    pose.rightUpperArm = [0.18 - swing, 0, 1.65];
    pose.leftLowerArm = [0, -0.15, 0];
    pose.rightLowerArm = [0, 0.15, 0];
    pose.leftUpperLeg = [0.12 + swing, 0, -0.08];
    pose.rightUpperLeg = [0.12 - swing, 0, 0.08];
    pose.leftLowerLeg = [0.2, 0, 0];
    pose.rightLowerLeg = [0.25, 0, 0];
    pose.chest = [-0.08, 0, swing * 0.4];
    pose.head = [0.08, 0, -swing * 0.6];
  }
  // Normalized elbows bend forward with negative Y on the left, positive on the right.
  // Keep the forearm hinge anatomically consistent for preset gestures while allowing
  // free-form custom poses to specify validated rotations directly.
  if (!sampledFreeform || !Object.keys(sampledFreeform.bones).length) {
    pose.leftUpperArm[1] = -Math.abs(pose.leftUpperArm[1]);
    pose.rightUpperArm[1] = Math.abs(pose.rightUpperArm[1]);
    pose.leftLowerArm[1] = -Math.abs(pose.leftLowerArm[1]);
    pose.rightLowerArm[1] = Math.abs(pose.rightLowerArm[1]);
  }
  // VRM normalized fingers curl around their local Z axes, mirrored by hand.
  // Optional finger bones are skipped naturally by the pose application below.
  for (const side of ["left", "right"] as const) {
    const direction = side === "left" ? -1 : 1;
    const activeArms =
      gesture && Date.now() - gesture.started < gesture.duration * 1000
        ? gesture.arms
        : "rest";
    const pointing = activeArms === `point-${side}`;
    const open =
      ["wave", "open", "raised", "clap", "stretch"].includes(
        gesture?.arms ?? "",
      ) || ["surprised", "excited"].includes(mood);
    const fist = ["angry", "determined"].includes(mood) || state.body === "run";
    for (const finger of ["Index", "Middle", "Ring", "Little"]) {
      const relaxedBase =
        finger === "Index"
          ? 0.36
          : finger === "Middle"
            ? 0.48
            : finger === "Ring"
              ? 0.58
              : 0.68;
      const microFlex =
        Math.sin(t * 0.85 + (side === "left" ? 0 : 0.7)) * 0.035;
      const curl =
        pointing && finger === "Index"
          ? 0.02
          : pointing || fist
            ? 1.05
            : open
              ? 0.14
              : relaxedBase + microFlex;
      for (const [joint, factor] of [
        ["Proximal", 1],
        ["Intermediate", 0.8],
        ["Distal", 0.6],
      ] as const) {
        const fingerKey = `${side}${finger}${joint}`;
        if (!sampledFreeform?.bones[fingerKey]) {
          pose[fingerKey] = [0, 0, direction * curl * factor];
        }
      }
    }
    if (!sampledFreeform?.bones[`${side}ThumbMetacarpal`]) {
      pose[`${side}ThumbMetacarpal`] = [
        0.12,
        direction * (fist ? 0.4 : 0.12),
        direction * 0.15,
      ];
    }
    if (!sampledFreeform?.bones[`${side}ThumbProximal`]) {
      pose[`${side}ThumbProximal`] = [0, 0, direction * (fist ? 0.55 : 0.12)];
    }
    if (!sampledFreeform?.bones[`${side}ThumbDistal`]) {
      pose[`${side}ThumbDistal`] = [0, 0, direction * (fist ? 0.35 : 0.08)];
    }
  }
  const alphaBody = 1 - Math.exp(-5.2 * delta),
    alphaHead = 1 - Math.exp(-7.0 * delta),
    alphaDetail = 1 - Math.exp(-9.0 * delta),
    q = new THREE.Quaternion(),
    e = new THREE.Euler();
  for (const [name, angles] of Object.entries(pose)) {
    const bone = vrm.humanoid.getNormalizedBoneNode(name as VRMHumanBoneName);
    if (!bone) continue;
    const alpha =
      name === "head" || name === "neck"
        ? alphaHead
        : name.includes("Hand") ||
            name.includes("Index") ||
            name.includes("Middle") ||
            name.includes("Ring") ||
            name.includes("Little") ||
            name.includes("Thumb")
          ? alphaDetail
          : alphaBody;
    bone.quaternion.slerp(q.setFromEuler(e.set(...angles)), alpha);
  }
  const alpha = alphaBody;
  const hips = vrm.humanoid.getNormalizedBoneNode("hips");
  if (hips) {
    if (!origins.has(vrm)) origins.set(vrm, hips.position.clone());
    hips.position.copy(origins.get(vrm)!);
    const target =
      state.body === "lie" && !dragging
        ? -0.5
        : state.body === "sit" && !dragging
          ? -0.38
          : breath * 0.004;
    const previous = hipOffsets.get(vrm) ?? target;
    const next = THREE.MathUtils.lerp(previous, target, alpha);
    hipOffsets.set(vrm, next);
    hips.position.y += next;
  }
}
