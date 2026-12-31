import { CustomSelect } from "./CustomSelect";
import { GeminiSettings } from "./GeminiSettings";
import { OpenRouterSettings } from "./OpenRouterSettings";
import { LocalModels } from "./LocalModels";
import { useState } from "react";
import { usePreferences, updatePreferences } from "./preferences";
import { isNative } from "./broker";
export function BackendSettings() {
  const p = usePreferences();
  const [status, setStatus] = useState("");
  const isOpenRouter =
    p.backend === "openrouter-only" || p.backend === "groq-only";
  return (
    <section>
      <h3>Reasoning and conversation history</h3>
      <label className="setting">
        Agent backend
        <CustomSelect
          aria-label="Agent backend"
          value={p.backend === "groq-only" ? "openrouter-only" : p.backend}
          onChange={(e) =>
            updatePreferences({ backend: e.target.value as typeof p.backend })
          }
        >
          <option value="ollama" disabled={!isNative}>
            Local · Ollama
          </option>
          <option value="auto" disabled={!isNative}>
            Automatic · Gemini + OpenRouter
          </option>
          <option value="gemini-only" disabled={!isNative}>
            Gemini only
          </option>
          <option value="openrouter-only" disabled={!isNative}>
            OpenRouter only
          </option>
          <option value="offline">Offline utilities</option>
          <option value="hermes" disabled={!isNative}>
            Local Hermes Agent
          </option>
        </CustomSelect>
      </label>
      {p.backend === "auto" && (
        <p className="hint">
          Configured Gemini and OpenRouter providers alternate between turns. If
          one fails, the other is tried automatically.
        </p>
      )}
      {(p.backend === "gemini-only" || isOpenRouter) && (
        <p className="hint">
          Only {p.backend === "gemini-only" ? "Gemini" : "OpenRouter"} settings
          are shown below. Models are fetched live from the provider.
        </p>
      )}
      {p.backend === "offline" && (
        <p className="hint">
          Offline mode uses built-in local companion utilities with no external
          AI calls. Switch to Ollama, Gemini, or OpenRouter for full
          conversations.
        </p>
      )}
      {p.backend === "hermes" && (
        <>
          <p className="hint">
            Hermes sends text and recent conversation history to your configured
            model provider. Use a dedicated tool-free Hermes profile; desktop
            actions stay behind Mivuneko approval.
          </p>
          <button
            disabled={!isNative}
            onClick={async () => {
              setStatus("Checking local Hermes…");
              try {
                const { invoke } = await import("@tauri-apps/api/core");
                setStatus(await invoke<string>("hermes_status"));
              } catch (e) {
                setStatus(String(e));
              }
            }}
          >
            Test Hermes connection
          </button>
          <p role="status">{status}</p>
        </>
      )}
      {p.backend === "ollama" && <LocalModels />}
      {(p.backend === "gemini-only" || p.backend === "auto") && (
        <GeminiSettings />
      )}
      {(isOpenRouter || p.backend === "auto") && <OpenRouterSettings />}
      <label className="setting">
        Remember conversations on this device
        <input
          type="checkbox"
          checked={p.rememberHistory}
          onChange={(e) =>
            updatePreferences({ rememberHistory: e.target.checked })
          }
        />
      </label>
      <p className="hint">
        Opt-in text history only. Native desktop uses a local SQLite database;
        browser demo uses this browser’s storage. Turning this off deletes saved
        history. No provider keys are stored here.
      </p>
    </section>
  );
}
