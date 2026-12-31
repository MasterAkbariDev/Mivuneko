import { useEffect, useState } from "react";
import "./overlay.css";

export interface OverlayCallout {
  id: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  label: string;
  tone?: "info" | "action" | "warn" | "tip";
}

export interface OverlayPayload {
  active: boolean;
  mode?: "action" | "guidance";
  status?: string;
  hint?: string;
  callouts?: OverlayCallout[];
}

export function GuidanceOverlay() {
  const [payload, setPayload] = useState<OverlayPayload>({ active: false });

  useEffect(() => {
    let disposed = false;
    let off: (() => void) | undefined;
    if ("__TAURI_INTERNALS__" in window) {
      void import("@tauri-apps/api/event")
        .then(({ listen }) =>
          listen<OverlayPayload>("guidance-overlay", (event) => {
            if (!disposed && event.payload) setPayload(event.payload);
          }),
        )
        .then((fn) => {
          if (disposed) fn();
          else off = fn;
        })
        .catch(() => {});
    }
    const local = (event: Event) => {
      const detail = (event as CustomEvent<OverlayPayload>).detail;
      if (detail) setPayload(detail);
    };
    window.addEventListener("mivuneko-overlay", local);
    return () => {
      disposed = true;
      off?.();
      window.removeEventListener("mivuneko-overlay", local);
    };
  }, []);

  if (!payload.active) return null;

  const isGuidance = payload.mode !== "action";
  return (
    <div
      className={`skydive-overlay ${isGuidance ? "mode-guidance" : "mode-action"}`}
      aria-live="polite"
    >
      <div className="skydive-frame-glow" aria-hidden="true" />
      <div className="skydive-edge-shimmer" aria-hidden="true" />
      <div className="skydive-pill">
        <span className="skydive-pulse" aria-hidden="true" />
        <strong>{isGuidance ? "Guiding" : "Mivuneko is active"}</strong>
        <span className="skydive-status">
          {payload.status || "Using computer skills…"}
        </span>
        <span className="skydive-shortcut">
          {payload.hint || "Esc to exit"}
        </span>
      </div>
      {(payload.callouts ?? []).slice(0, 8).map((c) => {
        const w = Math.max(40, Math.min(800, c.width ?? 110));
        const h = Math.max(32, Math.min(600, c.height ?? 52));
        return (
          <div
            key={c.id}
            className={`skydive-callout tone-${c.tone || "tip"}`}
            style={{
              left: `${Math.max(0.5, Math.min(98, (c.x / 999) * 100))}%`,
              top: `${Math.max(0.5, Math.min(98, (c.y / 999) * 100))}%`,
              width: `${w}px`,
              height: `${h}px`,
            }}
          >
            <div className="skydive-ring" />
            {c.label ? <div className="skydive-label">{c.label}</div> : null}
          </div>
        );
      })}
    </div>
  );
}
