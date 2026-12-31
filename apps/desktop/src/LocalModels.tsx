import { useEffect, useState } from "react";
import { isNative } from "./broker";
import { setActiveModelCaps } from "./modelCapabilities";
import { usePreferences, updatePreferences } from "./preferences";
interface OllamaModelDetail {
  name: string;
  sizeBytes: number;
  family: string;
  parameterSize: string;
  quantization: string;
  vision: boolean;
  tools: boolean;
  thinking: boolean;
  files: boolean;
}
export function LocalModels() {
  const p = usePreferences();
  const [models, setModels] = useState<string[]>([]),
    [details, setDetails] = useState<OllamaModelDetail[]>([]),
    [status, setStatus] = useState(""),
    [installing, setInstalling] = useState<"" | "computer" | "full">(""),
    [progress, setProgress] = useState<{ pct: number; stage: string } | null>(
      null,
    ),
    [installError, setInstallError] = useState(""),
    [storage, setStorage] = useState<any>(null),
    [storageRoot, setStorageRoot] = useState(""),
    [storageBusy, setStorageBusy] = useState(false),
    [confirmRemoval, setConfirmRemoval] = useState(false),
    [runtime, setRuntime] = useState<{
      installed: boolean;
      computerReady?: boolean;
      voiceReady: boolean;
    } | null>(null);
  async function refresh() {
    setStatus("Checking local models…");
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const [r, m, d] = await Promise.allSettled([
        invoke<any>("local_runtime_status"),
        invoke<any>("ollama_models"),
        invoke<{ models: OllamaModelDetail[] }>("ollama_model_details"),
      ]);
      if (r.status === "fulfilled") setRuntime(r.value);
      if (r.status === "fulfilled" && r.value?.installed) {
        try {
          setStorage(
            await invoke("local_voice_storage", { action: "inventory" }),
          );
        } catch {
          /* Voice remains usable if disk inventory is unavailable. */
        }
      }
      const available = m.status === "fulfilled" ? (m.value?.models ?? []) : [];
      setModels(available.map((v: any) => v.name));
      const detailList =
        d.status === "fulfilled" && Array.isArray(d.value?.models)
          ? d.value.models
          : [];
      setDetails(detailList);
      const selectedDetail = detailList.find(
        (item) => item.name === p.ollamaModel,
      );
      if (selectedDetail) {
        setActiveModelCaps({
          vision: selectedDetail.vision,
          files: selectedDetail.files,
          tools: selectedDetail.tools,
          thinking: selectedDetail.thinking,
          label: selectedDetail.name,
        });
      }
      setStatus(
        `${m.status === "fulfilled" ? available.length + " installed models" : "Ollama is not running"} · ${r.status === "fulfilled" && r.value?.voiceReady ? "local helper ready" : "local helper optional"}`,
      );
    } catch (e) {
      setStatus(String(e));
    }
  }
  useEffect(() => {
    if (isNative) void refresh();
  }, []);
  async function install(computerOnly: boolean) {
    setInstallError("");
    setInstalling(computerOnly ? "computer" : "full");
    setProgress({
      pct: 5,
      stage: computerOnly
        ? "Preparing computer skill runtime (~60 MB)…"
        : "Preparing full runtime (PyTorch + Qwen3-TTS)…",
    });
    setStatus(
      computerOnly
        ? "Setting up lightweight desktop automation…"
        : "Preparing the local runtime…",
    );
    const { listen } = await import("@tauri-apps/api/event");
    const off = await listen<{ stage: string; percent?: number }>(
      "local-runtime-progress",
      (e) => {
        setStatus(e.payload.stage);
        setProgress((prev) => ({
          pct:
            typeof e.payload.percent === "number"
              ? e.payload.percent
              : Math.min(92, (prev?.pct ?? 10) + 4),
          stage: e.payload.stage,
        }));
      },
    );
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("install_local_runtime", {
        storageRoot: storageRoot.trim() || null,
        computerOnly,
      });
      setProgress({ pct: 100, stage: "Ready" });
      await refresh();
    } catch (e) {
      setInstallError(String(e));
      setStatus(String(e));
      setProgress(null);
    } finally {
      off();
      setInstalling("");
    }
  }
  async function manageStorage(action: "cleanup" | "remove-expressive") {
    setStorageBusy(true);
    setStatus(
      action === "cleanup"
        ? "Verifying voice before cleaning downloads…"
        : "Removing the optional expressive model…",
    );
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const result = await invoke<any>("local_voice_storage", { action });
      if (action === "remove-expressive" && p.voiceProvider === "qwen")
        updatePreferences({ voiceProvider: "local" });
      await refresh();
      setStatus(
        `Freed ${gb(result.freedBytes)}.${result.warnings?.length ? " Some files were retained: " + result.warnings.join("; ") : " Your voice profiles and personal data were preserved."}`,
      );
      setConfirmRemoval(false);
    } catch (e) {
      setStatus(String(e));
    } finally {
      setStorageBusy(false);
    }
  }
  const gb = (bytes: number) =>
    `${((bytes || 0) / 1_000_000_000).toFixed(2)} GB`;
  return (
    <section className="settings-group" aria-label="Local models">
      <h3>Local models</h3>
      <p className="hint">
        Conversation, screen understanding and computer sessions can run through
        Ollama on this device. Fast character voice runs on the CPU. The
        optional local helper is a private Python environment used only for GPU
        Qwen3-TTS voice and Windows desktop automation (not required for Ollama
        chat or TinyASR speech-to-text).
      </p>
      {details.length > 0 && (
        <div className="model-card-grid" role="list" aria-label="Ollama models">
          {details.map((item) => {
            const selected = p.ollamaModel === item.name;
            return (
              <button
                key={item.name}
                type="button"
                className={`model-card ${selected ? "is-selected" : ""}`}
                aria-pressed={selected}
                onClick={() => {
                  updatePreferences({
                    ollamaModel: item.name,
                    backend: "ollama",
                  });
                  setActiveModelCaps({
                    vision: item.vision,
                    files: item.files,
                    tools: item.tools,
                    thinking: item.thinking,
                    label: item.name,
                  });
                }}
              >
                <span className="model-card-title">{item.name}</span>
                <span className="model-card-meta">
                  {[
                    item.parameterSize,
                    item.quantization,
                    item.sizeBytes ? gb(item.sizeBytes) : "",
                  ]
                    .filter(Boolean)
                    .join(" · ") || item.family}
                </span>
                <span className="cap-badges">
                  {item.vision && (
                    <span className="cap-badge vision">Vision</span>
                  )}
                  {item.files && <span className="cap-badge files">Files</span>}
                  {item.tools && <span className="cap-badge tools">Tools</span>}
                  {item.thinking && (
                    <span className="cap-badge think">Thinking</span>
                  )}
                  {!item.vision && !item.tools && !item.thinking && (
                    <span className="cap-badge">Text only</span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}
      {details.length === 0 && (
        <p className="hint">
          {models.length === 0
            ? "Start Ollama and click Refresh local models to see your installed models as cards."
            : `Selected model: ${p.ollamaModel}`}
        </p>
      )}
      <div className="local-model-actions">
        <button disabled={!isNative} onClick={() => void refresh()}>
          Refresh local models
        </button>
        <button
          disabled={!models.length}
          onClick={() => updatePreferences({ backend: "ollama" })}
        >
          Use local conversation
        </button>
      </div>
      <div className="runtime-list" aria-label="Optional runtimes">
        <div className={`runtime-card ${runtime?.installed ? "is-ready" : ""}`}>
          <div className="runtime-card-head">
            <div>
              <strong>
                Computer skill runtime
                <em className={runtime?.installed ? "ok" : "no"}>
                  {runtime?.installed ? "installed" : "not installed"}
                </em>
              </strong>
              <small className="tags">
                <span>~60 MB</span>
                <span>Python venv</span>
                <span>No Qwen3-TTS</span>
                <span>No PyTorch</span>
              </small>
            </div>
            <button
              type="button"
              className={runtime?.installed ? "" : "primary"}
              disabled={!isNative || !!installing || storageBusy}
              onClick={() => void install(true)}
            >
              {installing === "computer"
                ? "Installing…"
                : runtime?.installed
                  ? "Repair / Reinstall"
                  : "Install · ~60 MB"}
            </button>
          </div>
          <p className="hint">
            Enables window inspection, desktop UI control, and workspace
            automation (<code>computer.py</code>). Recommended when you already
            use Edge neural voice.
          </p>
          {installing === "computer" && progress && (
            <div
              className="runtime-progress"
              role="progressbar"
              aria-valuenow={progress.pct}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div className="runtime-progress-track">
                <div
                  className="runtime-progress-fill"
                  style={{ width: `${Math.max(4, progress.pct)}%` }}
                />
              </div>
              <span className="runtime-progress-meta">
                <span>{progress.stage}</span>
                <b>{progress.pct}%</b>
              </span>
            </div>
          )}
          {installError && !installing && (
            <p className="error" role="alert" style={{ margin: 0 }}>
              {installError}
            </p>
          )}
        </div>
      </div>
      <details className="voice-storage">
        <summary>
          Optional GPU voice (Qwen3-TTS) &amp; storage
          {storage
            ? ` · ${gb(storage.runtimeBytes + storage.speechBytes)}`
            : ""}
        </summary>
        <p className="hint">
          Not needed while using Edge neural voice. Install only if you want
          local GPU Qwen3-TTS synthesis (PyTorch + model, up to 13 GB).
          Character profiles, recordings, conversations and settings are always
          kept separately.
        </p>
        {installing === "full" && progress && (
          <div
            className="runtime-progress"
            role="progressbar"
            aria-valuenow={progress.pct}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div className="runtime-progress-track">
              <div
                className="runtime-progress-fill"
                style={{ width: `${Math.max(4, progress.pct)}%` }}
              />
            </div>
            <span className="runtime-progress-meta">
              <span>{progress.stage}</span>
              <b>{progress.pct}%</b>
            </span>
          </div>
        )}
        <div className="local-model-actions">
          <button
            disabled={!isNative || !!installing || storageBusy}
            onClick={() => void install(false)}
          >
            {installing === "full"
              ? "Installing Qwen3-TTS…"
              : runtime?.voiceReady
                ? "Update GPU voice (Qwen3-TTS)"
                : "Install optional GPU voice · up to 13 GB"}
          </button>
          {runtime?.voiceReady && (
            <button
              onClick={() => updatePreferences({ voiceProvider: "qwen" })}
            >
              Use Qwen3-TTS voice
            </button>
          )}
        </div>
        {storage && (
          <p>
            Runtime {gb(storage.runtimeBytes)} · Speech{" "}
            {gb(storage.speechBytes)} · Reclaimable downloads and old versions{" "}
            {gb(storage.reclaimableBytes)}
          </p>
        )}
        {storage?.runtimeRoot && (
          <p className="hint" style={{ overflowWrap: "anywhere" }}>
            {storage.runtimeRoot}
          </p>
        )}
        <label className="setting">
          Install location
          <input
            aria-label="Local runtime install location"
            placeholder={storage?.runtimeRoot || "Default app storage"}
            value={storageRoot}
            onChange={(e) => setStorageRoot(e.target.value)}
            disabled={!!installing || storageBusy}
          />
        </label>
        <p className="hint">
          Use an absolute folder path on a drive with free space. Updates build
          a separate runtime there; existing model files are reused at their
          current location. This does not move existing files. Temporary free
          space is needed for both runtimes during an update.
        </p>
        <div className="local-model-actions">
          <button
            disabled={
              !isNative || !runtime?.installed || !!installing || storageBusy
            }
            onClick={() => void manageStorage("cleanup")}
          >
            {storageBusy
              ? "Verifying storage…"
              : "Clean verified downloads & old versions"}
          </button>
          {!!storage?.modelBytes && (
            <button
              disabled={!!installing || storageBusy}
              onClick={() => setConfirmRemoval(true)}
            >
              Remove expressive model · {gb(storage.modelBytes)}
            </button>
          )}
        </div>
        {confirmRemoval && (
          <div role="group" aria-label="Confirm expressive voice removal">
            <p>
              Remove the downloaded Qwen voice model? Fast local voice and the
              computer runtime stay installed. You can download expressive voice
              again later.
            </p>
            <div className="local-model-actions">
              <button
                disabled={storageBusy}
                onClick={() => void manageStorage("remove-expressive")}
              >
                Remove model
              </button>
              <button
                disabled={storageBusy}
                onClick={() => setConfirmRemoval(false)}
              >
                Keep model
              </button>
            </div>
          </div>
        )}
      </details>
      <p role="status">{status}</p>
    </section>
  );
}
