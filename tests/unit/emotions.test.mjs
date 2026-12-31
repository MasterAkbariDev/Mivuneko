import test from "node:test";
import assert from "node:assert/strict";
import { vrmFace, vrmEffect } from "../../packages/character/expressions.ts";
import { moods as allMoods } from "../../packages/character/index.ts";
import { desktopIntent } from "../../packages/shared-schemas/desktop-intent.ts";
test("expressive faces use distinct blends rather than duplicate mood presets", () => {
  const moods = [
    "happy",
    "sad",
    "crying",
    "concerned",
    "angry",
    "determined",
    "surprised",
    "curious",
    "thinking",
    "confused",
    "shy",
    "love",
    "teasing",
    "joking",
    "wink",
    "proud",
    "sleeping",
    "celebrating",
    "excited",
    "bored",
    "nervous",
    "relieved",
    "embarrassed",
  ];
  assert.equal(
    new Set(moods.map((m) => JSON.stringify(vrmFace(m)))).size,
    moods.length,
  );
  assert.ok(vrmFace("crying").sad > vrmFace("sad").sad);
  assert.ok(vrmFace("sleeping").blinkLeft > 0.5);
  for (const m of ["bored", "nervous", "relieved", "embarrassed"]) {
    assert.ok(allMoods.includes(m), `${m} missing from controller moods`);
    assert.ok(vrmEffect(m), `${m} missing VRM effect`);
  }
});
test("natural freedom requests resume automatic behavior", () => {
  for (const text of [
    "be free",
    "move freely",
    "do your own thing",
    "roam freely",
    "you are free",
    "resume free roaming",
  ])
    assert.equal(desktopIntent(text)?.kind, "automatic", text);
});
