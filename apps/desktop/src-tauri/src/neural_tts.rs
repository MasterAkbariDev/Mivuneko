use base64::Engine;
use serde_json::{json, Value};
use std::{
    io::Write,
    path::PathBuf,
    process::{Command, Stdio},
};

fn python_exe() -> PathBuf {
    // Prefer system Python where edge-tts is lightweight and fast; fall back to `python`.
    for candidate in ["python", "python3", "py"] {
        let mut cmd = Command::new(candidate);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        if cmd
            .arg("--version")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .is_ok_and(|s| s.success())
        {
            return PathBuf::from(candidate);
        }
    }
    PathBuf::from("python")
}

#[tauri::command]
pub async fn neural_synthesize(
    window: tauri::Window,
    app: tauri::AppHandle,
    text: String,
    character: Option<String>,
    language: Option<String>,
    mood: Option<String>,
    engine: tauri::State<'_, std::sync::Mutex<desktop_core::companion_engine::CompanionEngine>>,
) -> Result<Vec<u8>, String> {
    if !["main", "pet"].contains(&window.label()) {
        return Err("Neural voice is restricted to companion windows".into());
    }
    let clean: String = text
        .chars()
        .filter(|c| !c.is_control() || *c == ' ' || *c == '\n')
        .filter(|c| (*c as u32) < 0x1F000)
        .collect::<String>()
        .trim()
        .to_owned();
    if clean.is_empty() || clean.chars().count() > 2000 {
        return Err("Invalid neural voice text".into());
    }
    let prosody = {
        let mut eng = engine.lock().map_err(|_| "Companion engine unavailable")?;
        let m = mood.as_deref().unwrap_or("idle");
        eng.observe_mood(m);
        eng.prosody_for(m)
    };
    let helper_path = super::local_runtime::helper(
        &app,
        "edge_tts_synth.py",
        include_str!("../../../../services/local-runtime/edge_tts_synth.py"),
    )?;
    let req = json!({
        "text": clean,
        "character": character.unwrap_or_else(|| "luna".into()),
        "language": language.unwrap_or_default(),
        "rate": prosody.rate,
        "pitch": prosody.pitch,
    });
    tauri::async_runtime::spawn_blocking(move || {
        let mut cmd = Command::new(python_exe());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        let mut child = cmd
            .arg("-X")
            .arg("utf8")
            .arg("-u")
            .arg(helper_path)
            .env("PYTHONUTF8", "1")
            .env("PYTHONIOENCODING", "utf-8")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("Could not start neural TTS: {e}"))?;
        child
            .stdin
            .take()
            .ok_or("Neural TTS input unavailable")?
            .write_all(req.to_string().as_bytes())
            .map_err(|e| e.to_string())?;
        let output = child
            .wait_with_output()
            .map_err(|e| format!("Neural TTS failed: {e}"))?;
        let body: Value = serde_json::from_slice(&output.stdout)
            .map_err(|_| "Neural TTS returned invalid output (ensure edge-tts is installed)")?;
        if body["ok"] != true {
            return Err(body["error"]
                .as_str()
                .unwrap_or("Neural TTS failed")
                .to_owned());
        }
        base64::engine::general_purpose::STANDARD
            .decode(
                body["result"]["audio"]
                    .as_str()
                    .ok_or("No audio returned")?,
            )
            .map_err(|_| "Invalid neural TTS audio".into())
    })
    .await
    .map_err(|_| "Neural TTS worker stopped")?
}
