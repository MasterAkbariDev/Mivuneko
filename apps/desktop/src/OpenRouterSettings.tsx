import { useEffect, useState } from "react";
import { Icon } from "./Icon";
import { isNative } from "./broker";
import { setActiveModelCaps } from "./modelCapabilities";
import { updatePreferences, usePreferences } from "./preferences";

interface OpenRouterModel {
  id: string;
  name: string;
  contextLength: number;
  vision: boolean;
  files: boolean;
  tools: boolean;
  thinking: boolean;
  free: boolean;
}

export function OpenRouterSettings() {
  const p = usePreferences();
  const [key, setKey] = useState("");
  const [proxy, setProxy] = useState("");
  const [status, setStatus] = useState<{
    configured: boolean;
    model: string;
    proxyEnabled: boolean;
  } | null>(null);
  const [models, setModels] = useState<OpenRouterModel[]>([]);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "free" | "vision" | "tools">(
    "all",
  );
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);

  async function refreshStatus() {
    if (!isNative) return;
    const { invoke } = await import("@tauri-apps/api/core");
    setStatus(await invoke("openrouter_status"));
  }

  async function loadModels() {
    if (!isNative) return;
    setLoading(true);
    setMessage("Fetching live OpenRouter models…");
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const items = await invoke<OpenRouterModel[]>("openrouter_models", {
        proxy: proxy.trim() || null,
        key: key.trim() || null,
      });
      setModels(Array.isArray(items) ? items : []);
      setMessage(`Loaded ${items.length} live OpenRouter models.`);
    } catch (e) {
      setMessage(String(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refreshStatus();
  }, []);

  async function save() {
    if (!isNative) return;
    setLoading(true);
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const next = await invoke<typeof status>("configure_openrouter", {
        config: {
          key: key.trim(),
          proxy: proxy.trim(),
          model: p.openrouterModel,
        },
      });
      setStatus(next);
      setMessage("OpenRouter configured for this session.");
      void loadModels();
    } catch (e) {
      setMessage(String(e));
    } finally {
      setLoading(false);
    }
  }

  const visible = models
    .filter((m) => {
      if (filter === "free" && !m.free) return false;
      if (filter === "vision" && !m.vision) return false;
      if (filter === "tools" && !m.tools) return false;
      const q = search.trim().toLowerCase();
      if (!q) return true;
      return m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q);
    })
    .slice(0, 60);

  return (
    <section className="provider-card" aria-label="OpenRouter connection">
      <div className="provider-heading">
        <span className="provider-mark" aria-hidden="true">
          <Icon name="link" />
        </span>
        <div>
          <h3>OpenRouter connection</h3>
          <small>
            {status?.configured
              ? `Connected · ${p.openrouterModel || status.model || "auto"}`
              : "Live access to hundreds of models (free & paid)"}
          </small>
        </div>
      </div>
      <label className="provider-field">
        OpenRouter API key (session only)
        <input
          type="password"
          autoComplete="off"
          aria-label="OpenRouter API key"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder="sk-or-v1-..."
        />
      </label>
      <label className="provider-field">
        Optional HTTP / SOCKS proxy
        <input
          type="text"
          autoComplete="off"
          aria-label="OpenRouter proxy"
          value={proxy}
          onChange={(e) => setProxy(e.target.value)}
          placeholder="socks5h://127.0.0.1:1080"
        />
      </label>
      <div className="actions">
        <button
          type="button"
          disabled={!isNative || loading}
          onClick={() => void loadModels()}
        >
          {loading ? "Loading…" : "Fetch live models"}
        </button>
        <button
          type="button"
          disabled={!isNative || loading}
          onClick={async () => {
            const { invoke } = await import("@tauri-apps/api/core");
            await invoke("clear_openrouter");
            setKey("");
            setStatus(null);
            setMessage("OpenRouter key cleared.");
          }}
        >
          Clear key
        </button>
        <button
          type="button"
          className="primary"
          disabled={!isNative || loading || key.trim().length < 10}
          onClick={() => void save()}
        >
          Apply OpenRouter
        </button>
      </div>
      {message && <p role="status">{message}</p>}
      {models.length > 0 && (
        <>
          <div className="local-model-actions">
            <input
              aria-label="Search OpenRouter models"
              placeholder="Search models…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {(["all", "free", "vision", "tools"] as const).map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
              >
                {f.charAt(0).toUpperCase() + f.slice(1)}
              </button>
            ))}
          </div>
          <div
            className="model-card-grid"
            role="list"
            aria-label="OpenRouter models"
          >
            {visible.map((m) => {
              const selected = p.openrouterModel === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  className={`model-card ${selected ? "is-selected" : ""}`}
                  aria-pressed={selected}
                  onClick={() => {
                    updatePreferences({ openrouterModel: m.id });
                    setActiveModelCaps({
                      vision: m.vision,
                      files: m.files,
                      tools: m.tools,
                      thinking: m.thinking,
                      contextLength: m.contextLength,
                      label: m.name,
                    });
                  }}
                >
                  <span className="model-card-title">{m.name}</span>
                  <span className="model-card-meta">
                    {m.id}
                    {m.contextLength
                      ? ` · ${Math.round(m.contextLength / 1000)}k ctx`
                      : ""}
                  </span>
                  <span className="cap-badges">
                    {m.free && <span className="cap-badge free">Free</span>}
                    {m.vision && (
                      <span className="cap-badge vision">Vision</span>
                    )}
                    {m.files && <span className="cap-badge files">Files</span>}
                    {m.tools && <span className="cap-badge tools">Tools</span>}
                    {m.thinking && (
                      <span className="cap-badge think">Thinking</span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
