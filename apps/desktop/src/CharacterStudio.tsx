import { isNative } from "./broker";
import { performCompanionActions } from "./performCompanionActions";
import { CustomSelect } from "./CustomSelect";
import { RangeSlider } from "./RangeSlider";
import { cancelCompanionTask } from "./companionTask";
import { Icon } from "./Icon";
import { CharacterPackLibrary } from "./CharacterPackLibrary";
import { SpriteCanvas } from "./SpriteCanvas";
import { spriteFrame } from "./spriteFrames";
import { useState } from "react";
import { characters } from "./lunaModel";
import { companionName } from "./companionName";
import { gestureConfig } from "../../../packages/shared-schemas/procedural-gesture";
import { updatePreferences, usePreferences } from "./preferences";
import type { CharacterId } from "../../../packages/shared-schemas/preferences.ts";
import { ModelSettings } from "./ModelSettings";
import { usePetSession } from "./session";
import { CompanionVisual } from "./CompanionVisual";

export function CharacterStudio({
  onOpenGuide,
  onOpenVoice,
}: {
  onOpenGuide: () => void;
  onOpenVoice?: () => void;
}) {
  const p = usePreferences();
  const session = usePetSession();
  const [performanceError, setPerformanceError] = useState("");
  const [placingRest, setPlacingRest] = useState(false);
  async function lieDown() {
    setPerformanceError("");
    setPlacingRest(true);
    try {
      if (isNative)
        await performCompanionActions(
          [{ kind: "lie" }],
          new AbortController().signal,
        );
      else updatePreferences({ petMode: "lie", petExpression: "auto" });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError"))
        setPerformanceError(String(error));
    } finally {
      setPlacingRest(false);
    }
  }
  const [arms, setArms] = useState("wave"),
    [head, setHead] = useState("nod"),
    [strength, setStrength] = useState(0.65),
    [tempo, setTempo] = useState(1),
    [headPitch, setHeadPitch] = useState(0),
    [headYaw, setHeadYaw] = useState(0),
    [headTilt, setHeadTilt] = useState(0),
    [armLift, setArmLift] = useState(0),
    [morphHappy, setMorphHappy] = useState(0),
    [morphSurprised, setMorphSurprised] = useState(0),
    [morphSad, setMorphSad] = useState(0),
    [morphAngry, setMorphAngry] = useState(0),
    [sculptGaze, setSculptGaze] = useState<
      "camera" | "left" | "right" | "up" | "down" | "away"
    >("camera");
  function applySculptPose(
    next: Partial<{
      headPitch: number;
      headYaw: number;
      headTilt: number;
      armLift: number;
      morphHappy: number;
      morphSurprised: number;
      morphSad: number;
      morphAngry: number;
      sculptGaze: "camera" | "left" | "right" | "up" | "down" | "away";
    }> = {},
  ) {
    const hp = next.headPitch ?? headPitch;
    const hy = next.headYaw ?? headYaw;
    const ht = next.headTilt ?? headTilt;
    const al = next.armLift ?? armLift;
    const mh = next.morphHappy ?? morphHappy;
    const ms = next.morphSurprised ?? morphSurprised;
    const md = next.morphSad ?? morphSad;
    const ma = next.morphAngry ?? morphAngry;
    const gz = next.sculptGaze ?? sculptGaze;
    cancelCompanionTask();
    updatePreferences({
      petGesture: gestureConfig({
        arms: "rest",
        head: "neutral",
        intensity: 1,
        tempo: 1,
        duration: 12,
        gaze: gz,
        bones: {
          head: [hp, hy, ht],
          rightUpperArm: [0, 0, 1.35 - al * 1.4],
          leftUpperArm: [0, 0, -1.35 + al * 1.4],
        },
        face: {
          happy: mh,
          surprised: ms,
          sad: md,
          angry: ma,
        },
      }),
      petMode: "stand",
      petExpression: "auto",
    });
  }
  function playGesture(nextArms = arms, nextHead = head) {
    cancelCompanionTask();
    updatePreferences({
      petGesture: gestureConfig({
        arms: nextArms,
        head: nextHead,
        intensity: strength,
        tempo,
        duration: 5,
      }),
      petMode: "stand",
      petExpression: p.petExpression === "sleeping" ? "auto" : p.petExpression,
    });
  }
  const [format, setFormat] = useState<"2D" | "2.5D" | "3D">(
    p.renderer !== "2d" ? "3D" : p.illustrationDepth ? "2.5D" : "2D",
  );
  return (
    <section className="character-studio" aria-label="Character studio">
      <div className="character-browser-toolbar">
        {" "}
        <div
          className="character-format-tabs"
          role="tablist"
          aria-label="Character dimensions"
        >
          {(["2D", "2.5D", "3D"] as const).map((value) => (
            <button
              key={value}
              role="tab"
              aria-selected={format === value}
              aria-controls="character-models"
              id={`format-${value}`}
              onClick={() => {
                setFormat(value);
                if (value === "3D" && p.renderer === "2d")
                  updatePreferences({
                    renderer: "sample-vrm",
                    activePackId: "",
                    activePackName: "",
                    petExpression: "auto",
                  });
                else if (
                  value !== "3D" &&
                  (p.renderer !== "2d" ||
                    p.illustrationDepth !== (value === "2.5D"))
                )
                  updatePreferences({
                    renderer: "2d",
                    character: value === "2.5D" ? "mochi" : "luna",
                    illustrationDepth: value === "2.5D",
                    activePackId: "",
                    activePackName: "",
                    petExpression: "auto",
                  });
              }}
            >
              {value}
              <small>
                {value === "2D"
                  ? "Illustrated poses"
                  : value === "2.5D"
                    ? "Illustrations with depth"
                    : "Animated VRM"}
              </small>
            </button>
          ))}
        </div>
        <div className="character-studio-head">
          <button
            className="primary"
            onClick={() => {
              document
                .querySelector<HTMLInputElement>(
                  format === "3D"
                    ? 'input[aria-label="Import VRM file"]'
                    : '.pack-library input[type="file"]',
                )
                ?.click();
            }}
          >
            <Icon name="plus" />
            Import character
          </button>
        </div>
      </div>
      <aside className="character-inspector">
        <h2>{companionName(p)}</h2>
        <div
          className="character-live-preview"
          aria-label="Live character preview"
        >
          <CompanionVisual
            mood={session.mood}
            mouth={session.mouth}
            emotion={session.emotion}
          />
        </div>
        <h3>Expressions</h3>
        <div className="inspector-expressions">
          {["happy", "sad", "sleeping", "love", "thinking", "excited"].map(
            (expression) => (
              <button
                key={expression}
                data-expression={expression}
                aria-pressed={p.petExpression === expression}
                onClick={() =>
                  updatePreferences({
                    petExpression: expression as typeof p.petExpression,
                  })
                }
              >
                {p.renderer === "2d" && !p.activePackId ? (
                  <SpriteCanvas
                    className="expression-tile-art"
                    frame={spriteFrame(
                      p.character,
                      expression as any,
                      "stand",
                      0,
                      0,
                    )}
                  />
                ) : p.renderer === "sample-vrm" &&
                  ["happy", "sad", "sleeping"].includes(expression) ? (
                  <img
                    className="expression-tile-art"
                    src={`/models/haru-${["happy", "sad", "sleeping"].includes(expression) ? expression : "happy"}.png`}
                    alt=""
                    onError={(e) => {
                      e.currentTarget.style.display = "none";
                    }}
                  />
                ) : (
                  <Icon name="sparkle" />
                )}
                <span>
                  {expression === "sleeping"
                    ? "Sleepy"
                    : expression.charAt(0).toUpperCase() + expression.slice(1)}
                </span>
              </button>
            ),
          )}
        </div>
        {(!p.activePackId || p.renderer !== "2d") && (
          <details className="extra-expressions">
            <summary>More expressions</summary>
            <div className="inspector-expressions">
              {[
                "crying",
                "angry",
                "surprised",
                "shy",
                "proud",
                "wink",
                "confused",
                "determined",
                "joking",
                "teasing",
                "bored",
                "nervous",
                "relieved",
                "embarrassed",
              ].map((expression) => (
                <button
                  key={expression}
                  data-expression={expression}
                  aria-pressed={p.petExpression === expression}
                  onClick={() =>
                    updatePreferences({
                      petExpression: expression as typeof p.petExpression,
                    })
                  }
                >
                  {expression.charAt(0).toUpperCase() + expression.slice(1)}
                </button>
              ))}
            </div>
          </details>
        )}
        {p.renderer !== "2d" && (
          <>
            <details className="gesture-options">
              <summary>Live performance</summary>
              <div className="inspector-expressions">
                {[
                  ["Wave", "wave", "neutral"],
                  ["Nod", "rest", "nod"],
                  ["Bow", "rest", "bow"],
                  ["Stretch", "stretch", "tilt"],
                  ["Clap", "clap", "neutral"],
                ].map(([label, arms, head]) => (
                  <button key={label} onClick={() => playGesture(arms, head)}>
                    {label}
                  </button>
                ))}
                <button disabled={placingRest} onClick={() => void lieDown()}>
                  Lie down
                </button>
              </div>
              {performanceError && (
                <p className="error" role="alert">
                  {performanceError}
                </p>
              )}
              <div className="gesture-composer">
                <label>
                  Arms
                  <CustomSelect
                    aria-label="Gesture arms"
                    value={arms}
                    onChange={(e) => setArms(e.target.value)}
                  >
                    {[
                      "rest",
                      "open",
                      "raised",
                      "folded",
                      "point-left",
                      "point-right",
                      "wave",
                      "clap",
                      "stretch",
                    ].map((v) => (
                      <option key={v} value={v}>
                        {v.replaceAll("-", " ")}
                      </option>
                    ))}
                  </CustomSelect>
                </label>
                <label>
                  Head
                  <CustomSelect
                    aria-label="Gesture head"
                    value={head}
                    onChange={(e) => setHead(e.target.value)}
                  >
                    {["neutral", "nod", "shake", "tilt", "bow"].map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </CustomSelect>
                </label>
                <label>
                  Strength · {Math.round(strength * 100)}%
                  <RangeSlider
                    aria-label="Gesture strength"
                    min="0.1"
                    max="1"
                    step="0.05"
                    value={strength}
                    onChange={(e) => setStrength(Number(e.target.value))}
                  />
                </label>
                <label>
                  Tempo · {tempo.toFixed(1)}×
                  <RangeSlider
                    aria-label="Gesture tempo"
                    min="0.3"
                    max="2"
                    step="0.1"
                    value={tempo}
                    onChange={(e) => setTempo(Number(e.target.value))}
                  />
                </label>
                <div className="gesture-playback">
                  <button
                    type="button"
                    className="primary"
                    onClick={() => playGesture()}
                  >
                    Play gesture
                  </button>
                  <button
                    type="button"
                    onClick={() => updatePreferences({ petGesture: null })}
                  >
                    Stop gesture
                  </button>
                </div>
              </div>
            </details>
            <details className="gesture-options">
              <summary>Pose &amp; morph sculptor</summary>
              <div className="gesture-composer">
                <label>
                  Head pitch · {headPitch.toFixed(2)} rad
                  <RangeSlider
                    aria-label="Head pitch"
                    min="-0.6"
                    max="0.6"
                    step="0.05"
                    value={headPitch}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setHeadPitch(v);
                      applySculptPose({ headPitch: v });
                    }}
                  />
                </label>
                <label>
                  Head yaw · {headYaw.toFixed(2)} rad
                  <RangeSlider
                    aria-label="Head yaw"
                    min="-0.8"
                    max="0.8"
                    step="0.05"
                    value={headYaw}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setHeadYaw(v);
                      applySculptPose({ headYaw: v });
                    }}
                  />
                </label>
                <label>
                  Head tilt · {headTilt.toFixed(2)} rad
                  <RangeSlider
                    aria-label="Head tilt"
                    min="-0.5"
                    max="0.5"
                    step="0.05"
                    value={headTilt}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setHeadTilt(v);
                      applySculptPose({ headTilt: v });
                    }}
                  />
                </label>
                <label>
                  Arm lift · {Math.round(armLift * 100)}%
                  <RangeSlider
                    aria-label="Arm lift"
                    min="0"
                    max="1"
                    step="0.05"
                    value={armLift}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setArmLift(v);
                      applySculptPose({ armLift: v });
                    }}
                  />
                </label>
                <label>
                  Happy morph · {Math.round(morphHappy * 100)}%
                  <RangeSlider
                    aria-label="Happy morph"
                    min="0"
                    max="1"
                    step="0.05"
                    value={morphHappy}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setMorphHappy(v);
                      applySculptPose({ morphHappy: v });
                    }}
                  />
                </label>
                <label>
                  Surprised morph · {Math.round(morphSurprised * 100)}%
                  <RangeSlider
                    aria-label="Surprised morph"
                    min="0"
                    max="1"
                    step="0.05"
                    value={morphSurprised}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setMorphSurprised(v);
                      applySculptPose({ morphSurprised: v });
                    }}
                  />
                </label>
                <label>
                  Sad morph · {Math.round(morphSad * 100)}%
                  <RangeSlider
                    aria-label="Sad morph"
                    min="0"
                    max="1"
                    step="0.05"
                    value={morphSad}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setMorphSad(v);
                      applySculptPose({ morphSad: v });
                    }}
                  />
                </label>
                <label>
                  Angry morph · {Math.round(morphAngry * 100)}%
                  <RangeSlider
                    aria-label="Angry morph"
                    min="0"
                    max="1"
                    step="0.05"
                    value={morphAngry}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setMorphAngry(v);
                      applySculptPose({ morphAngry: v });
                    }}
                  />
                </label>
                <label>
                  Gaze target
                  <CustomSelect
                    aria-label="Sculpt gaze target"
                    value={sculptGaze}
                    onChange={(e) => {
                      const v = e.target.value as typeof sculptGaze;
                      setSculptGaze(v);
                      applySculptPose({ sculptGaze: v });
                    }}
                  >
                    {["camera", "left", "right", "up", "down", "away"].map(
                      (v) => (
                        <option key={v} value={v}>
                          {v.charAt(0).toUpperCase() + v.slice(1)}
                        </option>
                      ),
                    )}
                  </CustomSelect>
                </label>
                <div className="gesture-playback">
                  <button
                    type="button"
                    onClick={() => {
                      setHeadPitch(0);
                      setHeadYaw(0);
                      setHeadTilt(0);
                      setArmLift(0);
                      setMorphHappy(0);
                      setMorphSurprised(0);
                      setMorphSad(0);
                      setMorphAngry(0);
                      setSculptGaze("camera");
                      updatePreferences({ petGesture: null });
                    }}
                  >
                    Reset pose
                  </button>
                </div>
              </div>
            </details>
          </>
        )}
        <h3>Voice</h3>
        <button className="inspector-voice" onClick={onOpenVoice}>
          Character voice settings ↗
        </button>
        <button
          className="primary"
          onClick={() => {
            if ("__TAURI_INTERNALS__" in window)
              void import("@tauri-apps/api/core").then(({ invoke }) =>
                invoke("recover_pet", { center: false }),
              );
          }}
        >
          Use character
        </button>
        <button onClick={onOpenGuide}>Character guide</button>
      </aside>
      <div
        id="character-models"
        role="tabpanel"
        aria-labelledby={`format-${format}`}
      >
        {format === "3D" ? (
          <ModelSettings only3D />
        ) : (
          <>
            <p className="hint">
              {format === "2.5D"
                ? "A dedicated illustrated companion with subtle depth and cursor-driven perspective."
                : "Illustrated companions with expressive poses and mood effects."}
            </p>
            <div
              className="character-gallery"
              role="group"
              aria-label="Choose a companion"
            >
              {(Object.keys(characters) as CharacterId[])
                .filter((id) =>
                  format === "2.5D" ? id === "mochi" : id !== "mochi",
                )
                .map((id) => (
                  <button
                    key={id}
                    type="button"
                    className="character-choice"
                    aria-pressed={
                      !p.activePackId &&
                      p.renderer === "2d" &&
                      p.character === id &&
                      p.illustrationDepth === (format === "2.5D")
                    }
                    onClick={() =>
                      updatePreferences({
                        character: id,
                        activePackId: "",
                        activePackName: "",
                        renderer: "2d",
                        illustrationDepth: format === "2.5D",
                      })
                    }
                  >
                    <SpriteCanvas
                      className="character-choice-art"
                      frame={spriteFrame(id, "idle", "stand", 0, 0)}
                    />
                    <strong>{characters[id].name}</strong>
                  </button>
                ))}
            </div>
          </>
        )}
      </div>
      <button className="character-guide-toggle" onClick={onOpenGuide}>
        Creating characters & voices - Open complete guide
      </button>
      <p className="hint">
        Luna has individual expression artwork and smooth transitions. The other
        illustrated characters have individual mood drawings and directional
        motion frames. Haru and imported VRM models use live expressions, lip
        sync and gaze. Walking and running move the desktop window.
      </p>
      <CharacterPackLibrary
        format={format === "3D" ? "3d" : format === "2.5D" ? "2.5d" : "2d"}
        onImported={(value) =>
          setFormat(value === "3d" ? "3D" : value === "2.5d" ? "2.5D" : "2D")
        }
      />
    </section>
  );
}
