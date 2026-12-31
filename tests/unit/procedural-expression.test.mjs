import { test } from "node:test";
import assert from "node:assert/strict";
import {
  gestureConfig,
  sanitizeBones,
  sanitizeFace,
  sampleGesturePose,
} from "../../packages/shared-schemas/procedural-gesture.ts";
import {
  parseCompanionActions,
  safeParseCompanionActions,
} from "../../packages/shared-schemas/pet-actions.ts";
import { parseAgentReply } from "../../packages/shared-schemas/agent.ts";
import { takeCompletedSentences } from "../../packages/shared-schemas/sentence-stream.ts";

test("free-form bone and morph inputs clamp to safe anatomical bounds", () => {
  const bones = sanitizeBones({
    head: [5, -5, 0.2],
    leftUpperArm: [0, 0, -99],
    leftIndexDistal: [0, 0, 10],
    evilScript: [1, 1, 1],
    neck: [NaN, 0.2, 0],
  });
  assert.deepEqual(bones?.head, [0.7, -1, 0.2]);
  assert.deepEqual(bones?.leftUpperArm, [0, 0, -2.1]);
  assert.deepEqual(bones?.leftIndexDistal, [0, 0, 1.5]);
  assert.equal(bones?.evilScript, undefined);
  assert.equal(bones?.neck, undefined);

  const face = sanitizeFace({
    happy: 1.8,
    blinkLeft: -0.5,
    ou: 0.4,
    unknownMorph: 1,
  });
  assert.deepEqual(face, { happy: 1, blinkLeft: 0, ou: 0.4 });
});

test("free-form gesture and pose actions parse without requiring legacy presets", () => {
  const now = 1000;
  const g = gestureConfig(
    {
      bones: { head: [0.1, 0.2, 0.15] },
      face: { happy: 0.8, lookRight: 0.5 },
      gaze: "right",
      duration: 6,
      breathing: 1.4,
      sway: 0.3,
    },
    now,
  );
  assert.ok(g);
  assert.equal(g.arms, "rest");
  assert.equal(g.head, "neutral");
  assert.equal(g.gaze, "right");
  assert.equal(g.breathing, 1.4);

  const parsed = parseCompanionActions([
    {
      kind: "pose",
      duration: 4,
      bones: { head: [0, 0.3, 0.1] },
      face: { surprised: 0.7 },
      keyframes: [
        { at: 0, bones: { head: [0, 0, 0] }, face: { happy: 0 } },
        { at: 1, bones: { head: [0, 0.4, 0.2] }, face: { happy: 1 } },
      ],
    },
  ]);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].kind, "gesture");
});

test("sampleGesturePose smoothly interpolates keyframes and fades out", () => {
  const g = gestureConfig(
    {
      duration: 4,
      intensity: 1,
      keyframes: [
        { at: 0, bones: { head: [0, 0, 0] }, face: { happy: 0 }, gaze: "left" },
        {
          at: 1,
          bones: { head: [0.2, 0.4, 0] },
          face: { happy: 1 },
          gaze: "right",
        },
      ],
    },
    1000,
  );
  assert.ok(g);
  const mid = sampleGesturePose(g, 3000);
  assert.ok(mid);
  assert.ok(Math.abs(mid.bones.head[1] - 0.2) < 0.02);
  assert.ok(Math.abs(mid.face.happy - 0.5) < 0.02);
  assert.equal(sampleGesturePose(g, 5500), null);
});

test("takeCompletedSentences streams complete prose without cutting words or code", () => {
  const first = takeCompletedSentences(
    "Hey there, glad you asked! Let me think about the next",
    0,
    false,
  );
  assert.deepEqual(first.sentences, ["Hey there, glad you asked!"]);
  const withCode = takeCompletedSentences(
    "Here is the idea. ```js\nconsole.log(1);\n```",
    0,
    false,
  );
  assert.deepEqual(withCode.sentences, ["Here is the idea."]);
  const flushed = takeCompletedSentences("Here is the idea. Done", 18, true);
  assert.deepEqual(flushed.sentences, ["Done"]);
});

test("parseCompanionActions normalizes harmless expression and verb aliases", () => {
  const parsed = parseCompanionActions([
    { kind: "expression", expression: "curious" },
    { kind: "wave" },
    { kind: "walk", destination: "left" },
  ]);
  assert.equal(parsed.length, 3);
  assert.deepEqual(parsed[0], { kind: "expression", expression: "thinking" });
  assert.equal(parsed[1].kind, "gesture");
  assert.deepEqual(parsed[2], {
    kind: "move",
    gait: "walk",
    destination: "left",
  });
});

test("safeParseCompanionActions drops bad items and parseAgentReply honors route=reply and collapses emoji loops", () => {
  const safe = safeParseCompanionActions([
    { kind: "totally_unknown_thing" },
    { kind: "expression", expression: "happy" },
  ]);
  assert.deepEqual(safe, [{ kind: "expression", expression: "happy" }]);

  const reply = parseAgentReply(
    JSON.stringify({
      route: "reply",
      computerTask: "should be ignored",
      appQuery: "Browser",
      companionActions: [{ kind: "weird_custom" }],
      emotion: "happy",
      text: "سلام! اسم من میو هست." + " 🎨”".repeat(20),
    }),
  );
  assert.equal(reply.computerTask, undefined);
  assert.equal(reply.appQuery, undefined);
  assert.deepEqual(reply.companionActions, []);
  assert.ok(reply.text.startsWith("سلام! اسم من میو هست."));
  assert.ok(reply.text.length < 40);
});

test("parseAgentReply salvages unclosed qwen3 JSON with curly quotes and emojis", () => {
  const broken =
    '{ "appQuery": "microsoft edge", "companionActions": [], "computerTask": "Launch Microsoft Edge web browser.", "emotion": "happy", "route": "action", "text": "Launching Microsoft Edge now!” 😊” 🎨”';
  const reply = parseAgentReply(broken);
  assert.equal(reply.appQuery, "microsoft edge");
  assert.equal(reply.computerTask, "Launch Microsoft Edge web browser.");
  assert.equal(reply.mood, "happy");
  assert.equal(reply.text, "Launching Microsoft Edge now!");
});

test("parseAgentReply strips inline curly-quote emoji noise from the middle of sentences", () => {
  const reply = parseAgentReply(
    JSON.stringify({
      route: "reply",
      emotion: "happy",
      text: "chat.” 😊” 🎨” “It's nice to meet you!",
    }),
  );
  assert.equal(reply.text, "chat. It's nice to meet you!");
});
