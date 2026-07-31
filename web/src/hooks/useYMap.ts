import { useSyncExternalStore } from "react";
import type * as Y from "yjs";

export function useYMap<T>(map: Y.Map<T>): Map<string, T> {
  return useSyncExternalStore(
    (callback) => {
      map.observe(callback);
      return () => map.unobserve(callback);
    },
    () => new Map(map.entries()),
    () => new Map(map.entries()),
  );
}

export function useYMapValue<T>(map: Y.Map<T>, key: string): T | undefined {
  const entries = useYMap(map);
  return entries.get(key);
}
