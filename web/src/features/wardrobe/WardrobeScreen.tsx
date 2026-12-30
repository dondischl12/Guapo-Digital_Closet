import { KindFilter } from "../shared/KindFilter";
import { itemKind, kindKeys, type UpperKind } from "../../core/looks/layering";
import { slotCategory } from "../../core/flat-lay/outfit-slot";
import { upperKinds } from "../../core/looks/layering";
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { CircleX, ListFilter, Plus, Search } from "lucide-react";
import { applyClosetQuery, closetSummary, isFiltering, makeClosetQuery, todayIn } from "../../core";
import type { ClosetQuery, ClosetSummary, Item } from "../../core";
import { useAccount } from "../../app/AccountContext";
import type { LoadPhase } from "../../data/closetStore";
import { useStore } from "../../data/store";
import { Button } from "../../ui/Button";
import { Spinner } from "../../ui/Spinner";
import { AccentDot, EditorialTitle, Kicker, Lede } from "../../ui/Text";
import { AddPieceFlow } from "../add/AddPieceFlow";
import { FilterSheet } from "./FilterSheet";
import { cardElementId, ItemCard } from "./ItemCard";
import { ItemDetail } from "./ItemDetail";
import { leaveItemPage, useItemRoute } from "./useItemRoute";
import {
    categoryOptions,
    isDefaultView,
    piecesLabel,
    viewSummary,
    type CategoryOption,
} from "./wardrobe";
import styles from "./WardrobeScreen.module.css";

/** Where the grid was when a piece's page opened, to come back to. */
interface GridPlace {
    readonly itemId: string;
    readonly scrollY: number;
}

/**
 * Your whole closet: what you own, what you wear, and what's been waiting.
 * A piece's page opens over the grid (#/wardrobe/<id>) and Back returns to
 * the same place in it. A port of the iOS WardrobeView.
 */
export function WardrobeScreen() {
    const { closet, timeZone } = useAccount();
    const { items, stats, phase } = useStore(closet);
    const openItemId = useItemRoute();
    const [query, setQuery] = useState<ClosetQuery>(makeClosetQuery);
    const [adding, setAdding] = useState(false);
    const [choosingView, setChoosingView] = useState(false);
    const gridPlace = useRef<GridPlace | null>(null);

    const today = todayIn(timeZone);
    const summary = closetSummary(items, stats, today, timeZone);
    const [kind, setKind] = useState<UpperKind>();
    const present = new Set(items.map(itemKind));
    const kinds = kindKeys.filter(
        (k) => slotCategory(upperKinds[k].slot) === query.category && present.has(k),
    );
    const active = kind && kinds.length > 1 && kinds.includes(kind) ? kind : undefined;
    const visible = applyClosetQuery(query, items, stats, today, timeZone).filter(
        (i) => !active || itemKind(i) === active,
    );

    // Opening a piece starts at its top; closing it returns to the card
    // that opened it, scrolled where the grid was.
    useLayoutEffect(() => {
        if (openItemId !== null) {
            window.scrollTo({ top: 0 });
            return;
        }
        const place = gridPlace.current;
        gridPlace.current = null;
        if (!place) return;
        window.scrollTo({ top: place.scrollY });
        document.getElementById(cardElementId(place.itemId))?.focus({ preventScroll: true });
    }, [openItemId]);

    const openPiece = (item: Item) => {
        gridPlace.current = { itemId: item.id, scrollY: window.scrollY };
    };

    const closePiece = () => {
        leaveItemPage(gridPlace.current !== null);
    };

    const openAdd = () => {
        setAdding(true);
    };

    const refresh = () => {
        void closet.refresh();
    };

    const narrowed = items.length > 0 && (isFiltering(query) || !isDefaultView(query));

    return (
        <>
            <div className={styles.screen} hidden={openItemId !== null}>
                <Header
                    summary={summary}
                    problem={
                        phase.kind === "failed" && items.length > 0 ? phase.error.message : null
                    }
                    onAdd={openAdd}
                    onRetry={refresh}
                />

                {items.length > 0 ? (
                    <Controls
                        query={query}
                        options={categoryOptions(items)}
                        onChange={(next) => {
                            if (next.category !== query.category) setKind(undefined);
                            setQuery(next);
                        }}
                        onChooseView={() => {
                            setChoosingView(true);
                        }}
                    />
                ) : null}

                <KindFilter kinds={kinds} value={active} select={setKind} />
                {items.length === 0 ? (
                    <EmptyCloset phase={phase} onAdd={openAdd} onRetry={refresh} />
                ) : visible.length === 0 ? (
                    <div className={styles.noMatch}>
                        <h2 className={styles.noMatchTitle}>Nothing matches.</h2>
                        <Button
                            variant="quiet"
                            className={styles.inlineAction}
                            onClick={() => {
                                setQuery(makeClosetQuery({ sort: query.sort }));
                            }}
                        >
                            Clear filters
                        </Button>
                    </div>
                ) : (
                    <ul className={styles.grid} aria-label="Your pieces">
                        {visible.map((item) => (
                            <li key={item.id} className={styles.cell}>
                                <ItemCard
                                    item={item}
                                    stats={stats.get(item.id)}
                                    today={today}
                                    timeZone={timeZone}
                                    onOpen={openPiece}
                                />
                            </li>
                        ))}
                    </ul>
                )}

                {/* Says how many pieces a search or filter leaves, as it changes. */}
                <p className="sr-only" aria-live="polite">
                    {narrowed
                        ? visible.length === 0
                            ? "No pieces match."
                            : `${piecesLabel(visible.length)} shown.`
                        : ""}
                </p>
            </div>

            {openItemId !== null ? <ItemDetail itemId={openItemId} onBack={closePiece} /> : null}

            <FilterSheet
                open={choosingView}
                query={query}
                onChange={setQuery}
                onClose={() => {
                    setChoosingView(false);
                }}
            />
            <AddPieceFlow
                open={adding}
                onClose={() => {
                    setAdding(false);
                }}
            />
        </>
    );
}

// MARK: Header

function Header({
    summary,
    problem,
    onAdd,
    onRetry,
}: {
    readonly summary: ClosetSummary;
    /** Why the closet on screen may be out of date. */
    readonly problem: string | null;
    readonly onAdd: () => void;
    readonly onRetry: () => void;
}) {
    return (
        <header className={styles.header}>
            <div className={styles.titleRow}>
                <div className={styles.titleBlock}>
                    <Kicker>{piecesLabel(summary.pieceCount)}</Kicker>
                    <EditorialTitle lead="Your " emphasis="wardrobe" />
                </div>
                <Button variant="circleInk" icon={Plus} aria-label="Add a piece" onClick={onAdd} />
            </div>

            {summary.pieceCount > 0 ? (
                <ul className={styles.stats} aria-label="Your closet in numbers">
                    <Stat value={summary.wornThisMonth} label="worn this month" />
                    <Stat value={summary.waitingTheirTurn} label="waiting their turn" />
                    <Stat value={summary.inTheWash} label="in the wash" />
                </ul>
            ) : null}

            {problem ? (
                <div className={styles.stale}>
                    <p className={styles.staleText}>
                        <AccentDot />
                        <span>Showing your saved closet. {problem}</span>
                    </p>
                    <Button variant="quiet" className={styles.inlineAction} onClick={onRetry}>
                        Try again
                    </Button>
                </div>
            ) : null}
        </header>
    );
}

function Stat({ value, label }: { readonly value: number; readonly label: string }) {
    return (
        <li className={styles.stat}>
            <span className={styles.statValue}>{value}</span>{" "}
            <span className={styles.statLabel}>{label}</span>
        </li>
    );
}

// MARK: Search, sort, filter

function Controls({
    query,
    options,
    onChange,
    onChooseView,
}: {
    readonly query: ClosetQuery;
    readonly options: readonly CategoryOption[];
    readonly onChange: (query: ClosetQuery) => void;
    readonly onChooseView: () => void;
}) {
    const input = useRef<HTMLInputElement>(null);
    const summary = viewSummary(query);
    return (
        <div className={styles.controls}>
            <div className={styles.searchRow}>
                <div className={styles.search} role="search">
                    <Search className={styles.searchIcon} strokeWidth={1.8} aria-hidden />
                    <input
                        ref={input}
                        type="search"
                        className={styles.searchInput}
                        value={query.searchText}
                        placeholder="Search name, color, brand"
                        aria-label="Search your wardrobe"
                        autoComplete="off"
                        autoCorrect="off"
                        spellCheck={false}
                        enterKeyHint="search"
                        onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
                            if (event.key === "Enter") event.currentTarget.blur();
                        }}
                        onChange={(event) => {
                            onChange({ ...query, searchText: event.target.value });
                        }}
                    />
                    {query.searchText !== "" ? (
                        <button
                            type="button"
                            className={styles.clearSearch}
                            aria-label="Clear search"
                            onClick={() => {
                                onChange({ ...query, searchText: "" });
                                input.current?.focus();
                            }}
                        >
                            <CircleX strokeWidth={1.8} aria-hidden />
                        </button>
                    ) : null}
                </div>
                <Button
                    variant="circleSmall"
                    icon={ListFilter}
                    className={styles.viewButton}
                    data-active={summary !== null}
                    aria-haspopup="dialog"
                    aria-label={summary ? `Sort and filter: ${summary}` : "Sort and filter"}
                    onClick={onChooseView}
                />
            </div>

            <div className={styles.tabs} role="group" aria-label="Category">
                {options.map((option) => (
                    <button
                        key={option.value ?? "all"}
                        type="button"
                        className={styles.tab}
                        aria-pressed={query.category === option.value}
                        onClick={() => {
                            onChange({ ...query, category: option.value });
                        }}
                    >
                        {option.title}
                    </button>
                ))}
            </div>
        </div>
    );
}

// MARK: Empty and loading

function EmptyCloset({
    phase,
    onAdd,
    onRetry,
}: {
    readonly phase: LoadPhase;
    readonly onAdd: () => void;
    readonly onRetry: () => void;
}) {
    switch (phase.kind) {
        case "idle":
        case "loading":
            return (
                <div className={styles.loading}>
                    <Spinner label="Loading your closet" />
                </div>
            );
        case "failed":
            return (
                <div className={styles.empty} role="alert">
                    <p>{phase.error.message}</p>
                    <div>
                        <Button variant="outline" onClick={onRetry}>
                            Try again
                        </Button>
                    </div>
                </div>
            );
        case "loaded":
            return (
                <div className={styles.empty}>
                    <Lede>
                        Nothing here yet. Start with what you wear most: photograph it flat or on a
                        hanger, in good light.
                    </Lede>
                    <Button block onClick={onAdd}>
                        Photograph your first piece
                    </Button>
                </div>
            );
    }
}
