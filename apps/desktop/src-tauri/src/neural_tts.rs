use base64::Engine;
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Write},
    path::PathBuf,
    process::{Child, ChildStdin, ChildStdout, Command, Stdio},
    sync::{Mutex, OnceLock},
};

struct NeuralWorker {
    child: Child,
    input: ChildStdin,
    output: BufReader<ChildStdout>,
}

static WORKER: Mutex<Option<NeuralWorker>> = Mutex::new(None);
static PYTHON_PATH: OnceLock<PathBuf> = OnceLock::new();

fn python_exe() -> &'static PathBuf {
    PYTHON_PATH.get_or_init(|| {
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
    })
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
        .filter(|c| (*c as u32) < 0x1F000 && !matches!(*c, '“' | '”'))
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
        let mut slot = WORKER.lock().map_err(|_| "Neural TTS worker busy")?;
        if slot
            .as_mut()
            .is_some_and(|w| w.child.try_wait().ok().flatten().is_some())
        {
            *slot = None;
        }
        if slot.is_none() {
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
                .arg(&helper_path)
                .arg("--daemon")
                .env("PYTHONUTF8", "1")
                .env("PYTHONIOENCODING", "utf-8")
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .map_err(|e| format!("Could not start neural TTS: {e}"))?;
            let input = child.stdin.take().ok_or("Neural TTS input unavailable")?;
            let output =
                BufReader::new(child.stdout.take().ok_or("Neural TTS output unavailable")?);
            *slot = Some(NeuralWorker {
                child,
                input,
                output,
            });
        }
        let worker = slot.as_mut().unwrap();
        let line_result = (|| -> Result<String, String> {
            writeln!(worker.input, "{req}").map_err(|e| e.to_string())?;
            worker.input.flush().map_err(|e| e.to_string())?;
            let mut line = String::new();
            worker
                .output
                .read_line(&mut line)
                .map_err(|e| e.to_string())?;
            if line.is_empty() {
                return Err("Neural TTS worker exited".into());
            }
            Ok(line)
        })();
        let line = match line_result {
            Ok(l) => l,
            Err(e) => {
                if let Some(mut dead) = slot.take() {
                    let _ = dead.child.kill();
                    let _ = dead.child.wait();
                }
                return Err(e);
            }
        };
        let body: Value = serde_json::from_str(&line)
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
