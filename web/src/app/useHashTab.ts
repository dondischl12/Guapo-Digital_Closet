import { useCallback, useEffect, useState } from "react";

export const TABS = ["today", "wardrobe", "fit"] as const;
export type Tab = (typeof TABS)[number];

function read(): Tab {
  const name = window.location.hash.replace(/^#\/?/, "").split("/")[0];
  return (TABS as readonly string[]).includes(name ?? "") ? (name as Tab) : "today";
}

/**
 * The tab lives in the URL hash (#/wardrobe), so Back works, a reload stays
 * put, and GitHub Pages never needs to know about routes.
 */
export function useHashTab(): [Tab, (tab: Tab) => void] {
  const [tab, setTab] = useState<Tab>(read);

  useEffect(() => {
    const onChange = () => {
      setTab(read());
    };
    window.addEventListener("hashchange", onChange);
    return () => {
      window.removeEventListener("hashchange", onChange);
    };
  }, []);

  const select = useCallback((next: Tab) => {
    // Also from a page inside the tab (#/wardrobe/<id>): the tab's own screen.
    if (window.location.hash !== `#/${next}`) window.location.hash = `/${next}`;
    setTab(next);
    window.scrollTo({ top: 0 });
  }, []);

  return [tab, select];
}
