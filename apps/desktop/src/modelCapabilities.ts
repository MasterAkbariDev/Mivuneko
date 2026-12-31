import { useSyncExternalStore } from "react";

export interface ModelCaps {
  vision: boolean;
  files: boolean;
  tools: boolean;
  thinking: boolean;
  contextLength?: number;
  label?: string;
}

// Defaults conservatively to true when offline/unknown so built-in utilities keep working.
let current: ModelCaps = {
  vision: true,
  files: true,
  tools: true,
  thinking: false,
};

const listeners = new Set<() => void>();

export function setActiveModelCaps(caps: ModelCaps) {
  current = caps;
  listeners.forEach((fn) => fn());
}

export function useActiveModelCaps(): ModelCaps {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    () => current,
  );
}
