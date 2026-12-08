import { useEffect, useMemo, useState } from "react";
import { PersonStanding, Shirt, Sun } from "lucide-react";
import { FitScreen } from "../features/fit/FitScreen";
import { TodayScreen } from "../features/today/TodayScreen";
import { WardrobeScreen } from "../features/wardrobe/WardrobeScreen";
import { TabBar, type TabItem } from "../ui/TabBar";
import { useAccount } from "./AccountContext";
import { NavigationContext } from "./navigation";
import { useHashTab, type Tab } from "./useHashTab";
import styles from "./Shell.module.css";

const TAB_ITEMS: readonly TabItem<Tab>[] = [
    { id: "today", title: "Today", icon: Sun },
    { id: "wardrobe", title: "Wardrobe", icon: Shirt },
    { id: "fit", title: "Fit", icon: PersonStanding },
];

/** The signed-in site: one screen per tab over the floating tab bar. */
export function Shell({ onSignOut }: { readonly onSignOut: () => Promise<void> }) {
    const account = useAccount();
    const [tab, setTab] = useHashTab();
    const navigation = useMemo(() => ({ go: setTab }), [setTab]);
    const [visited, setVisited] = useState<ReadonlySet<Tab>>(() => new Set([tab]));
    if (!visited.has(tab)) setVisited(new Set([...visited, tab]));

    // Coming back to the page: a new day gets new looks, and the closet catches
    // up with changes made on another device.
    useEffect(() => {
        let hiddenAt = 0;
        const onVisibility = () => {
            if (document.visibilityState === "hidden") {
                hiddenAt = Date.now();
                return;
            }
            account.today.checkForNewDay();
            if (Date.now() - hiddenAt > 60_000) {
                void account.closet.refresh();
                void account.weather.refresh();
            }
        };
        document.addEventListener("visibilitychange", onVisibility);
        return () => {
            document.removeEventListener("visibilitychange", onVisibility);
        };
    }, [account]);

    return (
        <NavigationContext.Provider value={navigation}>
            <div className={styles.shell}>
                <main className={styles.main}>
                    {tab === "today" ? <TodayScreen /> : null}
                    {/* Kept once visited, so unsaved fit notes and Wardrobe's search survive a tab switch. */}
                    {visited.has("wardrobe") ? (
                        <div hidden={tab !== "wardrobe"}>
                            <WardrobeScreen />
                        </div>
                    ) : null}
                    {visited.has("fit") ? (
                        <div hidden={tab !== "fit"}>
                            <FitScreen onSignOut={onSignOut} />
                        </div>
                    ) : null}
                </main>
                <TabBar tabs={TAB_ITEMS} selected={tab} onSelect={setTab} />
            </div>
        </NavigationContext.Provider>
    );
}
