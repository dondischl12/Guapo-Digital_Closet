import type { LucideIcon } from "lucide-react";
import styles from "./TabBar.module.css";

export interface TabItem<Id extends string> {
    readonly id: Id;
    readonly title: string;
    readonly icon: LucideIcon;
}

/** The floating glass capsule: the active tab is an ink pill with its name. */
export function TabBar<Id extends string>({
    tabs,
    selected,
    onSelect,
}: {
    readonly tabs: readonly TabItem<Id>[];
    readonly selected: Id;
    readonly onSelect: (id: Id) => void;
}) {
    return (
        <nav className={styles.bar} aria-label="Guapo">
            {tabs.map(({ id, title, icon: Icon }) => {
                const active = id === selected;
                return (
                    <button
                        key={id}
                        type="button"
                        className={styles.tab}
                        aria-current={active ? "page" : undefined}
                        aria-label={title}
                        onClick={() => {
                            onSelect(id);
                        }}
                    >
                        <Icon className={styles.icon} strokeWidth={1.6} aria-hidden />
                        {active ? <span aria-hidden>{title}</span> : null}
                    </button>
                );
            })}
        </nav>
    );
}
