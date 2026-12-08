import { useSyncExternalStore } from "react";
import { itemIdFromHash, WARDROBE_HASH } from "./wardrobe";

function subscribe(onChange: () => void): () => void {
  window.addEventListener("hashchange", onChange);
  return () => {
    window.removeEventListener("hashchange", onChange);
  };
}

function snapshot(): string | null {
  return itemIdFromHash(window.location.hash);
}

/** The piece whose page is open (#/wardrobe/<id>), or null on the grid. */
export function useItemRoute(): string | null {
  return useSyncExternalStore(subscribe, snapshot, () => null);
}

/**
 * Back to the grid. A page opened from the grid pops its own history entry,
 * so the browser's Back and Forward stay in step; one opened from a link or
 * a reload is replaced instead, so Back never lands on it again.
 */
export function leaveItemPage(openedFromGrid: boolean): void {
  if (openedFromGrid) window.history.back();
  else window.location.replace(WARDROBE_HASH);
}
