//! Lightweight Rust companion life, mood, and organic expression decision engine.
//! Eliminates repetitive seat ping-ponging and stiff idle animations while deriving
//! prosody cues for TTS directly from the companion's continuous emotional state.

use serde::{Deserialize, Serialize};
use std::collections::VecDeque;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EmotionalState {
    /// -1.0 (sad/upset) .. +1.0 (warm/joyful)
    pub valence: f32,
    /// 0.0 (sleepy/calm) .. 1.0 (excited/alert)
    pub arousal: f32,
    /// 0.0 (bored/distracted) .. 1.0 (intrigued/attentive)
    pub curiosity: f32,
    /// 0.0 (tense/nervous) .. 1.0 (relaxed/at ease)
    pub comfort: f32,
    pub last_mood: String,
}

impl Default for EmotionalState {
    fn default() -> Self {
        Self {
            valence: 0.35,
            arousal: 0.35,
            curiosity: 0.45,
            comfort: 0.72,
            last_mood: "idle".into(),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceProsody {
    pub rate: String,
    pub pitch: String,
    pub style: String,
    pub speed_factor: f32,
    pub gain_factor: f32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MicroGesture {
    pub duration: f32,
    pub intensity: f32,
    pub breathing: f32,
    pub sway: f32,
    pub gaze: String,
    pub bones: serde_json::Value,
    pub face: serde_json::Value,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionDecision {
    pub action: String,
    pub body: String,
    pub destination: Option<String>,
    pub expression: Option<String>,
    pub gesture: Option<MicroGesture>,
    pub next_after_ms: u64,
    pub emotion: EmotionalState,
    pub voice_prosody: VoiceProsody,
}

pub struct CompanionEngine {
    emotion: EmotionalState,
    recent_actions: VecDeque<String>,
    last_destination: String,
    ticks_since_seat: u32,
    rng_state: u64,
}

impl Default for CompanionEngine {
    fn default() -> Self {
        Self {
            emotion: EmotionalState::default(),
            recent_actions: VecDeque::with_capacity(8),
            last_destination: String::new(),
            ticks_since_seat: 2,
            rng_state: 0x9e37_79b9_7f4a_7c15,
        }
    }
}

impl CompanionEngine {
    fn next_rand(&mut self) -> f32 {
        // Fast deterministic-safe xorshift64* (re-seeded with entropy on demand)
        let mut x = self.rng_state;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.rng_state = x;
        ((x.wrapping_mul(0x2545_f491_4f6c_dd1d) >> 40) as f32) / ((1u64 << 24) as f32)
    }

    pub fn reseed(&mut self, seed: u64) {
        if seed != 0 {
            self.rng_state ^= seed.wrapping_mul(0x517c_c1b7_2722_0a95);
        }
    }

    pub fn observe_mood(&mut self, mood: &str) {
        let key = mood.trim().to_lowercase();
        let (tv, ta, tc, tf) = match key.as_str() {
            "happy" => (0.8, 0.58, 0.55, 0.85),
            "celebrating" | "excited" => (0.95, 0.9, 0.65, 0.82),
            "love" => (0.95, 0.45, 0.5, 0.96),
            "sad" | "crying" => (-0.75, 0.28, 0.25, 0.35),
            "angry" => (-0.65, 0.82, 0.3, 0.22),
            "nervous" | "concerned" => (-0.35, 0.66, 0.48, 0.3),
            "shy" | "embarrassed" => (0.35, 0.56, 0.42, 0.52),
            "curious" | "thinking" | "confused" => (0.2, 0.48, 0.92, 0.65),
            "bored" => (-0.15, 0.14, 0.18, 0.6),
            "relieved" => (0.55, 0.24, 0.3, 0.92),
            "sleeping" => (0.15, 0.05, 0.05, 0.95),
            "proud" | "determined" => (0.7, 0.68, 0.52, 0.8),
            "wink" | "joking" | "teasing" => (0.75, 0.62, 0.72, 0.84),
            "surprised" => (0.25, 0.88, 0.95, 0.45),
            _ => (0.3, 0.32, 0.4, 0.74),
        };
        let blend = 0.55;
        self.emotion.valence += (tv - self.emotion.valence) * blend;
        self.emotion.arousal += (ta - self.emotion.arousal) * blend;
        self.emotion.curiosity += (tc - self.emotion.curiosity) * blend;
        self.emotion.comfort += (tf - self.emotion.comfort) * blend;
        self.emotion.last_mood = key;
    }

    pub fn prosody_for(&self, mood: &str) -> VoiceProsody {
        let mut temp = Self {
            emotion: self.emotion.clone(),
            recent_actions: VecDeque::new(),
            last_destination: String::new(),
            ticks_since_seat: 0,
            rng_state: 1,
        };
        temp.observe_mood(mood);
        let e = &temp.emotion;
        let rate_pct = ((e.arousal - 0.38) * 28.0 + e.valence * 4.0).round() as i32;
        let rate_pct = rate_pct.clamp(-18, 22);
        let pitch_hz = (e.valence * 14.0 + (e.arousal - 0.4) * 16.0).round() as i32;
        let pitch_hz = pitch_hz.clamp(-20, 28);
        let style = match mood.trim().to_lowercase().as_str() {
            "happy" | "wink" | "joking" | "teasing" => "cheerful",
            "celebrating" | "excited" => "excited",
            "love" => "affectionate",
            "sad" | "crying" => "sad",
            "angry" => "angry",
            "concerned" | "relieved" => "empathetic",
            "shy" | "embarrassed" => "embarrassed",
            "sleeping" => "gentle",
            "curious" | "thinking" => "chat",
            "determined" | "proud" => "hopeful",
            _ => "friendly",
        };
        VoiceProsody {
            rate: format!("{rate_pct:+}%"),
            pitch: format!("{pitch_hz:+}Hz"),
            style: style.to_owned(),
            speed_factor: (1.0 + (rate_pct as f32) / 100.0).clamp(0.82, 1.24),
            gain_factor: (0.94 + e.arousal * 0.14).clamp(0.85, 1.12),
        }
    }

    pub fn decide(&mut self, current_mood: &str, seed_hint: u64) -> CompanionDecision {
        self.reseed(seed_hint);
        self.observe_mood(current_mood);
        // Gentle drift back toward calm cozy baseline between interactions.
        self.emotion.arousal *= 0.94;
        self.emotion.curiosity = (self.emotion.curiosity * 0.96).max(0.2);

        let r = self.next_rand();
        let candidates: Vec<(&str, f32)> = vec![
            ("look_around", 2.6 + self.emotion.curiosity * 2.0),
            ("gentle_stretch", 1.8 + self.emotion.comfort * 1.4),
            ("shift_weight", 2.4),
            ("curious_tilt", 2.0 + self.emotion.curiosity * 1.5),
            ("wander", 1.9 + self.emotion.arousal * 1.8),
            ("soft_sigh", 1.4 + (1.0 - self.emotion.arousal) * 1.2),
            (
                "rest_seat",
                if self.ticks_since_seat < 3 {
                    0.0
                } else {
                    1.1 + self.emotion.comfort * 0.8
                },
            ),
        ];
        // Penalize recently performed behaviors so nothing loops robotically.
        let weighted: Vec<(&str, f32)> = candidates
            .into_iter()
            .map(|(name, base)| {
                let repeats = self
                    .recent_actions
                    .iter()
                    .filter(|a| a.as_str() == name)
                    .count();
                let w = if repeats > 0 {
                    base / (1.0 + repeats as f32 * 2.2)
                } else {
                    base
                };
                (name, w)
            })
            .collect();
        let total: f32 = weighted.iter().map(|(_, w)| *w).sum();
        let mut pick = r * total.max(0.01);
        let mut chosen = "look_around";
        for (name, w) in weighted {
            if pick <= w && w > 0.0 {
                chosen = name;
                break;
            }
            pick -= w;
        }
        self.recent_actions.push_back(chosen.to_owned());
        if self.recent_actions.len() > 5 {
            self.recent_actions.pop_front();
        }
        if chosen == "rest_seat" {
            self.ticks_since_seat = 0;
        } else {
            self.ticks_since_seat = self.ticks_since_seat.saturating_add(1);
        }

        let roam_spots = [
            "left",
            "right",
            "top-left",
            "top-right",
            "center",
            "elsewhere",
        ];
        let mut dest = None;
        let mut body = "idle".to_owned();
        let mut gesture = None;
        let mut expression = None;
        let next_after_ms = match chosen {
            "wander" => {
                let idx = (self.next_rand() * roam_spots.len() as f32) as usize % roam_spots.len();
                let mut target = roam_spots[idx];
                if target == self.last_destination {
                    target = roam_spots[(idx + 1) % roam_spots.len()];
                }
                self.last_destination = target.to_owned();
                body = "walk".into();
                dest = Some(target.to_owned());
                11_000 + (self.next_rand() * 9_000.0) as u64
            }
            "rest_seat" => {
                body = "sit".into();
                dest = Some("seat".into());
                self.last_destination = "seat".into();
                expression = Some("relieved".into());
                36_000 + (self.next_rand() * 24_000.0) as u64
            }
            "gentle_stretch" => {
                gesture = Some(MicroGesture {
                    duration: 3.8,
                    intensity: 0.72,
                    breathing: 0.8,
                    sway: 0.024,
                    gaze: "up".into(),
                    bones: serde_json::json!({
                        "chest": [-0.08, 0.0, 0.0],
                        "head": [-0.14, 0.06, 0.08],
                        "leftUpperArm": [-0.35, -0.2, -0.45],
                        "rightUpperArm": [-0.35, 0.2, 0.45],
                        "leftLowerArm": [0.0, -0.65, 0.25],
                        "rightLowerArm": [0.0, 0.65, -0.25]
                    }),
                    face: serde_json::json!({"relaxed": 0.65, "blinkLeft": 0.55, "blinkRight": 0.55}),
                });
                9_000 + (self.next_rand() * 8_000.0) as u64
            }
            "curious_tilt" => {
                let side = if self.next_rand() > 0.5 { 1.0 } else { -1.0 };
                gesture = Some(MicroGesture {
                    duration: 4.2,
                    intensity: 0.7,
                    breathing: 1.05,
                    sway: 0.02,
                    gaze: if side > 0.0 { "right" } else { "left" }.into(),
                    bones: serde_json::json!({
                        "head": [0.06, side * 0.16, side * 0.18],
                        "neck": [0.03, side * 0.06, side * 0.06],
                        "chest": [0.02, side * 0.05, 0.0]
                    }),
                    face: serde_json::json!({"surprised": 0.16, "happy": 0.24, "relaxed": 0.25}),
                });
                8_500 + (self.next_rand() * 8_500.0) as u64
            }
            "soft_sigh" => {
                gesture = Some(MicroGesture {
                    duration: 3.4,
                    intensity: 0.6,
                    breathing: 0.7,
                    sway: 0.018,
                    gaze: "down".into(),
                    bones: serde_json::json!({
                        "chest": [0.07, 0.0, 0.0],
                        "head": [0.14, -0.05, 0.05],
                        "leftShoulder": [0.0, 0.0, 0.06],
                        "rightShoulder": [0.0, 0.0, -0.06]
                    }),
                    face: serde_json::json!({"relaxed": 0.55, "blinkLeft": 0.35, "blinkRight": 0.35}),
                });
                10_000 + (self.next_rand() * 9_000.0) as u64
            }
            "shift_weight" => {
                let side = if self.next_rand() > 0.5 { 1.0 } else { -1.0 };
                gesture = Some(MicroGesture {
                    duration: 4.5,
                    intensity: 0.55,
                    breathing: 0.95,
                    sway: 0.022,
                    gaze: "camera".into(),
                    bones: serde_json::json!({
                        "hips": [0.0, side * 0.05, side * 0.04],
                        "spine": [0.0, -side * 0.03, -side * 0.03],
                        "head": [-0.02, side * 0.08, -side * 0.06],
                        "rightLowerArm": [0.0, 0.45, -0.14],
                        "leftLowerArm": [0.0, -0.35, 0.1]
                    }),
                    face: serde_json::json!({"happy": 0.18, "relaxed": 0.35}),
                });
                7_500 + (self.next_rand() * 7_500.0) as u64
            }
            _ => {
                let yaw = (self.next_rand() - 0.5) * 0.45;
                let pitch = (self.next_rand() - 0.5) * 0.18;
                gesture = Some(MicroGesture {
                    duration: 3.6,
                    intensity: 0.65,
                    breathing: 1.0,
                    sway: 0.016,
                    gaze: if yaw > 0.08 {
                        "right"
                    } else if yaw < -0.08 {
                        "left"
                    } else {
                        "camera"
                    }
                    .into(),
                    bones: serde_json::json!({
                        "head": [pitch, yaw, yaw * 0.25],
                        "neck": [pitch * 0.35, yaw * 0.35, 0.0]
                    }),
                    face: serde_json::json!({"relaxed": 0.22}),
                });
                7_000 + (self.next_rand() * 7_000.0) as u64
            }
        };

        let voice_prosody = self.prosody_for(current_mood);
        CompanionDecision {
            action: chosen.to_owned(),
            body,
            destination: dest,
            expression,
            gesture,
            next_after_ms,
            emotion: self.emotion.clone(),
            voice_prosody,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn engine_never_repeats_seat_immediately_and_computes_emotional_prosody() {
        let mut eng = CompanionEngine::default();
        let mut seat_count = 0;
        let mut last_was_seat = false;
        for i in 1..=25u64 {
            let d = eng.decide("idle", i * 977);
            if d.action == "rest_seat" {
                assert!(!last_was_seat, "must not ping-pong right back to seat");
                seat_count += 1;
                last_was_seat = true;
            } else {
                last_was_seat = false;
            }
            assert!(d.next_after_ms >= 7_000);
        }
        assert!(seat_count < 8, "should vary behaviors organically");
        let happy = eng.prosody_for("excited");
        let sad = eng.prosody_for("sad");
        assert!(happy.speed_factor > sad.speed_factor);
        assert_eq!(happy.style, "excited");
        assert_eq!(sad.style, "sad");
    }
}
