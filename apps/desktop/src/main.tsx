import { TrayMenu } from "./TrayMenu";
import { GuidanceOverlay } from "./GuidanceOverlay";
import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { Pet } from "./Pet";
import "@fontsource-variable/vazirmatn";
import "./style.css";
import "./redesign.css";
import "./chat.css";
import "./studio.css";
import "./layout.css";
const view = new URLSearchParams(location.search).get("view");
const tray = view === "tray";
const overlay = view === "overlay";
const pet = !tray && !overlay && view !== "chat";
if (tray) document.body.classList.add("tray-body");
if (overlay) document.body.classList.add("overlay-body");
if (pet) {
  document.body.classList.add("pet-body");
  if (!("__TAURI_INTERNALS__" in window))
    document.body.classList.add("browser-preview");
}
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {tray ? (
      <TrayMenu />
    ) : overlay ? (
      <GuidanceOverlay />
    ) : pet ? (
      <Pet />
    ) : (
      <App />
    )}
  </React.StrictMode>,
);
