import { useSyncExternalStore } from "react";

/**
 * A tiny observable state holder for useSyncExternalStore. State is an
 * immutable snapshot: every change replaces it, so React re-renders exactly
 * the components that read the store.
 */
export class Store<State> {
  private readonly listeners = new Set<() => void>();

  constructor(protected state: State) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): State => this.state;

  protected setState(next: State | ((current: State) => State)): void {
    const value =
      typeof next === "function" ? (next as (current: State) => State)(this.state) : next;
    if (Object.is(value, this.state)) return;
    this.state = value;
    for (const listener of this.listeners) listener();
  }
}

export function useStore<State>(store: Store<State>): State {
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}
