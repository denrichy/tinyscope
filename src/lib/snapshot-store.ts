import type { TinyScopeSnapshot } from "./types";

let cachedSnapshot: TinyScopeSnapshot | null = null;

export function getCachedSnapshot(): TinyScopeSnapshot | null {
  return cachedSnapshot;
}

export function setCachedSnapshot(snapshot: TinyScopeSnapshot): void {
  cachedSnapshot = snapshot;
}
