import { useEffect, useId, useRef, useState } from "react";
import { Check, CircleX, LocateFixed, Search } from "lucide-react";
import { placeId, placeLabel } from "../../core";
import type { Place } from "../../core";
import { useAccount } from "../../app/AccountContext";
import { useStore } from "../../data/store";
import { Button } from "../../ui/Button";
import { Sheet } from "../../ui/Sheet";
import { Spinner } from "../../ui/Spinner";
import { EditorialTitle, Kicker } from "../../ui/Text";
import styles from "./PlaceSheet.module.css";

/** A pause in typing this long starts a search. */
const DEBOUNCE_MS = 350;
const MIN_QUERY_LENGTH = 2;

const LOCATION_OFF =
    "Location is off for this site. Allow it in your browser's settings, or search for a city below.";

/** The last search, and the words it was for. */
interface PlaceSearch {
    readonly status: "idle" | "searching" | "done" | "failed";
    readonly query: string;
    readonly results: readonly Place[];
}

type ShownSearch =
    | { readonly status: "tooShort" | "failed" | "empty" }
    | { readonly status: "searching" | "showing"; readonly results: readonly Place[] };

/**
 * What the list shows for the words in the field. While a newer search is
 * on its way the last results stay up, so the list doesn't blink.
 */
function shownSearch(search: PlaceSearch, query: string): ShownSearch {
    if (query.length < MIN_QUERY_LENGTH) return { status: "tooShort" };
    const answered = search.query === query;
    if (answered && search.status === "failed") return { status: "failed" };
    if (answered && search.status === "done" && search.results.length === 0) {
        return { status: "empty" };
    }
    return {
        status: search.status === "searching" ? "searching" : "showing",
        results: search.status === "failed" ? [] : search.results,
    };
}

/** For screen readers, once the answer for these words is in. */
function searchAnnouncement(search: PlaceSearch, query: string): string {
    if (query.length < MIN_QUERY_LENGTH || search.query !== query) return "";
    switch (search.status) {
        case "done":
            if (search.results.length === 0) return "No places found.";
            return search.results.length === 1 ? "1 place." : `${search.results.length} places.`;
        case "failed":
            return "Couldn't search right now.";
        case "idle":
        case "searching":
            return "";
    }
}

/**
 * Where the forecast is for: your approximate location, or a city you pick
 * (for when location is off, or you're dressing for somewhere else). A new
 * place restyles the day. A port of the iOS WeatherPlaceSheet.
 */
export function PlaceSheet({
    open,
    onClose,
}: {
    readonly open: boolean;
    readonly onClose: () => void;
}) {
    const titleId = useId();
    return (
        <Sheet open={open} onClose={onClose} labelledBy={titleId}>
            <PlacePicker titleId={titleId} onClose={onClose} />
        </Sheet>
    );
}

function PlacePicker({
    titleId,
    onClose,
}: {
    readonly titleId: string;
    readonly onClose: () => void;
}) {
    const { weather, today, isDemo } = useAccount();
    const state = useStore(weather);
    const ids = useId();
    const inputId = `${ids}-search`;
    const input = useRef<HTMLInputElement>(null);
    const [query, setQuery] = useState("");
    const [attempt, setAttempt] = useState(0);
    const [search, setSearch] = useState<PlaceSearch>({ status: "idle", query: "", results: [] });
    // "here", or the id of the place being fetched.
    const [pending, setPending] = useState<string | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const mounted = useRef(false);

    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);

    const trimmed = query.trim();
    const searchable = trimmed.length >= MIN_QUERY_LENGTH;
    const shown = shownSearch(search, trimmed);

    // Debounced: waits for a pause in typing, and a newer query drops this one.
    useEffect(() => {
        if (!searchable) return;
        let current = true;
        const timer = window.setTimeout(() => {
            setSearch((previous) => ({ ...previous, status: "searching" }));
            weather.search(trimmed).then(
                (results) => {
                    if (current) setSearch({ status: "done", query: trimmed, results });
                },
                () => {
                    if (current) setSearch({ status: "failed", query: trimmed, results: [] });
                },
            );
        }, DEBOUNCE_MS);
        return () => {
            current = false;
            window.clearTimeout(timer);
        };
    }, [searchable, trimmed, attempt, weather]);

    /** Once the forecast is in, the day is restyled for it and the sheet closes. */
    const settle = (failure: string) => {
        const { status } = weather.getSnapshot();
        if (status === "ready") {
            today.restyle();
            if (mounted.current) onClose();
            return;
        }
        if (!mounted.current) return;
        setPending(null);
        setProblem(status === "needsPlace" ? LOCATION_OFF : failure);
    };

    async function locate() {
        if (pending !== null) return;
        setPending("here");
        setProblem(null);
        await weather.useCurrentLocation().catch(() => undefined);
        settle(
            "Couldn't get the forecast for where you are. Check your connection, or pick a city below.",
        );
    }

    async function choose(place: Place) {
        if (pending !== null) return;
        setPending(placeId(place));
        setProblem(null);
        await weather.choose(place).catch(() => undefined);
        settle(
            `Couldn't get the forecast for ${place.name}. Check your connection, or pick another place.`,
        );
    }

    const current = state.source.kind === "place" ? state.source.place : null;
    const here = isDemo ? "sample weather, for the demo" : "your location";
    const now = current ? placeLabel(current) : state.forecast ? here : null;
    const canLocate = "geolocation" in navigator;

    return (
        <div className={styles.content}>
            <header className={styles.header}>
                <Kicker>Weather</Kicker>
                <EditorialTitle
                    id={titleId}
                    as="h2"
                    lead="Dressing for "
                    emphasis="where?"
                    size={32}
                />
                <p className={styles.small}>
                    The forecast shapes every look: layers, fabrics, and shoes that can take rain.
                </p>
                {now ? <p className={styles.now}>Now: {now}</p> : null}
            </header>

            {canLocate ? (
                <Button
                    variant="outline"
                    block
                    icon={pending === "here" ? undefined : LocateFixed}
                    aria-busy={pending === "here" || undefined}
                    onClick={() => void locate()}
                >
                    {pending === "here" ? (
                        <>
                            <Spinner />
                            Finding you…
                        </>
                    ) : (
                        "Use my location"
                    )}
                </Button>
            ) : null}

            {problem ? (
                <p className={styles.problem} role="alert">
                    {problem}
                </p>
            ) : null}

            <form
                role="search"
                className={styles.search}
                onSubmit={(event) => {
                    // Return closes the phone's keyboard so the results show.
                    event.preventDefault();
                    input.current?.blur();
                }}
            >
                <label htmlFor={inputId} className="sr-only">
                    Search for a city
                </label>
                <div className={styles.field}>
                    <Search className={styles.fieldIcon} strokeWidth={1.8} aria-hidden />
                    <input
                        ref={input}
                        id={inputId}
                        className={styles.input}
                        type="search"
                        placeholder="Search for a city"
                        autoComplete="off"
                        autoCapitalize="words"
                        autoCorrect="off"
                        spellCheck={false}
                        enterKeyHint="search"
                        value={query}
                        onChange={(event) => {
                            setQuery(event.target.value);
                        }}
                    />
                    {shown.status === "searching" ? (
                        <span className={styles.fieldSpinner}>
                            <Spinner />
                        </span>
                    ) : query !== "" ? (
                        <button
                            type="button"
                            className={styles.clear}
                            aria-label="Clear search"
                            onClick={() => {
                                setQuery("");
                                input.current?.focus();
                            }}
                        >
                            <CircleX strokeWidth={1.8} aria-hidden />
                        </button>
                    ) : null}
                </div>
            </form>

            {shown.status === "failed" ? (
                <div className={styles.searchProblem}>
                    <p className={styles.small}>
                        Couldn&apos;t search right now. Check your connection and try again.
                    </p>
                    <Button
                        variant="quiet"
                        onClick={() => {
                            setAttempt((count) => count + 1);
                        }}
                    >
                        Try again
                    </Button>
                </div>
            ) : shown.status === "empty" ? (
                <p className={styles.small}>
                    No places called “{trimmed}”. Check the spelling, or try a nearby city.
                </p>
            ) : (shown.status === "showing" || shown.status === "searching") &&
              shown.results.length > 0 ? (
                <ul className={styles.list} aria-label="Places">
                    {shown.results.map((place) => {
                        const id = placeId(place);
                        const isCurrent = current !== null && placeId(current) === id;
                        const detail = place.region ?? place.country;
                        return (
                            <li key={id}>
                                <button
                                    type="button"
                                    className={styles.place}
                                    aria-label={placeLabel(place)}
                                    aria-current={isCurrent || undefined}
                                    aria-busy={pending === id || undefined}
                                    onClick={() => void choose(place)}
                                >
                                    <span className={styles.placeText}>
                                        <span className={styles.placeName}>{place.name}</span>
                                        {detail ? (
                                            <span className={styles.placeDetail}>{detail}</span>
                                        ) : null}
                                    </span>
                                    {pending === id ? (
                                        <Spinner />
                                    ) : isCurrent ? (
                                        <Check
                                            className={styles.placeCheck}
                                            strokeWidth={1.8}
                                            aria-hidden
                                        />
                                    ) : null}
                                </button>
                            </li>
                        );
                    })}
                </ul>
            ) : null}

            <p className="sr-only" role="status">
                {searchAnnouncement(search, trimmed)}
            </p>
        </div>
    );
}
