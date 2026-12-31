import {
  workContext,
  updateWorkContext,
  type WorkContext,
} from "../../../packages/shared-schemas/work-context";
import { TaskActivity, type TaskSnapshot } from "./TaskActivity";
import { CustomSelect } from "./CustomSelect";
import { CompanionPortrait } from "./CompanionPortrait";
import { ActivityView } from "./ActivityView";
import { QuestionPanel, type TaskQuestion } from "./QuestionPanel";
import {
  fileTask,
  isTaskFollowup,
} from "../../../packages/shared-schemas/task-context";
import { CharacterGuide } from "./CharacterGuide";
import { ComputerSession } from "./ComputerSession";
import { computerIntent } from "../../../packages/shared-schemas/computer-intent";
import { wakeCompanion } from "../../../packages/shared-schemas/companion-wake";
import { performCompanionActions } from "./performCompanionActions";
import {
  companionSequence,
  describeAction,
  runCompanionSequence,
} from "../../../packages/shared-schemas/companion-actions";
import { companionName } from "./companionName";
import {
  desktopIntent,
  matchApps,
} from "../../../packages/shared-schemas/desktop-intent";
import {
  cancelCompanionTask,
  directCompanion,
  moveCompanion,
} from "./companionTask";
import { ScreenAssistant } from "./ScreenAssistant";
import { CompanionCard } from "./CompanionCard";
import { Icon } from "./Icon";
import { useActivity, logActivity } from "./activity";
import { useConversation } from "./conversation";
import { useEffect, useRef, useState } from "react";
import { markTurn, startTurn } from "./metrics";
import type {
  LaunchRequest,
  AppInfo,
  Mode,
  Mood,
} from "../../../packages/shared-schemas/index.ts";
import { agentFor } from "./agent";
import { InstalledApps } from "./InstalledApps";
import { BackendSettings } from "./BackendSettings";
import { SettingsHome, openSettingsCategory } from "./SettingsHome";
import { SpeechDownloadDock } from "./speechDownloads";
import { matchesShortcut } from "../../../packages/shared-schemas/shortcuts.ts";
import { useVoice } from "./useVoice";
import { useOpenMic } from "./useOpenMic";
import { MicButton } from "./MicButton";
import { Markdown } from "./Markdown";
import { speakable } from "../../../packages/shared-schemas/speech.ts";
import { takeCompletedSentences } from "../../../packages/shared-schemas/sentence-stream.ts";
import { setSpeechContext } from "./speechContext";
import { loadHistory, saveHistory, clearHistory } from "./history";
import {
  parseHistory,
  type ChatMessage,
} from "../../../packages/shared-schemas/history.ts";
import { publishPet } from "./session";
import { CharacterStudio } from "./CharacterStudio";
import { usePreferences, updatePreferences } from "./preferences";
import { useActiveModelCaps } from "./modelCapabilities";
import { broker, getLaunchPolicy, isNative, setLaunchPolicy } from "./broker";
import { voiceDecision } from "../../../packages/shared-schemas/voice-decision.ts";

const tabs = [
  "Conversations",
  "Characters",
  "Activity",
  "Permissions",
  "Settings",
] as const;
export function App() {
  const [screenRequest, setScreenRequest] = useState<string | null>(null);
  const [computerTask, setComputerTask] = useState<string | null>(null);
  const taskContext = useRef("");
  const workMemory = useRef<WorkContext>(workContext());
  function rememberWork(patch: Partial<WorkContext>) {
    workMemory.current = updateWorkContext(workMemory.current, patch);
  }

  const messageCount = useRef(0),
    nextRun = useRef(0),
    activeRun = useRef(0);
  const [taskRuns, setTaskRuns] = useState<
    { id: number; task: string; anchor: number; snapshot?: TaskSnapshot }[]
  >([]);
  function beginTask(goal: string, anchor: number) {
    const id = ++nextRun.current;
    activeRun.current = id;
    setTaskRuns((old) => [...old.slice(-29), { id, task: goal, anchor }]);
    setComputerTask(goal);
  }

  const [taskRunning, setTaskRunning] = useState(false);
  const [taskQuestion, setTaskQuestion] = useState<TaskQuestion | null>(null);
  function launchTask(request: string, anchor = messageCount.current) {
    const goal = request;
    taskContext.current = goal;
    setTaskQuestion(null);
    beginTask(goal, anchor);
  }
  useEffect(() => {
    const show = (e: Event) => {
      setTab("Conversations");
      launchTask(
        (e as CustomEvent<string>).detail || "",
        Math.max(0, messageCount.current - 1),
      );
    };
    window.addEventListener("mivuneko-open-computer", show);
    return () => window.removeEventListener("mivuneko-open-computer", show);
  }, []);
  const preferences = usePreferences();
  const modelCaps = useActiveModelCaps();
  const name = companionName(preferences);
  const chainActive = useRef(false);
  const movementReply = useRef<{ at: number; text: string } | null>(null);
  const [codeReveal, setCodeReveal] = useState(0);
  const [showApps, setShowApps] = useState(false);
  const [tab, setTab] = useState<string>(
      ["Settings", "Characters", "Character guide"].includes(
        new URLSearchParams(location.search).get("tab") ?? "",
      )
        ? new URLSearchParams(location.search).get("tab")!
        : "Conversations",
    ),
    [mode, setMode] = useState<Mode>("Assist"),
    [mood, setMood] = useState<Mood>("idle");
  const [messages, setMessages] = useConversation();
  messageCount.current = messages.length;
  useEffect(() => {
    if (!isNative) return;
    let disposed = false;
    let off: (() => void) | undefined;
    void import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<{ tab: string }>("mivuneko-navigate", (event) => {
          if (tabs.includes(event.payload.tab as (typeof tabs)[number]))
            setTab(event.payload.tab);
        }),
      )
      .then((fn) => {
        if (disposed) fn();
        else off = fn;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      off?.();
    };
  }, []);
  const [logs, setLogs] = useActivity();
  const [input, setInput] = useState(""),
    [pending, setPending] = useState<LaunchRequest | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [approvalError, setApprovalError] = useState(""),
    [streaming, setStreaming] = useState(""),
    [openMicActive, setOpenMicActive] = useState(false),
    [liveTranscript, setLiveTranscript] = useState("");
  const [onboard, setOnboard] = useState(false);
  const enabled = preferences.appLaunching;
  const setEnabled = (value: boolean) =>
    updatePreferences({ appLaunching: value });
  // The native broker enforces the launch policy; these preferences only mirror it.
  // First run migrates the stored preference into Rust, afterwards Rust wins.
  const policySynced = useRef(false);
  useEffect(() => {
    void getLaunchPolicy()
      .then((native) => {
        if (native?.stored)
          updatePreferences({
            appLaunching: native.enabled,
            approvalMode: native.mode,
          });
        else if (native)
          return setLaunchPolicy({
            enabled: preferences.appLaunching,
            mode: preferences.approvalMode,
          });
      })
      .catch(() => {})
      .finally(() => {
        policySynced.current = true;
      });
  }, []);
  useEffect(() => {
    if (!policySynced.current) return;
    void setLaunchPolicy({
      enabled: preferences.appLaunching,
      mode: preferences.approvalMode,
    }).catch((e) => setError(String(e)));
  }, [preferences.appLaunching, preferences.approvalMode]);
  const controller = useRef<AbortController | null>(null);
  const turnActive = useRef(false);
  const activeUserText = useRef("");
  const steerBase = useRef("");
  const messageList = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = messageList.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages, busy, tab, streaming, liveTranscript]);
  const [historyReady, setHistoryReady] = useState(false);
  const voice = useVoice(
    (text) => {
      void send(text);
    },
    setMood,
    setError,
    { measureTurn: true },
  );
  const openMic = useOpenMic(
    openMicActive && preferences.voice === "open-mic" && isNative && !onboard,
    !!pending ||
      !historyReady ||
      !!screenRequest ||
      (!preferences.bargeIn && (voice.speaking || voice.preparing)),
    voice.speaking || voice.preparing,
    busy || taskRunning,
    setLiveTranscript,
    (text) => {
      void send(text);
    },
    (message) => {
      setError(message);
      if (
        message.startsWith("Microphone unavailable") ||
        message.startsWith("Recording limit reached")
      )
        setOpenMicActive(false);
    },
    () => {
      if (taskRunning) {
        // Keep the computer task alive while listening to a live steering update.
        void voice.stop();
        setMood("listening");
        return;
      }
      if (busy && !voice.speaking && !voice.preparing) {
        steerBase.current = activeUserText.current || steerBase.current;
        void interrupt(true);
        setMood("listening");
        return;
      }
      void interrupt();
    },
    setInput,
  );
  useEffect(() => {
    if (preferences.voice !== "open-mic") setOpenMicActive(false);
    const hidden = () => {
      if (document.hidden && !isNative) setOpenMicActive(false);
    };
    document.addEventListener("visibilitychange", hidden);
    return () => document.removeEventListener("visibilitychange", hidden);
  }, [preferences.voice]);
  const approvalVoice = useVoice(
    (text) => {
      const decision = voiceDecision(text);
      if (decision === null)
        setApprovalError(
          `I heard “${text}”. Say “approve” or “deny”, or use the buttons.`,
        );
      else void resolve(decision);
    },
    () => {},
    setApprovalError,
  );
  useEffect(() => {
    let active = true;
    setHistoryReady(false);
    if (
      preferences.rememberHistory &&
      messages.length === 1 &&
      messages[0].text.startsWith("Hi, I’m Mivuneko.")
    ) {
      void loadHistory()
        .then((saved) => {
          if (active) {
            if (saved.length) setMessages(saved);
            setHistoryReady(true);
          }
        })
        .catch((e) => {
          if (active) {
            setError(String(e));
            setHistoryReady(true);
          }
        });
    } else {
      if (!preferences.rememberHistory)
        void clearHistory().catch((e) => setError(String(e)));
      setHistoryReady(true);
    }
    return () => {
      active = false;
    };
  }, [preferences.rememberHistory]);
  useEffect(() => {
    if (!preferences.rememberHistory || !historyReady) return;
    const timer = setTimeout(() => {
      void saveHistory(parseHistory(messages)).catch((e) =>
        setError(String(e)),
      );
    }, 300);
    return () => clearTimeout(timer);
  }, [messages, preferences.rememberHistory, historyReady]);

  useEffect(() => {
    if (preferences.voice === "off") void voice.stop();
  }, [preferences.voice]);
  useEffect(() => {
    const latest = messages.at(-1);
    const lastReply = messages.filter((m) => m.role === "assistant").at(-1);
    setSpeechContext(lastReply?.text ?? "");
    publishPet(
      mood,
      latest?.role === "assistant" ? speakable(latest) : "Thinking…",
    );
  }, [mood, messages]);
  useEffect(() => {
    if (!onboard && !pending && !showApps) return;
    const previous = document.activeElement as HTMLElement | null;
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    function trap(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        if (pending) void resolve(false);
        else if (showApps) setShowApps(false);
        else setOnboard(false);
        return;
      }

      if (e.key !== "Tab" || !dialog) return;
      const items = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not(:disabled),input,select,textarea,[tabindex="0"]',
        ),
      );
      const first = items[0],
        last = items.at(-1);
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    }
    document.addEventListener("keydown", trap);
    return () => {
      document.removeEventListener("keydown", trap);
      previous?.focus();
    };
  }, [onboard, pending, showApps]);

  const add = (text: string, spoken = true) => {
    setMessages((m) => [...m, { role: "assistant", text }]);
    if (spoken && preferences.voice !== "off" && isNative)
      void voice.speak(speakable({ text }), preferences.volume, "happy");
  };
  const log = logActivity;
  async function applyApproval(request: LaunchRequest) {
    const policy = request.policy ?? preferences.approvalMode;
    if (policy === "ask") {
      setApprovalError("");
      setPending(request);
      setMood("concerned");
      log(`Approval requested: ${request.app.name}`);
      return;
    }
    const allow = policy === "auto";
    const result = await broker.resolveLaunch(request.id, allow);
    add(result.message);
    log(
      `${allow ? "Automatically approved" : "Automatically denied"}: ${request.app.name}. ${result.message}`,
    );
    setMood(result.ok ? "celebrating" : "idle");
  }
  async function send(text = input) {
    if (pending && text.trim()) {
      const decision = voiceDecision(text);
      if (decision !== null) {
        setInput("");
        await resolve(decision);
      } else setError("Say allow or deny, or choose a button below.");
      return;
    }
    if (taskQuestion && text.trim()) {
      if (taskQuestion.kind === "question") {
        setInput("");
        const option = taskQuestion.options?.[Number(text.trim()) - 1];
        taskQuestion.resolve(option?.value || text.trim());
        return;
      }
      if (/^(?:allow|approve|yes)[.!?]*$/i.test(text.trim())) {
        setInput("");
        taskQuestion.resolve("allow");
        return;
      }
      if (/^(?:deny|no|skip)[.!?]*$/i.test(text.trim())) {
        setInput("");
        taskQuestion.resolve(null);
        return;
      }
    }
    if (
      /^(?:please\s+)?(?:stop (?:talking|speaking)|be quiet|quiet please|pause (?:your )?(?:voice|speech))\s*[.!?]*$/i.test(
        text.trim(),
      )
    ) {
      setInput("");
      await interrupt();
      return;
    }
    if (!text.trim() || pending || screenRequest || !historyReady) return;
    if (taskRunning) {
      if (text.length > 4000) {
        setError("Messages are limited to 4000 characters.");
        return;
      }
      setInput("");
      setMessages((m) => [...m, { role: "user", text }]);
      window.dispatchEvent(
        new CustomEvent("mivuneko-computer-steer", { detail: text }),
      );
      if (isNative) {
        void import("@tauri-apps/api/core")
          .then(({ invoke }) => invoke("computer_steer", { steering: text }))
          .catch(() => {});
      }
      setMood("thinking");
      return;
    }
    let priorSteer = steerBase.current;
    if (busy || turnActive.current) {
      priorSteer = activeUserText.current || steerBase.current;
      controller.current?.abort();
      turnActive.current = false;
      setBusy(false);
      setStreaming("");
      if (isNative) await voice.stop();
    }
    steerBase.current = "";
    if (text.length > 4000) {
      setError("Messages are limited to 4000 characters.");
      return;
    }
    const modelText = priorSteer
      ? `Previous request still in progress: ${priorSteer}\n\nUser steering / update: ${text}\n\nIncorporate this steering directly and reply naturally.`
      : text;
    activeUserText.current = priorSteer
      ? `${priorSteer} (updated: ${text})`
      : text;
    const userMessageIndex = messageCount.current;
    messageCount.current = userMessageIndex + 1;
    updatePreferences(wakeCompanion(preferences));
    setInput("");
    setStreaming("");
    setError("");
    setMessages((m) => [...m, { role: "user", text }]);
    turnActive.current = true;
    setBusy(true);
    setMood("thinking");
    const c = new AbortController();
    controller.current = c;
    try {
      if (isNative) {
        await voice.stop();
        c.signal.throwIfAborted();
        if (preferences.voice !== "off") voice.prepare();
        setMood("thinking");
      }
      if (
        preferences.backend === "offline" &&
        (mode === "Assist" || mode === "Autonomous") &&
        (computerIntent(text) ||
          fileTask(text) ||
          (isTaskFollowup(text) &&
            (!!taskContext.current ||
              messages.some((m) => m.role === "user" && fileTask(m.text)))))
      ) {
        launchTask(text, userMessageIndex);
        setMood("idle");
        return;
      }
      const sequence =
        preferences.backend === "offline" ? companionSequence(text) : null;
      if (sequence) {
        if (sequence.error) throw Error(sequence.error);
        if (!isNative)
          throw Error("Ordered desktop actions run in the desktop app.");
        add(`I'll ${sequence.actions.map(describeAction).join(", then ")}.`);
        setMood("happy");
        chainActive.current = true;
        try {
          await performCompanionActions(sequence.actions, c.signal);
        } finally {
          chainActive.current = false;
        }
        const final = sequence.actions[sequence.actions.length - 1];
        const message =
          final.kind === "sit"
            ? "Done. I'm sitting here."
            : "Done. I finished those actions in order.";
        add(message);
        setMood("happy");
        return;
      }
      const directIntent = desktopIntent(text);
      const intent =
        preferences.backend === "offline" ||
        directIntent?.kind === "locate" ||
        directIntent?.kind === "screen"
          ? directIntent
          : null;
      if (
        intent?.kind === "gesture" ||
        intent?.kind === "lie" ||
        intent?.kind === "sit"
      ) {
        if ((intent.kind === "sit" || intent.kind === "lie") && !isNative)
          updatePreferences({ petMode: intent.kind });
        else await performCompanionActions([intent], c.signal);
        add(
          intent.kind === "lie"
            ? "I'll lie down and relax."
            : intent.kind === "sit"
              ? "I found a seat."
              : "There you go.",
        );
        return;
      }
      if (intent?.kind === "hide") {
        if (!isNative)
          throw Error("Desktop movement is available in the installed app.");
        add(
          "I'll step out of view. Use Show pet in the tray to bring me back.",
        );
        await performCompanionActions([intent], c.signal);
        return;
      }
      if (intent?.kind === "expression") {
        await performCompanionActions([intent], c.signal);
        add(
          intent.expression === "auto"
            ? "I'll choose my expressions naturally again."
            : `Showing ${intent.expression}.`,
        );
        setMood("happy");
        return;
      }
      if (intent?.kind === "locate") {
        if (!isNative) throw Error("Find pet is available in the desktop app.");
        const { invoke } = await import("@tauri-apps/api/core");
        const p = await invoke<{ monitor?: string }>("recover_pet", {
          center: false,
        });
        add(
          `I'm here on ${p.monitor || "your current monitor"}. I've made sure I'm visible.`,
        );
        setMood("happy");
        return;
      }
      if (intent?.kind === "screen") {
        setScreenRequest(text);
        setMood("idle");
        return;
      }
      if (
        intent?.kind === "stand" ||
        intent?.kind === "automatic" ||
        intent?.kind === "move"
      ) {
        if (intent.kind === "move") {
          if (isNative) {
            const { invoke } = await import("@tauri-apps/api/core");
            await invoke("recover_pet", { center: false });
          }
          const at = directCompanion(intent.destination);
          movementReply.current = {
            at,
            text:
              intent.destination === "unobtrusive"
                ? "I'll move to a quiet edge and stay out of your way."
                : `Moving ${intent.destination.startsWith("monitor-") ? "to your requested monitor" : intent.destination === "elsewhere" ? "to another spot" : `toward the ${intent.destination}`}.`,
          };
        } else cancelCompanionTask();
        updatePreferences({
          ...(intent.kind === "move"
            ? { petEdit: false, focus: false, monitor: "current" }
            : {}),
          petAvoiding:
            intent.kind === "move" && intent.destination === "unobtrusive",
          petMode:
            intent.kind === "stand"
              ? "stand"
              : intent.kind === "automatic"
                ? "auto"
                : intent.gait,
        });
        add(
          intent.kind === "stand"
            ? "Standing up."
            : intent.kind === "automatic"
              ? "I'll choose when to move and rest again."
              : intent.destination === "unobtrusive"
                ? "I'll move to a quiet edge and stay out of your way."
                : `Moving ${intent.destination.startsWith("monitor-") ? "to your requested monitor" : intent.destination === "elsewhere" ? "to another spot" : `toward the ${intent.destination}`}.`,
        );
        setMood("happy");
        return;
      }
      startTurn(preferences.backend);
      let spokenCursor = 0;
      let streamedAnyAudio = false;
      const canEarlySpeak =
        preferences.voice !== "off" &&
        voice.canStreamLocal() &&
        !fileTask(modelText);
      const reply = await agentFor(
        preferences.backend,
        name,
        workMemory.current,
      ).reply(modelText, mode, c.signal, messages, (partial) => {
        if (c.signal.aborted) return;
        if (partial.trim()) markTurn("turn.first_text");
        setStreaming(partial);
        if (canEarlySpeak && partial.length > 24 && !/```|~~~/.test(partial)) {
          const { sentences, nextIndex } = takeCompletedSentences(
            partial,
            spokenCursor,
            false,
          );
          if (sentences.length) {
            spokenCursor = nextIndex;
            streamedAnyAudio = true;
            for (const s of sentences)
              voice.queueSentence(
                speakable({ text: s }),
                preferences.volume,
                "happy",
              );
          }
        }
      });
      c.signal.throwIfAborted();
      markTurn("turn.first_text");
      markTurn("turn.reply_done");
      if (
        (reply.computerTask ||
          (reply.appQuery && preferences.backend !== "offline")) &&
        (mode === "Assist" || mode === "Autonomous")
      ) {
        if (streamedAnyAudio) void voice.stop();
        setStreaming("");
        launchTask(modelText, userMessageIndex);
        setMood("idle");
        return;
      }
      setStreaming("");
      if (!reply.appQuery && reply.text.trim()) add(reply.text, false);
      if (reply.companionActions?.length && !fileTask(text)) {
        if (!isNative) {
          log("Companion desktop motion requires the native app.");
        } else {
          setMood(reply.mood ?? "happy");
          if (preferences.voice !== "off") {
            if (streamedAnyAudio) {
              const { sentences } = takeCompletedSentences(
                reply.text,
                spokenCursor,
                true,
              );
              for (const s of sentences)
                voice.queueSentence(
                  speakable({ text: s }, false),
                  preferences.volume,
                  reply.mood,
                );
              void voice.finishStream(
                speakable(reply, false),
                reply.mood ?? "happy",
              );
            } else {
              void voice.speak(
                speakable(reply, false),
                preferences.volume,
                reply.mood,
              );
            }
          }
          chainActive.current = true;
          try {
            await performCompanionActions(reply.companionActions, c.signal);
          } catch (motionError) {
            if (!(
              motionError instanceof DOMException &&
              motionError.name === "AbortError"
            )) {
              log(`Companion action skipped: ${String(motionError)}`);
            }
          } finally {
            chainActive.current = false;
          }
          return;
        }
      }
      const hasCode = /```|~~~/.test(reply.text);
      let codeShown = hasCode;
      if (hasCode) {
        setTab("Conversations");
        setCodeReveal((v) => v + 1);
        if (isNative) {
          try {
            const { getCurrentWindow } = await import("@tauri-apps/api/window");
            await getCurrentWindow().show();
            await getCurrentWindow().setFocus();
          } catch {
            codeShown = false;
            setError(
              "The code is saved, but the conversation window could not be shown.",
            );
          }
        }
      }
      if (reply.appQuery) {
        if (!enabled) throw Error("App launching is disabled in Permissions.");
        const apps = await broker.listApps();
        c.signal.throwIfAborted();
        const matches = matchApps(reply.appQuery, apps);
        if (matches.length !== 1)
          throw Error(
            matches.length
              ? `Several apps match: ${matches
                  .slice(0, 5)
                  .map((a) => a.name)
                  .join(", ")}. Use the full name or Installed apps.`
              : "No unique installed app matched. Try its exact name or open Installed apps.",
          );
        const p = await broker.requestLaunch(matches[0].id);
        if (c.signal.aborted) {
          await broker.revoke();
          return;
        }
        await applyApproval(p);
      } else {
        const nextMood = reply.mood ?? "happy";
        setMood(nextMood);
        // Automatically perform a subtle organic body/head/gaze reaction matching the reply mood
        // even when a compact local model leaves companionActions empty.
        if (preferences.petExpression === "auto") {
          const presets: Record<
            string,
            {
              gaze: "camera" | "left" | "right" | "up" | "down" | "away";
              head: [number, number, number];
              chest: [number, number, number];
              arm?: [number, number, number];
              face: Record<string, number>;
              breathing: number;
            }
          > = {
            happy: {
              gaze: "camera",
              head: [-0.04, 0.08, -0.09],
              chest: [-0.04, 0, 0.03],
              arm: [-0.25, 0.35, 0.9],
              face: { happy: 0.72 },
              breathing: 1.15,
            },
            excited: {
              gaze: "camera",
              head: [-0.08, 0.04, 0.08],
              chest: [-0.06, 0, 0],
              arm: [-0.45, 0.5, 0.55],
              face: { happy: 0.85, surprised: 0.32 },
              breathing: 1.4,
            },
            curious: {
              gaze: "right",
              head: [0.05, -0.1, 0.16],
              chest: [0.02, 0.05, 0],
              face: { surprised: 0.25, relaxed: 0.25 },
              breathing: 1.0,
            },
            sad: {
              gaze: "down",
              head: [0.2, -0.06, 0.08],
              chest: [0.09, 0, 0],
              face: { sad: 0.75 },
              breathing: 0.78,
            },
            surprised: {
              gaze: "camera",
              head: [-0.1, 0, 0],
              chest: [-0.05, 0, 0],
              arm: [-0.2, 0.2, 0.85],
              face: { surprised: 0.88 },
              breathing: 1.35,
            },
            shy: {
              gaze: "left",
              head: [0.16, -0.16, -0.1],
              chest: [0.04, -0.04, 0],
              face: { happy: 0.3, relaxed: 0.48 },
              breathing: 1.1,
            },
            angry: {
              gaze: "camera",
              head: [0.1, 0, 0],
              chest: [0.06, 0, 0],
              face: { angry: 0.78 },
              breathing: 1.35,
            },
            thinking: {
              gaze: "up",
              head: [0.04, 0.16, -0.1],
              chest: [0.02, 0, 0],
              face: { relaxed: 0.32 },
              breathing: 0.9,
            },
          };
          const chosen = presets[nextMood] ?? presets.happy;
          updatePreferences({
            petGesture: {
              arms: "rest",
              head: "neutral",
              tempo: 1,
              intensity: 0.82,
              duration: 4.5,
              started: Date.now(),
              breathing: chosen.breathing,
              sway: 0.02,
              gaze: chosen.gaze,
              bones: {
                head: chosen.head,
                chest: chosen.chest,
                ...(chosen.arm ? { rightUpperArm: chosen.arm } : {}),
              },
              face: chosen.face,
            },
          });
        }
        if (preferences.voice !== "off" && isNative) {
          if (streamedAnyAudio && !codeShown) {
            const { sentences } = takeCompletedSentences(
              reply.text,
              spokenCursor,
              true,
            );
            for (const s of sentences)
              voice.queueSentence(
                speakable({ text: s }, codeShown),
                preferences.volume,
                reply.mood,
              );
            void voice.finishStream(
              speakable(reply, codeShown),
              reply.mood ?? "happy",
            );
          } else {
            void voice.speak(
              speakable(reply, codeShown),
              preferences.volume,
              reply.mood,
            );
          }
        }
      }
    } catch (e) {
      if (
        !c.signal.aborted &&
        !(e instanceof DOMException && e.name === "AbortError")
      ) {
        setError(String(e));
        setMood("error");
        log(String(e));
      }
    } finally {
      if (controller.current === c) {
        turnActive.current = false;
        setStreaming("");
        setBusy(false);
      }
    }
  }
  async function requestApp(app: AppInfo) {
    setShowApps(false);
    setError("");
    if (!enabled || mode === "Chat" || mode === "Creative") {
      setError("Use Assist mode and enable app launching in Permissions.");
      return;
    }
    const c = new AbortController();
    controller.current = c;
    setBusy(true);
    try {
      const request = await broker.requestLaunch(app.id);
      if (c.signal.aborted) {
        await broker.revoke();
        return;
      }
      await applyApproval(request);
    } catch (e) {
      if (!c.signal.aborted) setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (tab !== "Conversations") void voice.stop();
  }, [tab]);
  async function resolve(allow: boolean) {
    if (!pending) return;
    const p = pending;
    void approvalVoice.stop();
    setPending(null);
    setBusy(true);
    try {
      const result = await broker.resolveLaunch(p.id, allow);
      add(result.message);
      log(result.message);
      setMood(result.ok ? "celebrating" : "idle");
    } catch (e) {
      setError(String(e));
      log(String(e));
      setMood("error");
    } finally {
      setBusy(false);
    }
  }
  async function interrupt(keepSteer = false) {
    if (!keepSteer) {
      steerBase.current = "";
      activeUserText.current = "";
    }
    controller.current?.abort();
    if (chainActive.current) {
      cancelCompanionTask();
      updatePreferences({ petMode: "stand" });
    }
    turnActive.current = false;
    setBusy(false);
    setStreaming("");
    await voice.stop();
    setMood(keepSteer ? "listening" : "idle");
  }
  async function stop() {
    steerBase.current = "";
    activeUserText.current = "";
    rememberWork({ status: "stopped", question: "" });
    setTaskQuestion(null);
    window.dispatchEvent(new Event("mivuneko-computer-stop"));
    if (isNative)
      void import("@tauri-apps/api/core")
        .then(({ invoke }) =>
          Promise.all([
            invoke("computer_stop").catch(() => {}),
            invoke("overlay_hide").catch(() => {}),
          ]),
        )
        .catch(() => {});
    controller.current?.abort();
    cancelCompanionTask();
    if (["walk", "run", "auto"].includes(preferences.petMode))
      updatePreferences({ petMode: "stand" });
    setOpenMicActive(false);
    setLiveTranscript("");
    turnActive.current = false;
    await voice.stop();
    await approvalVoice.stop();
    setPending(null);
    await broker.revoke();
    setBusy(false);
    setMood("idle");
    log(
      "Stopped; pending approvals revoked. Already launched apps remain open.",
    );
  }
  const globalKeyAt = useRef(0);
  const shortcutActions = useRef<Record<string, () => void>>({});
  shortcutActions.current = {
    stop: () => void stop(),
    reset: () => {
      if (chainActive.current) controller.current?.abort();
      cancelCompanionTask();
      updatePreferences({
        petScale: 1,
        petMode: "stand",
        petEdit: false,
        petAvoiding: false,
        clickThrough: false,
      });
      if (isNative)
        void import("@tauri-apps/api/core").then(({ invoke }) =>
          invoke("recover_pet", { center: true }),
        );
    },
    "voice-status": () => {
      if (isNative)
        void import("@tauri-apps/api/event").then(({ emit }) =>
          emit("voice-active", openMic.live || voice.recording),
        );
    },
    "voice-toggle": () => {
      setOnboard(false);
      if (openMicActive || voice.recording) {
        setOpenMicActive(false);
        void voice.stop();
      } else {
        updatePreferences({ voice: "open-mic" });
        setOpenMicActive(true);
      }
    },
    edit: () => {
      if (!preferences.petEdit) cancelCompanionTask();
      updatePreferences({ petEdit: !preferences.petEdit, clickThrough: false });
    },
    clickThrough: () =>
      updatePreferences({ clickThrough: !preferences.clickThrough }),
    focus: () => updatePreferences({ focus: !preferences.focus }),
    screen: () => {
      setTab("Conversations");
      setScreenRequest("Help me understand what is on my screen.");
    },
    chat: () => setTab("Conversations"),
    characters: () => setTab("Characters"),
    settings: () => setTab("Settings"),
    record: () => {
      if (busy || pending) return;
      setOnboard(false);
      if (preferences.voice === "open-mic") {
        if (openMic.phase === "hearing") openMic.finish();
        else setOpenMicActive((active) => !active);
      } else if (preferences.voice === "push-to-talk")
        voice.recording ? voice.finishRecording() : void voice.record();
      else {
        updatePreferences({ voice: "open-mic" });
        setOpenMicActive(true);
      }
    },
  };
  const lastEscAt = useRef(0);
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (
        event.repeat ||
        event.isComposing ||
        (event.target as HTMLElement)?.closest("[data-shortcut-capture]")
      )
        return;
      if (event.key === "Escape") {
        if (taskRunning || computerTask !== null) {
          event.preventDefault();
          shortcutActions.current.stop?.();
          return;
        }
        const now = Date.now();
        if (now - lastEscAt.current < 750) {
          lastEscAt.current = 0;
          event.preventDefault();
          shortcutActions.current.stop?.();
          return;
        }
        lastEscAt.current = now;
      }
      for (const [action, chord] of Object.entries(preferences.shortcuts))
        if (matchesShortcut(event, chord)) {
          event.preventDefault();
          if (isNative && event.key !== "Escape")
            setTimeout(() => {
              if (Date.now() - globalKeyAt.current > 100)
                shortcutActions.current[action]?.();
            }, 70);
          else shortcutActions.current[action]?.();
          break;
        }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [preferences.shortcuts]);
  const sendRef = useRef(send);
  sendRef.current = send;
  useEffect(() => {
    if (!isNative) return;
    let disposed = false;
    const offs: Array<() => void> = [];
    void import("@tauri-apps/api/event").then(async ({ listen }) => {
      for (const [name, fn] of [
        [
          "global-action",
          (value: unknown) => {
            globalKeyAt.current = Date.now();
            shortcutActions.current[String(value)]?.();
          },
        ],
        [
          "pet-move-result",
          (value: unknown) => {
            const r = value as { at: number; state: string; message: string };
            const pending = movementReply.current;
            if (
              pending?.at === r.at &&
              ["failed", "arrived", "cancelled"].includes(r.state)
            ) {
              setMessages((list) => {
                let index = -1;
                list.forEach((m, i) => {
                  if (m.role === "assistant" && m.text === pending.text)
                    index = i;
                });
                if (index < 0) return list;
                return list.map((m, i) =>
                  i === index
                    ? {
                        role: "assistant",
                        text:
                          r.state === "arrived"
                            ? pending.text
                            : r.state === "cancelled"
                              ? "Stopped."
                              : `I couldn't move there: ${r.message}`,
                      }
                    : m,
                );
              });
              movementReply.current = null;
            }
            if (r.state === "failed") {
              setError(r.message);
              publishPet("concerned", r.message);
            } else if (r.state === "arrived") publishPet("idle", "");
          },
        ],
        [
          "pet-message",
          (value: unknown) => {
            if (typeof value === "string") void sendRef.current(value);
          },
        ],
      ] as const) {
        const off = await listen(name, (event) => fn(event.payload));
        if (disposed) off();
        else offs.push(off);
      }
    });
    return () => {
      disposed = true;
      offs.forEach((f) => f());
    };
  }, []);
  useEffect(() => {
    if (!isNative) return;
    void import("@tauri-apps/api/core")
      .then(({ invoke }) =>
        invoke<string[]>("configure_global_shortcuts", {
          bindings: preferences.shortcuts,
        }),
      )
      .then((errors) => {
        if (Array.isArray(errors) && errors.length)
          setError(errors.join(" · "));
        window.dispatchEvent(
          new CustomEvent("shortcut-status", {
            detail: Array.isArray(errors) ? errors : [],
          }),
        );
      })
      .catch((e) => setError(`Shortcuts: ${String(e)}`));
  }, [preferences.shortcuts]);
  useEffect(() => {
    if (!isNative) return;
    void import("@tauri-apps/api/event").then(({ emit }) =>
      emit("voice-active", openMic.live || voice.recording),
    );
  }, [openMic.live, voice.recording]);
  useEffect(() => {
    if (!codeReveal || busy || tab !== "Conversations") return;
    const timer = setTimeout(() => {
      const list = messageList.current,
        code = list?.querySelector<HTMLElement>(
          ".message.assistant:last-of-type .md-code",
        );
      const panels = list?.querySelectorAll<HTMLElement>(".md-code");
      const panel =
        code ?? (panels?.length ? panels[panels.length - 1] : undefined);
      if (list && panel) {
        list.scrollTo({
          top:
            list.scrollTop +
            panel.getBoundingClientRect().top -
            list.getBoundingClientRect().top -
            18,
          behavior: preferences.reduced ? "instant" : "smooth",
        });
        panel.classList.remove("code-revealed");
        requestAnimationFrame(() => panel.classList.add("code-revealed"));
      }
    }, 120);
    return () => clearTimeout(timer);
  }, [codeReveal, busy, tab]);
  useEffect(() => {
    if (!isNative) return;
    void import("@tauri-apps/api/event").then(({ emit }) =>
      emit(
        "pet-chat-busy",
        busy ||
          taskRunning ||
          !!pending ||
          !!taskQuestion ||
          !!screenRequest ||
          !historyReady,
      ),
    );
  }, [busy, taskRunning, taskQuestion, pending, screenRequest, historyReady]);
  useEffect(() => {
    document.documentElement.style.setProperty(
      "--text-scale",
      String(preferences.textScale),
    );
  }, [preferences.textScale]);
  function renderTask(run: (typeof taskRuns)[number]) {
    return (
      <div key={`trace-${run.id}`} className="turn-task">
        {run.snapshot ? (
          <TaskActivity snapshot={run.snapshot} />
        ) : (
          <TaskActivity
            snapshot={{
              label: "Thinking…",
              busy: true,
              done: false,
              error: "",
              entries: [],
            }}
          />
        )}
      </div>
    );
  }
  function renderTaskEngine(run: (typeof taskRuns)[number]) {
    return (
      <div key={`task-${run.id}`} className="task-engine">
        {activeRun.current === run.id && computerTask !== null ? (
          <ComputerSession
            key={run.id}
            inline
            headless
            initialTask={run.task}
            context={workMemory.current}
            conversation={messages}
            onContext={(value) => rememberWork(value)}
            onClose={() => {
              setTaskQuestion(null);
              setComputerTask(null);
              setTaskRunning(false);
            }}
            onError={(message) => {
              setTaskQuestion(null);
              setComputerTask(null);
              setTaskRunning(false);
              setError(message);
              log(message);
            }}
            onBusyChange={(busy) => {
              if (activeRun.current === run.id) setTaskRunning(busy);
            }}
            onSnapshot={(snapshot) =>
              setTaskRuns((old) =>
                old.map((r) => (r.id === run.id ? { ...r, snapshot } : r)),
              )
            }
            onQuestion={(question) => {
              if (question.kind === "question")
                rememberWork({ status: "waiting", question: question.title });
              setTaskQuestion({
                ...question,
                resolve: (answer) => {
                  setTaskQuestion(null);
                  question.resolve(answer);
                },
              });
            }}
            onClarification={(answer) => {
              const answerIndex = messageCount.current;
              setMessages((m) => [...m, { role: "user", text: answer }]);
              const goal = answer;
              taskContext.current = goal;
              setTaskRuns((old) =>
                old.map((r) =>
                  r.id === run.id && r.snapshot
                    ? {
                        ...r,
                        snapshot: {
                          ...r.snapshot,
                          label: "Continued",
                          busy: false,
                        },
                      }
                    : r,
                ),
              );
              beginTask(goal, answerIndex);
            }}
            onProgress={(answer) => {
              publishPet("thinking", answer);
              if (preferences.voice !== "off" && isNative)
                void voice.speak(answer, preferences.volume, "curious");
            }}
            onResult={(answer) => {
              taskContext.current += `\nObserved result: ${answer}`;
              rememberWork({
                status: "completed",
                question: "",
                facts: [...workMemory.current.facts, answer],
              });
              setMood("happy");
              publishPet("happy", answer);
              add(answer);
            }}
          />
        ) : null}
      </div>
    );
  }
  return (
    <div className={preferences.reduced ? "shell reduced" : "shell"}>
      <aside inert={onboard || showApps}>
        <div className="brand">
          <Icon name="cat" /> Mivuneko
        </div>
        <nav>
          {tabs.map((t, i) => (
            <button
              key={t}
              className={tab === t ? "active" : ""}
              aria-current={tab === t ? "page" : undefined}
              onClick={() => setTab(t)}
            >
              <span>
                <Icon
                  name={
                    (
                      ["chat", "cat", "activity", "shield", "settings"] as const
                    )[i]
                  }
                />
              </span>
              {t}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-presence">
            <span className="sidebar-avatar">
              <CompanionPortrait />
            </span>
            <div>
              <strong>{name}</strong>
              <small>
                <span className="dot" />
                Here with you
              </small>
            </div>
          </div>
        </div>
      </aside>
      <main
        className={
          tab === "Conversations" ? "conversation-main" : "settings-main"
        }
        inert={onboard || showApps}
      >
        <header className={tab === "Conversations" ? "sr" : undefined}>
          <div>
            <h1>{tab}</h1>
            {tab !== "Conversations" && (
              <p>
                {tab === "Characters"
                  ? "Choose your companion."
                  : tab === "Settings"
                    ? "Make yourself at home."
                    : tab === "Activity"
                      ? "Your recent actions."
                      : "Choose what your companion can do."}
              </p>
            )}
          </div>
          <span className="status">
            <span className="dot" />{" "}
            {preferences.backend === "auto"
              ? "Gemini + OpenRouter"
              : preferences.backend === "gemini-only"
                ? "Gemini"
                : preferences.backend === "openrouter-only" ||
                    preferences.backend === "groq-only"
                  ? "OpenRouter"
                  : preferences.backend === "ollama"
                    ? "Local model"
                    : preferences.backend === "hermes"
                      ? "Hermes local"
                      : "Offline utilities"}{" "}
          </span>
        </header>
        {tab === "Conversations" ? (
          <div className="workspace">
            <section className="chat">
              <div className="chat-head">
                <div className="chat-head-identity">
                  <h2>
                    {name} <span className="dot" />
                  </h2>
                  {(busy || taskRunning) && (
                    <span
                      className={`header-skill-status ${taskRunning ? "is-skill" : ""}`}
                      role="status"
                    >
                      <span className="skill-pulse" aria-hidden="true" />
                      {taskRunning
                        ? "Using computer skill · Esc to exit"
                        : "Thinking…"}
                    </span>
                  )}
                </div>
                <div className="chat-head-tools">
                  <button
                    type="button"
                    className={`skydive-mode-pill ${preferences.automationMode === "guidance" ? "is-guidance" : "is-action"}`}
                    aria-label={
                      preferences.automationMode === "guidance"
                        ? "Guidance overlay mode active — switch to Action mode"
                        : "Action mode active — switch to Guidance overlay mode"
                    }
                    title={
                      preferences.automationMode === "guidance"
                        ? "Guidance overlay: highlights on screen without taking your mouse"
                        : "Action mode: controls apps, browser, files and terminal with safety gates"
                    }
                    onClick={() =>
                      updatePreferences({
                        automationMode:
                          preferences.automationMode === "guidance"
                            ? "action"
                            : "guidance",
                      })
                    }
                  >
                    <span className="skydive-mode-dot" aria-hidden="true" />
                    {preferences.automationMode === "guidance"
                      ? "Guidance"
                      : "Action"}
                  </button>
                  <details className="conversation-options">
                    <summary
                      aria-label="Conversation options"
                      title="Conversation options"
                    >
                      <Icon name="more" />
                    </summary>
                    <div className="conversation-options-panel">
                      <label>
                        Response style
                        <CustomSelect
                          aria-label="Companion mode"
                          value={mode}
                          onChange={(e) => setMode(e.target.value as Mode)}
                          disabled={!!pending || busy || voice.recording}
                        >
                          {["Chat", "Assist", "Creative", "Autonomous"].map(
                            (m) => (
                              <option key={m}>{m}</option>
                            ),
                          )}
                        </CustomSelect>
                      </label>
                      <label>
                        Voice mode
                        <CustomSelect
                          aria-label="Chat voice mode"
                          value={preferences.voice}
                          onChange={(e) =>
                            updatePreferences({
                              voice: e.target.value as typeof preferences.voice,
                            })
                          }
                        >
                          <option value="off">Text only</option>
                          <option value="push-to-talk">Push to talk</option>
                          <option value="open-mic">Open microphone</option>
                        </CustomSelect>
                      </label>
                      <label className="conversation-interruption">
                        <input
                          type="checkbox"
                          checked={preferences.bargeIn}
                          onChange={(e) =>
                            updatePreferences({ bargeIn: e.target.checked })
                          }
                        />
                        Interrupt when I speak
                      </label>
                      <small>
                        {preferences.rememberHistory
                          ? "History saved on this device"
                          : "History is not saved"}
                      </small>
                    </div>
                  </details>
                </div>
              </div>
              <div
                ref={messageList}
                className="messages"
                role="log"
                aria-live="polite"
              >
                {messages.map((m, i) => (
                  <div key={i} className="conversation-turn">
                    <div className={`message ${m.role}`}>
                      {m.role === "assistant" && (
                        <span className="message-portrait">
                          <CompanionPortrait />
                        </span>
                      )}
                      {m.role === "assistant" ? (
                        <Markdown text={m.text} />
                      ) : (
                        <p>{m.text}</p>
                      )}
                    </div>
                    {taskRuns.filter((run) => run.anchor === i).map(renderTask)}
                  </div>
                ))}
                {messages.length === 1 && !busy && (
                  <div
                    className="starter-grid"
                    role="group"
                    aria-label="Quick actions"
                  >
                    <button
                      type="button"
                      className="starter-card"
                      onClick={() =>
                        setScreenRequest(
                          "Help me understand what is on my screen.",
                        )
                      }
                    >
                      <Icon name="frame" />
                      <strong>Explain screen</strong>
                      <small>Inspect what you see right now</small>
                    </button>
                    <button
                      type="button"
                      className="starter-card is-amber"
                      onClick={() => {
                        updatePreferences({ automationMode: "guidance" });
                        setMode("Assist");
                        setInput(
                          "Guide me through what's on my screen using overlay highlights",
                        );
                      }}
                    >
                      <Icon name="sparkle" />
                      <strong>Game &amp; UI coach</strong>
                      <small>Amber callouts without stealing focus</small>
                    </button>
                    <button
                      type="button"
                      className="starter-card"
                      onClick={() => {
                        setMode("Assist");
                        setInput(
                          "Inspect my project folder and help me build a feature",
                        );
                      }}
                    >
                      <Icon name="pencil" />
                      <strong>Code in workspace</strong>
                      <small>Edit, run commands, and verify tests</small>
                    </button>
                    <button
                      type="button"
                      className="starter-card"
                      onClick={() => {
                        setMode("Assist");
                        setInput(
                          "Search the web and open the best page about ",
                        );
                      }}
                    >
                      <Icon name="search" />
                      <strong>Search &amp; open</strong>
                      <small>Find real pages and summarize clearly</small>
                    </button>
                  </div>
                )}
                {taskRuns
                  .filter(
                    (run) =>
                      run.anchor >= messages.length && messages.length === 0,
                  )
                  .map(renderTask)}
                {liveTranscript && !busy ? (
                  <div className="message user" aria-live="polite">
                    <small>YOU · listening</small>
                    <p>{liveTranscript}</p>
                  </div>
                ) : null}
                {busy && streaming ? (
                  <div className="message assistant">
                    <span className="message-portrait">
                      <CompanionPortrait />
                    </span>
                    <Markdown text={streaming} />
                  </div>
                ) : null}
                {busy && !streaming ? (
                  <p role="status" className="thinking-indicator">
                    <i />
                    <i />
                    <i />
                    <span>Thinking…</span>
                  </p>
                ) : null}
              </div>
              {error ? (
                <p className="error" role="alert">
                  {error}
                </p>
              ) : null}
              {taskQuestion && <QuestionPanel question={taskQuestion} />}
              {pending && (
                <QuestionPanel
                  question={{
                    kind: "permission",
                    title: `Open ${pending.app.name}?`,
                    description:
                      pending.app.location ||
                      "Open the requested app on this computer.",
                    resolve: (answer) => {
                      void resolve(answer === "allow");
                    },
                  }}
                />
              )}
              <div className="composer-row">
                {(preferences.backend === "offline" ||
                  modelCaps.vision ||
                  modelCaps.files ||
                  modelCaps.tools) && (
                  <button
                    type="button"
                    className="composer-add"
                    aria-label="Apps"
                    title="Open an app"
                    disabled={busy || !!pending || voice.recording}
                    onClick={() => setShowApps(true)}
                  >
                    <Icon name="plus" />
                  </button>
                )}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (
                      !input.trim() &&
                      openMicActive &&
                      openMic.phase === "hearing"
                    )
                      openMic.finish();
                    else void send();
                  }}
                >
                  <label className="sr" htmlFor="message">
                    Message Mivuneko
                  </label>
                  <textarea
                    id="message"
                    maxLength={4000}
                    placeholder={`Message ${name}…`}
                    value={input}
                    onChange={(e) => {
                      setInput(e.target.value);
                      e.target.style.height = "auto";
                      e.target.style.height = `${Math.min(140, Math.max(40, e.target.scrollHeight))}px`;
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        if (
                          !input.trim() &&
                          openMicActive &&
                          openMic.phase === "hearing"
                        )
                          openMic.finish();
                        else void send();
                      }
                    }}
                  />
                  <div className="composer-actions">
                    <small className="composer-status sr" role="status">
                      {openMicActive && openMic.working
                        ? "transcribing locally"
                        : openMicActive && !busy && !voice.speaking
                          ? "open mic on"
                          : voice.recording
                            ? "microphone recording"
                            : voice.preparing
                              ? "preparing voice…"
                              : voice.speaking
                                ? "speaking"
                                : ""}
                    </small>
                    {preferences.voice === "open-mic" && (
                      <MicButton
                        compact
                        active={openMicActive}
                        phase={openMic.phase}
                        waiting={busy || !!pending}
                        speaking={voice.speaking}
                        disabled={!isNative}
                        onClick={() => {
                          setError("");
                          setOpenMicActive((active) => !active);
                        }}
                      />
                    )}
                    {preferences.voice !== "open-mic" && (
                      <button
                        type="button"
                        aria-label={
                          voice.recording ? "Finish recording" : "Record"
                        }
                        title={
                          !isNative
                            ? "Recording requires the native app"
                            : busy || pending
                              ? "Wait for the current request"
                              : "Record your voice"
                        }
                        disabled={!isNative || busy}
                        onClick={() =>
                          voice.recording
                            ? voice.finishRecording()
                            : void voice.record()
                        }
                      >
                        <Icon name="mic" />
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label="Stop"
                      title="Interrupt response"
                      disabled={
                        !busy &&
                        !voice.speaking &&
                        !voice.preparing &&
                        !voice.recording &&
                        !taskRunning &&
                        !taskQuestion &&
                        !pending
                      }
                      onClick={() =>
                        void (pending || taskRunning || taskQuestion
                          ? stop()
                          : interrupt())
                      }
                    >
                      <Icon name="stop" />
                    </button>
                    <button
                      className="primary"
                      aria-label="Send"
                      title={
                        openMicActive &&
                        openMic.phase === "hearing" &&
                        !input.trim()
                          ? "Finish speaking"
                          : "Send message"
                      }
                      disabled={
                        busy ||
                        !!pending ||
                        (!input.trim() &&
                          !(openMicActive && openMic.phase === "hearing")) ||
                        !historyReady ||
                        voice.recording
                      }
                    >
                      <Icon name="send" />
                    </button>
                  </div>
                </form>
              </div>
            </section>
          </div>
        ) : tab === "Characters" ? (
          <CharacterStudio
            onOpenGuide={() => setTab("Character guide")}
            onOpenVoice={() => {
              openSettingsCategory("Voice & input");
              setTab("Settings");
            }}
          />
        ) : tab === "Character guide" ? (
          <CharacterGuide onBack={() => setTab("Characters")} />
        ) : (
          <section className="page">
            <h2>
              {tab === "Activity"
                ? "Activity log"
                : tab === "Permissions"
                  ? "Access and approvals"
                  : "Your preferences"}
            </h2>
            {tab === "Activity" ? (
              <ActivityView entries={logs} onClear={() => setLogs([])} />
            ) : tab === "Permissions" ? (
              <>
                <p>
                  Choose how recognized application launches are handled in
                  Assist and Autonomous modes.
                </p>
                <label className="setting">
                  App launching{" "}
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={async (e) => {
                      setEnabled(e.target.checked);
                      await stop();
                    }}
                  />
                </label>
                <label className="setting">
                  Approval mode
                  <CustomSelect
                    aria-label="Approval mode"
                    value={preferences.approvalMode}
                    disabled={busy || !!pending}
                    onChange={(e) =>
                      updatePreferences({
                        approvalMode: e.target
                          .value as typeof preferences.approvalMode,
                      })
                    }
                  >
                    <option value="ask">Approve each request</option>
                    <option value="auto">
                      Automatically approve app launches
                    </option>
                    <option value="deny">Deny app launches</option>
                  </CustomSelect>
                </label>
                <p>
                  Automatic approval opens recognized installed apps without
                  asking. Shell commands and arbitrary paths remain unavailable.
                </p>
                <label className="setting">
                  Computer tasks
                  <CustomSelect
                    aria-label="Computer task approval"
                    value={preferences.computerApproval}
                    onChange={(e) =>
                      updatePreferences({
                        computerApproval: e.target.value as
                          "automatic" | "review",
                      })
                    }
                  >
                    <option value="automatic">
                      Complete routine steps automatically
                    </option>
                    <option value="review">Review every step</option>
                  </CustomSelect>
                </label>
                <label className="setting">
                  Action reviewer
                  <CustomSelect
                    aria-label="Action reviewer"
                    value={preferences.actionReview}
                    onChange={(e) =>
                      updatePreferences({
                        actionReview: e.target.value as "auto" | "bypass",
                      })
                    }
                  >
                    <option value="auto">Automatically review actions</option>
                    <option value="bypass">Bypass non-terminal review</option>
                  </CustomSelect>
                </label>
                <p>
                  Computer tasks prefer background controls. Visible mouse and
                  keyboard control is used only when you enable it for a task.
                  Closing windows and recycling files still pause for review.
                </p>
                <p>
                  Microphone access starts when you use Record or Start open mic
                  in the native app with system permission. Computer tasks can
                  inspect the chosen app and edit files inside the workspace you
                  select.
                </p>
                <button
                  onClick={async () => {
                    setEnabled(false);
                    await stop();
                  }}
                >
                  Revoke all pending approvals
                </button>
              </>
            ) : (
              <>
                <SettingsHome
                  footer={
                    <div className="settings-footer">
                      {" "}
                      <button
                        type="button"
                        onClick={() => setTab("Characters")}
                      >
                        Open character studio
                      </button>
                      <button
                        onClick={() => {
                          window.dispatchEvent(
                            new Event("mivuneko-computer-stop"),
                          );
                          controller.current?.abort();
                          activeRun.current = 0;
                          setComputerTask(null);
                          setTaskRunning(false);
                          setTaskQuestion(null);
                          setTaskRuns([]);
                          taskContext.current = "";
                          workMemory.current = workContext();
                          setMessages([]);
                          void clearHistory().catch((e) => setError(String(e)));
                          setLogs([]);
                          void stop();
                        }}
                      >
                        Delete session history
                      </button>
                    </div>
                  }
                />
              </>
            )}
          </section>
        )}
        {taskRuns
          .filter((run) => run.id === activeRun.current)
          .map(renderTaskEngine)}
      </main>
      <SpeechDownloadDock />
      {screenRequest && (
        <ScreenAssistant
          prompt={screenRequest}
          onClose={() => setScreenRequest(null)}
          onAnswer={(answer) => {
            add(answer, false);
            setScreenRequest(null);
            setMood("happy");
            if (preferences.voice !== "off" && isNative)
              void voice.speak(
                speakable({ text: answer }),
                preferences.volume,
                "curious",
              );
          }}
        />
      )}

      {showApps ? (
        <InstalledApps
          onClose={() => setShowApps(false)}
          onRequest={(app) => void requestApp(app)}
        />
      ) : null}
    </div>
  );
}
