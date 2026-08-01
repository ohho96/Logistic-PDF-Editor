import { useSyncExternalStore } from "react";

function subscribe(onChange: () => void): () => void {
  const mq = window.matchMedia("(max-width: 768px)");
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

function getSnapshot(): boolean {
  return window.matchMedia("(max-width: 768px)").matches;
}

export function useIsMobile(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}
