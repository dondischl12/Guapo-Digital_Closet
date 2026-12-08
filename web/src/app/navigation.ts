import { createContext, useContext } from "react";
import type { Tab } from "./useHashTab";

export interface Navigation {
  readonly go: (tab: Tab) => void;
}

export const NavigationContext = createContext<Navigation>({
  go: () => undefined,
});

/** Moves between tabs: "Build a look around this" jumps from Wardrobe to Today. */
export function useNavigation(): Navigation {
  return useContext(NavigationContext);
}
