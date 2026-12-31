use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager};
static BUSY: Mutex<()> = Mutex::new(());
static CANCEL: AtomicBool = AtomicBool::new(false);
const REVISION: &str = "5359861c739e955e79d9a303bcbc70fb988958b1";
const TINYASR_REVISION: &str = "0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239";
const TINYASR_VAD_HASH: &str = "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13";
const TINYASR_LID_HASH: &str = "40237963d6012b31ac8a62a3efe887f0a1a1a07ed6dd99bf0b3e48b739029876";
const TINYASR_PAR_HASH: &str = "cc84c450dd4e4fd84932e09f1e4154cced22ce2026a2e949d26ceeca072a4d50";
// (pack id, gzip SHA-256, needs tinylid for multi-language detection)
const TINYASR_PACKS: &[(&str, &str, bool)] = &[
    (
        "en-fa",
        "026ec5da9f9eede7619f2c18e1fe2766a389dd6368f998572d2edc7cb9e36411",
        true,
    ),
    (
        "en-es-it-pt",
        "7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20",
        true,
    ),
    (
        "en-ru-uk",
        "5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53",
        true,
    ),
    (
        "fr-de",
        "bad824503ae2250abab9004e36e863746e540209e01200a2294314e185a6b226",
        true,
    ),
    (
        "ar",
        "ab77dcb6a17fd2b4b0d0ecf1534f6b1147ab28dbabcd6e5a4c4340bdd5eeb4e3",
        false,
    ),
    (
        "tr-az",
        "8c24de3262e4615cb0734a32be7ebf9e48eaddf60d9a9bfd4f95d16bb0691a78",
        true,
    ),
    (
        "hi-mr-ur",
        "e3e961db0dfb0fc7508b70015280a1e7aae97d5a458840ca08b7d475e59a94ed",
        true,
    ),
    (
        "ja",
        "a45ae9ceefd835f445129186d305162ee40a2c7603b2c8bd762e4a51cbb303d7",
        false,
    ),
    (
        "ko",
        "90628502ceb88b0d06f7d47a0d01f2a2c5be7ff5df940050c8a58837396a24f0",
        false,
    ),
    (
        "zh",
        "533cd1ccf30fc6f4e0308dfa81f80f0323bacc51a927c1850a24e7a8e176bb59",
        false,
    ),
];
fn check() -> Result<(), String> {
    if CANCEL.load(Ordering::Relaxed) {
        Err("Download cancelled. Your previous setup is unchanged.".into())
    } else {
        Ok(())
    }
}
fn progress(app: &tauri::AppHandle, engine: &str, stage: &str, received: u64, total: u64) {
    let _ = app.emit_to(
        "main",
        "voice-install-progress",
        serde_json::json!({"engine":engine,"stage":stage,"received":received,"total":total}),
    );
}
fn download(
    client: &reqwest::blocking::Client,
    url: &str,
    target: &Path,
    hash: Option<&str>,
    limit: u64,
    update: impl Fn(u64, u64),
) -> Result<(), String> {
    if let (Some(expected), Ok(mut existing)) = (hash, fs::File::open(target)) {
        let size = existing.metadata().map(|m| m.len()).unwrap_or(0);
        if size > 0 && size <= limit {
            let mut digest = Sha256::new();
            let mut block = [0u8; 65536];
            loop {
                check()?;
                let n = existing
                    .read(&mut block)
                    .map_err(|_| "Cannot verify cached download")?;
                if n == 0 {
                    break;
                }
                digest.update(&block[..n]);
            }
            if format!("{:x}", digest.finalize()) == expected {
                update(size, size);
                return Ok(());
            }
        }
    }
    let temp = target.with_extension("part");
    let started = Instant::now();
    let mut failures = 0;
    loop {
        check()?;
        if started.elapsed() > Duration::from_secs(1800) {
            return Err("Download paused. Retry to continue from the saved progress.".into());
        }
        let mut offset = fs::metadata(&temp).map(|m| m.len()).unwrap_or(0);
        if offset > limit {
            let _ = fs::remove_file(&temp);
            return Err("Download exceeds its size limit".into());
        }
        let mut request = client.get(url).timeout(Duration::from_secs(600));
        if offset > 0 {
            request = request.header(reqwest::header::RANGE, format!("bytes={offset}-"));
        }
        let mut response = match request.send() {
            Ok(r) => r,
            Err(_) => {
                failures += 1;
                if failures >= 3 {
                    return Err("Connection interrupted. Retry to resume your download.".into());
                }
                continue;
            }
        };
        if response.status().as_u16() == 416 {
            let _ = fs::remove_file(&temp);
            continue;
        }
        if !response.status().is_success() {
            return Err("Download server is unavailable. Retry to continue setup.".into());
        }
        if offset > 0 && response.status().as_u16() != 206 {
            offset = 0;
        }
        if offset > 0
            && !response
                .headers()
                .get(reqwest::header::CONTENT_RANGE)
                .and_then(|h| h.to_str().ok())
                .is_some_and(|h| h.starts_with(&format!("bytes {offset}-")))
        {
            return Err("Server could not resume this download safely.".into());
        }
        let total = response.content_length().map(|n| n + offset).unwrap_or(0);
        if total > limit {
            return Err("Download exceeds its size limit".into());
        }
        let mut output = fs::OpenOptions::new()
            .write(true)
            .create(true)
            .append(offset > 0)
            .truncate(offset == 0)
            .open(&temp)
            .map_err(|_| "Cannot save download")?;
        let mut count = offset;
        let mut buffer = [0u8; 65536];
        let mut shown = Instant::now();
        let mut interrupted = false;
        update(count, total);
        loop {
            check()?;
            let n = match response.read(&mut buffer) {
                Ok(n) => n,
                Err(_) => {
                    interrupted = true;
                    break;
                }
            };
            if n == 0 {
                break;
            }
            count += n as u64;
            if count > limit {
                drop(output);
                let _ = fs::remove_file(&temp);
                return Err("Download exceeds its size limit".into());
            }
            output
                .write_all(&buffer[..n])
                .map_err(|_| "Cannot save download")?;
            if shown.elapsed() > Duration::from_millis(150) {
                update(count, total);
                shown = Instant::now();
            }
        }
        output.sync_all().map_err(|_| "Cannot save download")?;
        drop(output);
        if interrupted || (total > 0 && count != total) {
            failures = if count > offset { 0 } else { failures + 1 };
            if failures >= 3 {
                return Err("Download paused. Retry to resume from the saved progress.".into());
            }
            continue;
        }
        if count == 0 {
            return Err("Download returned no data".into());
        }
        if let Some(expected) = hash {
            let mut file = fs::File::open(&temp).map_err(|_| "Cannot verify download")?;
            let mut digest = Sha256::new();
            loop {
                check()?;
                let n = file
                    .read(&mut buffer)
                    .map_err(|_| "Cannot verify download")?;
                if n == 0 {
                    break;
                }
                digest.update(&buffer[..n]);
            }
            if format!("{:x}", digest.finalize()) != expected {
                let _ = fs::remove_file(&temp);
                return Err("Download checksum did not match. No files were installed.".into());
            }
        }
        check()?;
        fs::rename(&temp, target).map_err(|_| "Cannot finalize download")?;
        update(count, count);
        return Ok(());
    }
}
fn extract(archive: &Path, folder: &Path) -> Result<(), String> {
    let mut zip =
        zip::ZipArchive::new(fs::File::open(archive).map_err(|_| "Cannot open runtime archive")?)
            .map_err(|_| "Invalid runtime archive")?;
    let mut total = 0u64;
    for i in 0..zip.len() {
        check()?;
        let mut entry = zip.by_index(i).map_err(|_| "Cannot read runtime archive")?;
        let relative = entry.enclosed_name().ok_or("Invalid archive path")?;
        let target = folder.join(relative);
        total = total.saturating_add(entry.size());
        if total > 600 * 1024 * 1024 {
            return Err("Runtime archive exceeds size limit".into());
        }
        if entry.is_dir() {
            fs::create_dir_all(&target).map_err(|_| "Cannot create runtime directory")?;
        } else {
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent).map_err(|_| "Cannot create runtime directory")?;
            }
            let mut out = fs::File::create(target).map_err(|_| "Cannot install runtime")?;
            std::io::copy(&mut entry, &mut out).map_err(|_| "Cannot extract runtime")?;
        }
    }
    Ok(())
}
fn find(folder: &Path, name: &str, depth: u8) -> Option<PathBuf> {
    if depth == 0 {
        return None;
    }
    for entry in fs::read_dir(folder).ok()?.flatten() {
        let p = entry.path();
        if p.is_file() && p.file_name()?.to_str()? == name {
            return Some(p);
        }
        if p.is_dir() {
            if let Some(found) = find(&p, name, depth - 1) {
                return Some(found);
            }
        }
    }
    None
}
fn extract_bz2(path: &Path, folder: &Path) -> Result<(), String> {
    fs::create_dir_all(folder).map_err(|_| "Cannot prepare engine storage")?;
    let input = bzip2::read::BzDecoder::new(
        fs::File::open(path).map_err(|_| "Cannot read downloaded package")?,
    );
    let mut archive = tar::Archive::new(input);
    let mut total = 0u64;
    for entry in archive.entries().map_err(|_| "Cannot read package")? {
        check()?;
        let mut entry = entry.map_err(|_| "Package is incomplete")?;
        total = total.saturating_add(entry.size());
        if total > 2_000_000_000 {
            return Err("Package exceeds its size limit".into());
        }
        entry
            .unpack_in(folder)
            .map_err(|_| "Cannot safely unpack engine package")?;
    }
    Ok(())
}
fn extract_gz(source: &Path, target: &Path, limit: u64) -> Result<(), String> {
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|_| "Cannot prepare model storage")?;
    }
    let input = fs::File::open(source).map_err(|_| "Cannot read downloaded model")?;
    let mut decoder = flate2::read::GzDecoder::new(input);
    let temp = target.with_extension("part");
    let mut output = fs::File::create(&temp).map_err(|_| "Cannot unpack model")?;
    let mut total = 0u64;
    let mut buffer = [0u8; 65536];
    loop {
        check()?;
        let n = decoder
            .read(&mut buffer)
            .map_err(|_| "Model archive is incomplete or corrupt")?;
        if n == 0 {
            break;
        }
        total = total.saturating_add(n as u64);
        if total > limit {
            drop(output);
            let _ = fs::remove_file(&temp);
            return Err("Unpacked model exceeds its size limit".into());
        }
        output
            .write_all(&buffer[..n])
            .map_err(|_| "Cannot save unpacked model")?;
    }
    if total == 0 {
        drop(output);
        let _ = fs::remove_file(&temp);
        return Err("Unpacked model is empty".into());
    }
    output
        .sync_all()
        .map_err(|_| "Cannot save unpacked model")?;
    drop(output);
    fs::rename(&temp, target).map_err(|_| "Cannot finalize unpacked model")?;
    Ok(())
}
fn install_tinyasr(
    root: &Path,
    pack: &str,
    client: &reqwest::blocking::Client,
    report: impl Fn(&str, u64, u64),
) -> Result<(), String> {
    let (_, model_hash, multilingual) = TINYASR_PACKS
        .iter()
        .copied()
        .find(|(id, _, _)| *id == pack)
        .ok_or("Choose a supported TinyASR language pack")?;
    let folder = root.join("speech/tinyasr");
    fs::create_dir_all(&folder).map_err(|_| "Cannot prepare TinyASR storage")?;
    let base = format!(
        "https://huggingface.co/TelegramMessenger/TinyASR/resolve/{TINYASR_REVISION}/models"
    );
    let fetch_gz = |remote: &str,
                    out_name: &str,
                    hash: &str,
                    max_gz: u64,
                    max_raw: u64,
                    label: &str|
     -> Result<PathBuf, String> {
        let target = folder.join(out_name);
        if target.is_file() && fs::metadata(&target).map(|m| m.len()).unwrap_or(0) > 0 {
            return Ok(target);
        }
        let archive = folder.join(format!("{out_name}.gz"));
        download(
            client,
            &format!("{base}/{remote}"),
            &archive,
            Some(hash),
            max_gz,
            |n, t| {
                report(label, n, t);
            },
        )?;
        report("Unpacking TinyASR model", 0, 0);
        extract_gz(&archive, &target, max_raw)?;
        Ok(target)
    };
    let vad = fetch_gz(
        "silero_vad.onnx.gz",
        "silero_vad.onnx",
        TINYASR_VAD_HASH,
        10 * 1024 * 1024,
        32 * 1024 * 1024,
        "Downloading TinyASR voice detector",
    )?;
    let para = fetch_gz(
        "tinypar.tpar.gz",
        "tinypar.tpar",
        TINYASR_PAR_HASH,
        5 * 1024 * 1024,
        16 * 1024 * 1024,
        "Downloading TinyASR formatter",
    )?;
    let lid = if multilingual {
        Some(fetch_gz(
            "tinylid.bin.gz",
            "tinylid.bin",
            TINYASR_LID_HASH,
            16 * 1024 * 1024,
            32 * 1024 * 1024,
            "Downloading TinyASR language detector",
        )?)
    } else {
        None
    };
    let model = fetch_gz(
        &format!("{pack}.tzf.gz"),
        &format!("{pack}.tzf"),
        model_hash,
        80 * 1024 * 1024,
        256 * 1024 * 1024,
        &format!("Downloading TinyASR {pack}"),
    )?;
    check()?;
    let path = root.join("voice.json");
    let mut config: serde_json::Value = fs::read(&path)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .filter(|v: &serde_json::Value| v.is_object())
        .unwrap_or_else(|| serde_json::json!({}));
    let entry = serde_json::json!({
        "pack": pack,
        "model": model,
        "vad": vad,
        "para": para,
        "lid": lid,
    });
    config["tinyasr"] = entry.clone();
    if !config["tinyasrModels"].is_object() {
        config["tinyasrModels"] = serde_json::json!({});
    }
    config["tinyasrModels"][pack] = entry;
    let temp = root.join("voice.json.part");
    fs::write(
        &temp,
        serde_json::to_vec_pretty(&config).map_err(|_| "Cannot prepare speech settings")?,
    )
    .map_err(|_| "Cannot save speech settings")?;
    fs::rename(temp, path).map_err(|_| "Cannot activate TinyASR")?;
    report("Ready to use", 1, 1);
    Ok(())
}
fn install_parakeet(
    root: &Path,
    client: &reqwest::blocking::Client,
    report: impl Fn(&str, u64, u64),
) -> Result<(), String> {
    let platform = if cfg!(all(windows, target_arch = "x86_64")) {
        (
            "win-x64-shared-MT-Release",
            "a644dfe2f7944afec9a356d2557c0452380f20ffcf2f8c704653cfce37558596",
        )
    } else if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        (
            "osx-arm64-shared",
            "4fcc6c77c8d8d2e2f04cfdc17c6fd224c01469b78529370eb9d8e0e5ec97ac79",
        )
    } else if cfg!(all(target_os = "macos", target_arch = "x86_64")) {
        (
            "osx-x64-shared",
            "029b5ea0a4bd2f0c034a337c0043019323fd06491728d7fc712592e3b558be52",
        )
    } else {
        return Err("Automatic Parakeet setup is not available for this device yet.".into());
    };
    let folder = root.join("speech/parakeet");
    fs::create_dir_all(&folder).map_err(|_| "Cannot prepare speech storage")?;
    let server_name = if cfg!(windows) {
        "sherpa-onnx-offline-websocket-server.exe"
    } else {
        "sherpa-onnx-offline-websocket-server"
    };
    let runtime = folder.join("runtime/x");
    let models = folder.join("models/x");
    if !runtime.join(".ready").is_file() || find(&runtime, server_name, 6).is_none() {
        let archive = folder.join("runtime.tar.bz2");
        let name = format!("sherpa-onnx-v2.0.1-{}-no-tts.tar.bz2", platform.0);
        download(
            client,
            &format!("https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.1/{name}"),
            &archive,
            Some(platform.1),
            100 * 1024 * 1024,
            |n, t| report("Downloading Parakeet engine", n, t),
        )?;
        report("Installing Parakeet engine", 0, 0);
        extract_bz2(&archive, &runtime)?;
        check()?;
        fs::write(runtime.join(".ready"), platform.0).map_err(|_| "Cannot finish engine setup")?;
    }
    let archive = folder.join("model.tar.bz2");
    let model_complete = find(&models, "encoder.int8.onnx", 6).is_some_and(|encoder| {
        ["decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt"]
            .iter()
            .all(|file| encoder.parent().unwrap().join(file).is_file())
    });
    if !models.join(".ready").is_file() || !model_complete {
        download(client,"https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8.tar.bz2",&archive,Some("157c157bc51155e03e37d2466522a3a737dd9c72bb25f36eb18912964161e1ad"),550*1024*1024,|n,t|report("Downloading Parakeet speech model",n,t))?;
        report("Installing Parakeet speech model", 0, 0);
        extract_bz2(&archive, &models)?;
        check()?;
        fs::write(models.join(".ready"), "parakeet-tdt-0.6b-v2-int8")
            .map_err(|_| "Cannot finish model setup")?;
    }
    let encoder =
        find(&models, "encoder.int8.onnx", 6).ok_or("Parakeet model installation is incomplete")?;
    for file in ["decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt"] {
        if !encoder.parent().unwrap().join(file).is_file() {
            return Err("Parakeet package is incomplete. Please retry installation.".into());
        }
    }
    check()?;
    let path = root.join("voice.json");
    let mut config: serde_json::Value = fs::read(&path)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .filter(|v: &serde_json::Value| v.is_object())
        .unwrap_or_else(|| serde_json::json!({}));
    config["sherpa"] = serde_json::json!(folder);
    let temp = root.join("voice.json.part");
    fs::write(
        &temp,
        serde_json::to_vec_pretty(&config).map_err(|_| "Cannot prepare speech settings")?,
    )
    .map_err(|_| "Cannot save speech settings")?;
    fs::rename(temp, path).map_err(|_| "Cannot activate Parakeet")?;
    report("Ready to use", 1, 1);
    Ok(())
}
fn install_kokoro(
    root: &Path,
    client: &reqwest::blocking::Client,
    report: impl Fn(&str, u64, u64),
) -> Result<(), String> {
    let (platform, hash) = if cfg!(all(windows, target_arch = "x86_64")) {
        (
            "win-x64-shared-MT-Release",
            "dc703575a68594435f53dec93df775ff4913af851a196c0537163f21d8d2364e",
        )
    } else if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        (
            "osx-arm64-shared",
            "5e874d3c9b3d6b8c71f7c09e3a9fb9ae846c3009129d302b398d1f7aedb69f84",
        )
    } else if cfg!(all(target_os = "macos", target_arch = "x86_64")) {
        (
            "osx-x64-shared",
            "100315fbb174de2d7fec92b67d28c4128499daf3a6f47b4da6350252680d178f",
        )
    } else {
        return Err("Automatic character voice setup is unavailable on this device".into());
    };
    let folder = root.join("speech/kokoro");
    fs::create_dir_all(&folder).map_err(|_| "Cannot prepare voice storage")?;
    let runtime = folder.join("runtime");
    let models = folder.join("x-kokoro-multi-lang-v1_0");
    let server = if cfg!(windows) {
        "sherpa-onnx-offline-tts.exe"
    } else {
        "sherpa-onnx-offline-tts"
    };
    if !runtime.join(".ready").is_file() || find(&runtime, server, 6).is_none() {
        let archive = folder.join("runtime.tar.bz2");
        download(client,&format!("https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.1/sherpa-onnx-v2.0.1-{platform}.tar.bz2"),&archive,Some(hash),100*1024*1024,|n,t|report("Downloading character voice engine",n,t))?;
        report("Installing character voice engine", 0, 0);
        extract_bz2(&archive, &runtime)?;
        check()?;
        fs::write(runtime.join(".ready"), platform)
            .map_err(|_| "Cannot finish voice installation")?;
    }
    if !models.join(".ready").is_file() {
        let archive = folder.join("model.tar.bz2");
        download(client,"https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-multi-lang-v1_0.tar.bz2",&archive,Some("60703707bc05ccd48d60e1eb723f38b07d6e474795a0b6a588d7220400e0f7a4"),500*1024*1024,|n,t|report("Downloading Kokoro voice model",n,t))?;
        report("Installing Kokoro voice model", 0, 0);
        extract_bz2(&archive, &models)?;
        check()?;
        for name in ["model.onnx", "voices.bin", "tokens.txt"] {
            find(&models, name, 6).ok_or("Voice model package is incomplete")?;
        }
        fs::write(models.join(".ready"), "kokoro-v1")
            .map_err(|_| "Cannot finish voice installation")?;
    }
    check()?;
    let path = root.join("voice.json");
    let mut config: serde_json::Value = fs::read(&path)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .filter(|v: &serde_json::Value| v.is_object())
        .unwrap_or_else(|| serde_json::json!({}));
    config["tts"] = serde_json::json!(folder);
    let temp = root.join("voice.json.part");
    fs::write(
        &temp,
        serde_json::to_vec_pretty(&config).map_err(|_| "Cannot prepare voice settings")?,
    )
    .map_err(|_| "Cannot save voice settings")?;
    fs::rename(temp, path).map_err(|_| "Cannot activate character voice")?;
    report("Ready to use", 1, 1);
    Ok(())
}
fn build(command: &mut std::process::Command) -> Result<(), String> {
    use std::process::Stdio;
    for key in [
        "GROQ_API_KEY",
        "GEMINI_API_KEY",
        "GEMINI_API_KEYS",
        "GEMINI_KEYS",
        "MIVUNEKO_GEMINI_KEYS",
        "MIVUNEKO_HERMES_KEY",
    ] {
        command.env_remove(key);
    }
    let mut child=command.stdout(Stdio::null()).stderr(Stdio::null()).spawn().map_err(|_| "Install CMake and Xcode Command Line Tools, then retry. You can also use an existing whisper-cli in Advanced setup.")?;
    let start = Instant::now();
    loop {
        if check().is_err() || start.elapsed() > Duration::from_secs(900) {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Runtime build cancelled or timed out".into());
        }
        if let Some(status) = child.try_wait().map_err(|_| "Cannot check runtime build")? {
            return if status.success() {
                Ok(())
            } else {
                Err(
                    "Runtime build failed. Install CMake and Xcode Command Line Tools, then retry."
                        .into(),
                )
            };
        }
        std::thread::sleep(Duration::from_millis(200));
    }
}
pub fn install(app: &tauri::AppHandle, engine: &str) -> Result<(), String> {
    let root = app
        .path()
        .app_data_dir()
        .map_err(|_| "App storage unavailable")?;
    install_into(root, engine, |stage, n, t| {
        progress(app, engine, stage, n, t)
    })?;
    progress(app, engine, "Cleaning verified old voice components", 0, 0);
    if let Err(error) = crate::local_runtime::cleanup_after_speech_install(app) {
        progress(
            app,
            engine,
            &format!("Ready · cleanup deferred: {error}"),
            1,
            1,
        );
    } else {
        progress(app, engine, "Ready to use", 1, 1);
    }
    Ok(())
}
pub fn install_into(
    root: PathBuf,
    engine: &str,
    report: impl Fn(&str, u64, u64),
) -> Result<(), String> {
    let _guard = BUSY
        .try_lock()
        .map_err(|_| "Another model is already being installed")?;
    CANCEL.store(false, Ordering::Relaxed);
    let name = if engine == "kokoro:v1" {
        "kokoro"
    } else if engine == "parakeet:tdt-0.6b-v2" {
        "parakeet"
    } else if let Some(pack) = engine.strip_prefix("tinyasr:") {
        TINYASR_PACKS
            .iter()
            .find(|(id, _, _)| *id == pack)
            .ok_or("Choose a supported TinyASR language pack")?;
        engine
    } else {
        engine
            .strip_prefix("whisper:")
            .filter(|name| {
                [
                    "tiny",
                    "base",
                    "base.en",
                    "small.en-q5_1",
                    "large-v3-turbo-q5_0",
                ]
                .contains(name)
            })
            .ok_or("Choose a supported speech model")?
    };
    // An installation is immutable after activation. Downloads and extraction must
    // never overwrite a model which a running companion is currently using.
    let active: serde_json::Value = fs::read(root.join("voice.json"))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default();
    let versions = root.join("speech/versions");
    let pending = fs::read_dir(&versions)
        .ok()
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.path())
        .find(|path| {
            let marker: serde_json::Value = fs::read(path.join(".mivuneko-component.json"))
                .ok()
                .and_then(|b| serde_json::from_slice(&b).ok())
                .unwrap_or_default();
            marker["owner"] == "mivuneko-speech-v1"
                && marker["engine"] == engine
                && marker["state"] == "pending"
                && !contains_path(&active, path)
        });
    let candidate = if let Some(path) = pending {
        path
    } else {
        let id = format!(
            "install-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_err(|_| "Clock unavailable")?
                .as_nanos()
        );
        versions.join(id)
    };
    let id = candidate
        .file_name()
        .ok_or("Invalid candidate path")?
        .to_string_lossy();
    fs::create_dir_all(&candidate).map_err(|_| "Cannot prepare isolated speech installation")?;
    fs::write(candidate.join(".mivuneko-component.json"), serde_json::to_vec(&serde_json::json!({"owner":"mivuneko-speech-v1","id":id,"engine":engine,"state":"pending"})).unwrap()).map_err(|_| "Cannot mark speech installation")?;
    if let Ok(bytes) = fs::read(root.join("voice.json")) {
        fs::write(candidate.join("voice.json"), bytes)
            .map_err(|_| "Cannot preserve existing speech settings")?;
    }
    install_candidate(candidate.clone(), name, &report)?;
    check()?;
    report("Verifying speech before activation", 0, 0);
    let config: serde_json::Value = serde_json::from_slice(
        &fs::read(candidate.join("voice.json")).map_err(|_| "Candidate settings missing")?,
    )
    .map_err(|_| "Invalid candidate settings")?;
    activate_candidate(&root, &candidate, &config, name)?;
    report("Ready to use", 1, 1);
    Ok(())
}

fn contains_path(value: &serde_json::Value, root: &Path) -> bool {
    match value {
        serde_json::Value::String(path) => Path::new(path).starts_with(root),
        serde_json::Value::Object(values) => {
            values.values().any(|value| contains_path(value, root))
        }
        _ => false,
    }
}

fn activate_candidate(
    root: &Path,
    candidate: &Path,
    config: &serde_json::Value,
    name: &str,
) -> Result<(), String> {
    if let Err(error) = verify_candidate(config, name) {
        for relative in [
            "speech/kokoro/runtime/.ready",
            "speech/kokoro/x-kokoro-multi-lang-v1_0/.ready",
            "speech/parakeet/runtime/x/.ready",
            "speech/parakeet/models/x/.ready",
            "speech/runtime/.ready",
        ] {
            let _ = fs::remove_file(candidate.join(relative));
        }
        return Err(error);
    }
    check()?;
    let temp = root.join("voice.json.part");
    let data = fs::read(candidate.join("voice.json")).map_err(|_| "Candidate settings missing")?;
    fs::write(&temp, data).map_err(|_| "Cannot prepare speech activation")?;
    fs::rename(temp, root.join("voice.json")).map_err(|_| "Cannot activate speech installation")?;
    if let Ok(bytes) = fs::read(candidate.join(".mivuneko-component.json")) {
        if let Ok(mut marker) = serde_json::from_slice::<serde_json::Value>(&bytes) {
            marker["state"] = serde_json::json!("ready");
            let _ = fs::write(
                candidate.join(".mivuneko-component.json"),
                marker.to_string(),
            );
        }
    }
    // Keep profiles, recordings and models. Only verified installation archives
    // from this candidate are disposable; failures retain resumable downloads.
    for relative in [
        "speech/kokoro/model.tar.bz2",
        "speech/kokoro/runtime.tar.bz2",
        "speech/parakeet/model.tar.bz2",
        "speech/parakeet/runtime.tar.bz2",
        "speech/runtime/runtime.zip",
        "speech/tinyasr/silero_vad.onnx.gz",
        "speech/tinyasr/tinylid.bin.gz",
        "speech/tinyasr/tinypar.tpar.gz",
    ] {
        let _ = fs::remove_file(candidate.join(relative));
    }
    if let Some(pack) = name.strip_prefix("tinyasr:") {
        let _ = fs::remove_file(candidate.join(format!("speech/tinyasr/{pack}.tzf.gz")));
    }
    Ok(())
}

fn verify_candidate(config: &serde_json::Value, name: &str) -> Result<(), String> {
    let worker = desktop_core::VoiceWorker::default();
    if name == "kokoro" {
        let root = PathBuf::from(
            config["tts"]
                .as_str()
                .ok_or("Candidate voice location missing")?,
        );
        let binary = find(
            &root.join("runtime"),
            if cfg!(windows) {
                "sherpa-onnx-offline-tts.exe"
            } else {
                "sherpa-onnx-offline-tts"
            },
            7,
        )
        .ok_or("Candidate voice engine missing")?;
        let model = find(&root.join("x-kokoro-multi-lang-v1_0"), "model.onnx", 7)
            .ok_or("Candidate voice model missing")?;
        let result = worker.synthesize_phrase(
            &desktop_core::TtsConfig {
                worker: binary,
                model_dir: model.parent().unwrap().to_path_buf(),
                voices: None,
                library: None,
            },
            "Your companion voice is ready.",
            0,
            1.0,
        )?;
        return validate_voice_audio(&result);
    }
    let model = config["model"]
        .as_str()
        .map(PathBuf::from)
        .unwrap_or_default();
    let sherpa = if name == "parakeet" {
        let root = PathBuf::from(
            config["sherpa"]
                .as_str()
                .ok_or("Candidate recognition location missing")?,
        );
        let server = find(
            &root.join("runtime/x"),
            if cfg!(windows) {
                "sherpa-onnx-offline-websocket-server.exe"
            } else {
                "sherpa-onnx-offline-websocket-server"
            },
            7,
        )
        .ok_or("Candidate recognition engine missing")?;
        let encoder = find(&root.join("models/x"), "encoder.int8.onnx", 7)
            .ok_or("Candidate recognition model missing")?;
        Some(desktop_core::SherpaConfig {
            lib_dir: server
                .parent()
                .and_then(|p| p.parent())
                .ok_or("Invalid candidate runtime")?
                .join("lib"),
            server,
            model_dir: encoder.parent().unwrap().to_path_buf(),
        })
    } else {
        None
    };
    let tinyasr = if let Some(pack) = name.strip_prefix("tinyasr:") {
        let entry = config["tinyasrModels"]
            .get(pack)
            .filter(|v| v.is_object())
            .unwrap_or(&config["tinyasr"]);
        let model = entry["model"]
            .as_str()
            .map(PathBuf::from)
            .filter(|p| p.is_file())
            .ok_or("Candidate TinyASR model missing")?;
        let vad = entry["vad"]
            .as_str()
            .map(PathBuf::from)
            .filter(|p| p.is_file())
            .ok_or("Candidate TinyASR voice detector missing")?;
        let lid = entry["lid"]
            .as_str()
            .map(PathBuf::from)
            .filter(|p| p.is_file());
        let para = entry["para"]
            .as_str()
            .map(PathBuf::from)
            .filter(|p| p.is_file());
        Some(desktop_core::TinyAsrConfig {
            model,
            vad,
            lid,
            para,
            language: None,
        })
    } else {
        None
    };
    let config = desktop_core::WhisperConfig {
        binary: config["binary"]
            .as_str()
            .map(PathBuf::from)
            .unwrap_or_default(),
        model,
        server: None,
        vad_model: None,
        language: "en".into(),
        sherpa,
        tinyasr,
    };
    // One second of silent PCM verifies actual model loading and inference, without
    // recording the user's microphone or retaining any user audio.
    let mut wav = b"RIFF".to_vec();
    wav.extend_from_slice(&32036u32.to_le_bytes());
    wav.extend_from_slice(b"WAVEfmt ");
    wav.extend_from_slice(&16u32.to_le_bytes());
    wav.extend_from_slice(&1u16.to_le_bytes());
    wav.extend_from_slice(&1u16.to_le_bytes());
    wav.extend_from_slice(&16000u32.to_le_bytes());
    wav.extend_from_slice(&32000u32.to_le_bytes());
    wav.extend_from_slice(&2u16.to_le_bytes());
    wav.extend_from_slice(&16u16.to_le_bytes());
    wav.extend_from_slice(b"data");
    wav.extend_from_slice(&32000u32.to_le_bytes());
    wav.resize(32044, 0);
    worker
        .transcribe(&wav, &config, "", worker.ticket())
        .map(|_| ())
}

fn validate_voice_audio(wav: &[u8]) -> Result<(), String> {
    let invalid = "Voice verification returned no usable PCM speech";
    if wav.len() > 64 * 1024 * 1024
        || wav.get(..4) != Some(b"RIFF")
        || wav.get(8..12) != Some(b"WAVE")
    {
        return Err(invalid.into());
    }
    let mut offset = 12usize;
    let mut format_ok = false;
    let mut audio_ok = false;
    while offset + 8 <= wav.len() {
        let tag = &wav[offset..offset + 4];
        let size = u32::from_le_bytes(wav[offset + 4..offset + 8].try_into().unwrap()) as usize;
        let start = offset + 8;
        let end = start
            .checked_add(size)
            .filter(|end| *end <= wav.len())
            .ok_or(invalid)?;
        if tag == b"fmt " && size >= 16 {
            let pcm = u16::from_le_bytes(wav[start..start + 2].try_into().unwrap());
            let channels = u16::from_le_bytes(wav[start + 2..start + 4].try_into().unwrap());
            let rate = u32::from_le_bytes(wav[start + 4..start + 8].try_into().unwrap());
            let bits = u16::from_le_bytes(wav[start + 14..start + 16].try_into().unwrap());
            format_ok = pcm == 1
                && (1..=2).contains(&channels)
                && (8000..=96000).contains(&rate)
                && bits == 16;
        }
        if tag == b"data" {
            audio_ok = size > 1000 && wav[start..end].iter().any(|byte| *byte != 0);
        }
        offset = end + size % 2;
    }
    if format_ok && audio_ok {
        Ok(())
    } else {
        Err(invalid.into())
    }
}

fn install_candidate(
    root: PathBuf,
    name: &str,
    report: &impl Fn(&str, u64, u64),
) -> Result<(), String> {
    let runtime = root.join("speech/runtime");
    let models = root.join("speech/models");
    fs::create_dir_all(&runtime)
        .and_then(|_| fs::create_dir_all(&models))
        .map_err(|_| "Cannot prepare speech storage")?;
    let mut builder = reqwest::blocking::Client::builder()
        .user_agent("Mivuneko speech setup")
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(600));
    if let Ok(proxy) = std::env::var("MIVUNEKO_PROXY") {
        if !proxy.is_empty() {
            builder =
                builder.proxy(reqwest::Proxy::all(proxy).map_err(|_| "Invalid download proxy")?);
        }
    }
    let client = builder.build().map_err(|_| "Cannot prepare downloads")?;
    if name == "kokoro" {
        return install_kokoro(&root, &client, report);
    }
    if name == "parakeet" {
        return install_parakeet(&root, &client, report);
    }
    if let Some(pack) = name.strip_prefix("tinyasr:") {
        return install_tinyasr(&root, pack, &client, report);
    }
    let cli_name = if cfg!(windows) {
        "whisper-cli.exe"
    } else {
        "whisper-cli"
    };
    let mut binary = find(&runtime, cli_name, 7);
    if binary.is_none() || !runtime.join(".ready").is_file() {
        report("Downloading recognition engine", 0, 0);
        let archive = runtime.join("runtime.zip");
        if cfg!(all(windows, target_arch = "x86_64")) {
            download(&client,"https://github.com/ggml-org/whisper.cpp/releases/download/b5454/whisper-bin-x64.zip",&archive,Some("6ba69e3482d7826214f90a6a9c84ca07782aec1e1d0c6a7c30c994fd5d816ccb"),30*1024*1024,|n,t|report("Downloading recognition engine",n,t))?;
            extract(&archive, &runtime)?;
        } else if cfg!(target_os = "macos") {
            // Official tagged source; build locally with Metal support using the user's toolchain.
            download(
                &client,
                "https://github.com/ggml-org/whisper.cpp/archive/refs/tags/v1.9.5.zip",
                &archive,
                None,
                60 * 1024 * 1024,
                |n, t| report("Downloading recognition engine source", n, t),
            )?;
            extract(&archive, &runtime)?;
            let source = runtime.join("whisper.cpp-1.9.5");
            let output = source.join("build");
            report(
                "Building recognition engine · first setup can take a few minutes",
                0,
                0,
            );
            build(
                std::process::Command::new("cmake")
                    .arg("-S")
                    .arg(&source)
                    .arg("-B")
                    .arg(&output)
                    .args([
                        "-DCMAKE_BUILD_TYPE=Release",
                        "-DBUILD_SHARED_LIBS=OFF",
                        "-DWHISPER_BUILD_TESTS=OFF",
                    ]),
            )?;
            build(
                std::process::Command::new("cmake")
                    .arg("--build")
                    .arg(&output)
                    .args([
                        "--config",
                        "Release",
                        "--target",
                        "whisper-cli",
                        "whisper-server",
                        "-j",
                        "4",
                    ]),
            )?;
        } else {
            return Err("Automatic engine setup supports Windows x64 and macOS. Use Advanced setup for your platform.".into());
        }
        binary = find(&runtime, cli_name, 7);
        fs::write(runtime.join(".ready"), "whisper-runtime")
            .map_err(|_| "Cannot finish recognition engine setup")?;
    }
    let binary = binary.ok_or("Recognition engine was not found after setup")?;
    let filename = format!("ggml-{name}.bin");
    let model = models.join(&filename);
    report("Checking official model checksum", 0, 0);
    let metadata:serde_json::Value=client.get(format!("https://huggingface.co/api/models/ggerganov/whisper.cpp/tree/{REVISION}?recursive=false")).send().and_then(|r|r.error_for_status()).map_err(|_| "Cannot read official model metadata")?.json().map_err(|_| "Invalid model metadata")?;
    let expected = metadata
        .as_array()
        .and_then(|a| a.iter().find(|v| v["path"] == filename))
        .and_then(|v| v["lfs"]["oid"].as_str())
        .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or("Official model checksum unavailable; download stopped")?;
    download(
        &client,
        &format!("https://huggingface.co/ggerganov/whisper.cpp/resolve/{REVISION}/{filename}"),
        &model,
        Some(expected),
        750 * 1024 * 1024,
        |n, t| report("Downloading speech model", n, t),
    )?;
    check()?;
    let config_path = root.join("voice.json");
    let mut config: serde_json::Value = fs::read(&config_path)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .filter(|v: &serde_json::Value| v.is_object())
        .unwrap_or_else(|| serde_json::json!({}));
    config["binary"] = serde_json::json!(binary);
    config["model"] = serde_json::json!(model);
    config["language"] = serde_json::json!("auto");
    if let Some(server) = find(
        &runtime,
        if cfg!(windows) {
            "whisper-server.exe"
        } else {
            "whisper-server"
        },
        7,
    ) {
        config["server"] = serde_json::json!(server);
    }
    // Keep distinct optional Whisper models selectable across isolated installs.
    if !config["whisperModels"].is_object() {
        config["whisperModels"] = serde_json::json!({});
    }
    config["whisperModels"][name] = serde_json::json!({
        "binary": config["binary"], "model": config["model"],
        "server": config["server"], "language": config["language"]
    });
    let temp = root.join("voice.json.part");
    fs::write(
        &temp,
        serde_json::to_vec_pretty(&config).map_err(|_| "Cannot prepare configuration")?,
    )
    .map_err(|_| "Cannot save voice configuration")?;
    fs::rename(temp, config_path).map_err(|_| "Cannot activate speech configuration")?;
    report("Ready to use", 1, 1);
    Ok(())
}
#[tauri::command]
pub async fn install_voice_engine(
    window: tauri::Window,
    app: tauri::AppHandle,
    engine: String,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Install speech models from app Settings".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let result = install(&app, &engine);
        if let Err(error) = &result {
            progress(&app, &engine, &format!("Setup stopped · {error}"), 0, 0);
        }
        result
    })
    .await
    .map_err(|_| "Speech installer stopped unexpectedly".to_string())?
}
#[tauri::command]
pub fn cancel_voice_install(window: tauri::Window) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Use app Settings".into());
    }
    CANCEL.store(true, Ordering::Relaxed);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn serve(body: &'static [u8]) -> (String, std::thread::JoinHandle<()>) {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/file", listener.local_addr().unwrap());
        let worker = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut request = [0; 4096];
            let _ = socket.read(&mut request);
            write!(
                socket,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            )
            .unwrap();
            socket.write_all(body).unwrap();
        });
        (url, worker)
    }
    #[test]
    fn downloads_are_verified_before_activation() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("runtime.zip");
        let client = reqwest::blocking::Client::builder()
            .no_proxy()
            .build()
            .unwrap();
        let (url, worker) = serve(b"official runtime fixture");
        assert!(download(
            &client,
            &url,
            &target,
            Some(&"0".repeat(64)),
            1024,
            |_, _| {}
        )
        .is_err());
        worker.join().unwrap();
        assert!(!target.exists());
        assert!(!target.with_extension("part").exists());
        let (url, worker) = serve(b"official runtime fixture");
        let hash = format!("{:x}", Sha256::digest(b"official runtime fixture"));
        download(&client, &url, &target, Some(&hash), 1024, |_, _| {}).unwrap();
        worker.join().unwrap();
        assert_eq!(fs::read(target).unwrap(), b"official runtime fixture");
    }
    #[test]
    fn resumes_and_verifies_a_partial_download() {
        use std::net::TcpListener;
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("model.bin");
        let body = b"verified speech model";
        fs::write(target.with_extension("part"), &body[..8]).unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let worker = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut request = Vec::new();
            let mut byte = [0u8; 1];
            while !request.ends_with(b"\r\n\r\n") {
                socket.read_exact(&mut byte).unwrap();
                request.push(byte[0]);
            }
            assert!(String::from_utf8(request)
                .unwrap()
                .to_lowercase()
                .contains("range: bytes=8-"));
            write!(socket, "HTTP/1.1 206 Partial Content\r\nContent-Length: {}\r\nContent-Range: bytes 8-{}/{}\r\nConnection: close\r\n\r\n", body.len()-8, body.len()-1, body.len()).unwrap();
            socket.write_all(&body[8..]).unwrap();
        });
        let client = reqwest::blocking::Client::builder()
            .no_proxy()
            .build()
            .unwrap();
        let hash = format!("{:x}", Sha256::digest(body));
        download(&client, &url, &target, Some(&hash), 1024, |_, _| {}).unwrap();
        worker.join().unwrap();
        assert_eq!(fs::read(&target).unwrap(), body);
        assert!(!target.with_extension("part").exists());
        // A valid cached archive must not contact the network again.
        download(
            &client,
            "http://127.0.0.1:1",
            &target,
            Some(&hash),
            1024,
            |_, _| {},
        )
        .unwrap();
    }
    #[test]
    fn unknown_models_cannot_choose_paths() {
        let dir = tempfile::tempdir().unwrap();
        assert!(install_into(
            dir.path().join("speech"),
            "whisper:../../escape",
            |_, _, _| {}
        )
        .is_err());
        assert!(install_into(
            dir.path().join("speech"),
            "tinyasr:../../escape",
            |_, _, _| {}
        )
        .is_err());
        assert!(install_into(
            dir.path().join("speech"),
            "tinyasr:nonexistent",
            |_, _, _| {}
        )
        .is_err());
        assert!(!dir.path().join("speech").exists());
    }
    #[test]
    fn extract_gz_unpacks_bounded_payload_and_rejects_oversized() {
        use flate2::{write::GzEncoder, Compression};
        let dir = tempfile::tempdir().unwrap();
        let archive = dir.path().join("sample.tzf.gz");
        let output = dir.path().join("sample.tzf");
        let payload = b"tinyasr-verified-payload".repeat(32);
        let mut encoder =
            GzEncoder::new(fs::File::create(&archive).unwrap(), Compression::default());
        encoder.write_all(&payload).unwrap();
        encoder.finish().unwrap();
        assert!(extract_gz(&archive, &output, 64).is_err());
        assert!(!output.exists());
        assert!(!output.with_extension("part").exists());
        extract_gz(&archive, &output, 4096).unwrap();
        assert_eq!(fs::read(&output).unwrap(), payload);
    }
    #[test]
    fn failed_candidate_preserves_active_speech_configuration_and_downloads() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let active = br#"{"tts":"working-engine","customVoice":"keep-me"}"#;
        fs::write(root.join("voice.json"), active).unwrap();
        let candidate = root.join("speech/versions/broken");
        fs::create_dir_all(&candidate).unwrap();
        fs::write(candidate.join("voice.json"), br#"{"tts":"missing-engine"}"#).unwrap();
        let config = serde_json::json!({"tts":"missing-engine"});
        assert!(activate_candidate(root, &candidate, &config, "kokoro").is_err());
        assert_eq!(fs::read(root.join("voice.json")).unwrap(), active);
        assert!(candidate.join("voice.json").exists());
    }
    #[cfg(windows)]
    #[test]
    #[ignore = "opt-in inference using installed Kokoro and Parakeet; no downloads or microphone recording"]
    fn installed_speech_components_run_after_upgrade() {
        let root =
            PathBuf::from(std::env::var_os("APPDATA").unwrap()).join("dev.mivuneko.companion");
        let config = serde_json::from_slice(&fs::read(root.join("voice.json")).unwrap()).unwrap();
        verify_candidate(&config, "kokoro").unwrap();
        verify_candidate(&config, "parakeet").unwrap();
    }
}
