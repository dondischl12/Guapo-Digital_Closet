import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronDown, Images, Plus, Quote, Shuffle, X } from "lucide-react";
import {
    MAX_REQUEST_LENGTH,
    occasionImpliesComfort,
    occasionLabel,
    OCCASIONS,
    STAGE_ASPECT_RATIO,
    wantsComfort,
} from "../../core";
import type { Item, OutfitSlot, WeatherBrief } from "../../core";
import { useAccount } from "../../app/AccountContext";
import { relaxedNote, titleParts } from "../../app/copy";
import { userMessage } from "../../data/errors";
import { useStore } from "../../data/store";
import { Button } from "../../ui/Button";
import { Chip, ChipRow } from "../../ui/Chip";
import { Spinner } from "../../ui/Spinner";
import { Card, Divider, Linen } from "../../ui/Surfaces";
import { AccentDot, EditorialTitle, Kicker } from "../../ui/Text";
import { useToast } from "../../ui/Toast";
import { AddPieceFlow } from "../add/AddPieceFlow";
import { FlatLay } from "../shared/FlatLay";
import { InspoSheet } from "./InspoSheet";
import { PlaceSheet } from "./PlaceSheet";
import { SwapSheet } from "./SwapSheet";
import { addSlotLabel } from "./todayStore";
import styles from "./TodayScreen.module.css";

function greeting(hour = new Date().getHours()): string {
    if (hour >= 5 && hour < 12) return "morning";
    if (hour >= 12 && hour < 17) return "afternoon";
    return "evening";
}

function weekday(): string {
    return new Intl.DateTimeFormat(undefined, { weekday: "long" }).format(new Date());
}

/**
 * Today: three looks for the day you describe, laid flat. Swipe between
 * them, tap a piece to swap it, and tell the stylist where you're going.
 * A port of the iOS TodayView.
 */
export function TodayScreen() {
    const { today, closet, weather } = useAccount();
    const state = useStore(today);
    const closetState = useStore(closet);
    useStore(weather);
    const [swapSlot, setSwapSlot] = useState<OutfitSlot | null>(null);
    const [showsPlaces, setShowsPlaces] = useState(false);
    const [showsInspo, setShowsInspo] = useState(false);

    const current = today.current(state);
    const title = current ? titleParts(current.name) : { lead: "Good ", emphasis: greeting() };
    const loadingCloset =
        closetState.items.length === 0 &&
        (closetState.phase.kind === "loading" || closetState.phase.kind === "idle");
    const failed =
        closetState.items.length === 0 && closetState.phase.kind === "failed"
            ? closetState.phase.error
            : null;

    let content;
    if (loadingCloset) {
        content = <StagePlaceholder label="Loading your closet" />;
    } else if (failed) {
        content = (
            <div className={styles.failed}>
                <p>{failed.message}</p>
                <Button variant="outline" onClick={() => void closet.refresh()}>
                    Try again
                </Button>
            </div>
        );
    } else if (state.looks.length === 0 && !today.canBuildLook()) {
        content = <EmptyState hasItems={closetState.items.length > 0} />;
    } else {
        content = (
            <>
                <ChipRow label="Occasion">
                    {OCCASIONS.map((occasion) => (
                        <Chip
                            key={occasion}
                            selected={state.occasion === occasion}
                            onClick={() => {
                                today.setOccasion(occasion);
                            }}
                        >
                            {occasionLabel(occasion)}
                        </Chip>
                    ))}
                </ChipRow>
                <PinnedChip />
                {state.looks.length === 0 ? (
                    <StagePlaceholder label="Styling your day" />
                ) : (
                    <LookSection onSwap={setSwapSlot} />
                )}
                <TuneSection
                    onInspo={() => {
                        setShowsInspo(true);
                    }}
                />
            </>
        );
    }

    return (
        <div className={styles.screen}>
            <header className={styles.header}>
                <WeatherKicker
                    onClick={() => {
                        setShowsPlaces(true);
                    }}
                />
                <EditorialTitle lead={title.lead} emphasis={title.emphasis} />
            </header>
            {content}
            <SwapSheet
                slot={swapSlot}
                onClose={() => {
                    setSwapSlot(null);
                }}
            />
            <PlaceSheet
                open={showsPlaces}
                onClose={() => {
                    setShowsPlaces(false);
                }}
            />
            <InspoSheet
                open={showsInspo}
                onClose={() => {
                    setShowsInspo(false);
                }}
            />
        </div>
    );
}

// MARK: Header

/** "Wednesday · 6–11° · rain likely from 3 pm". Tap to choose where. */
function WeatherKicker({ onClick }: { readonly onClick: () => void }) {
    const { weather } = useAccount();
    const state = useStore(weather);
    const brief = weather.brief();
    const day = weekday();
    const place = weather.placeName;
    let text = day;
    if (brief) {
        text = `${day} · ${brief.summary}${place ? ` · ${place}` : ""}`;
    } else if (state.status === "needsPlace") {
        text = `${day} · Set your city for weather`;
    } else if (state.status === "loading") {
        text = `${day} · Checking the weather`;
    }
    return (
        <button
            type="button"
            className={styles.weather}
            onClick={onClick}
            aria-label={`${brief ? spokenWeather(day, brief, place) : text}. Choose where the forecast is for`}
        >
            <Kicker as="span">{text}</Kicker>
            <ChevronDown className={styles.chevron} strokeWidth={2} aria-hidden />
        </button>
    );
}

function spokenWeather(day: string, brief: WeatherBrief, place: string | null): string {
    const parts = [
        day,
        `feels like ${Math.round(brief.lowC)} to ${Math.round(brief.highC)} degrees`,
    ];
    if (brief.wet) {
        parts.push(
            brief.wetFrom === null
                ? "rain likely"
                : `rain likely from ${new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(brief.wetFrom)}`,
        );
    }
    if (brief.windy) parts.push("windy");
    if (place) parts.push(`in ${place}`);
    return parts.join(", ");
}

// MARK: Content

function PinnedChip() {
    const { today } = useAccount();
    const state = useStore(today);
    const pinned = today.pinnedItem(state);
    if (!pinned) return null;
    return (
        <button
            type="button"
            className={styles.pinned}
            onClick={() => {
                today.unpin();
            }}
            aria-label={`Built around ${pinned.name}. Remove the pin and style the day again`}
        >
            <span>Built around {pinned.name}</span>
            <X className={styles.pinnedIcon} strokeWidth={2.2} aria-hidden />
        </button>
    );
}

function StagePlaceholder({ label }: { readonly label: string }) {
    return (
        <Linen className={styles.placeholder} style={{ aspectRatio: String(STAGE_ASPECT_RATIO) }}>
            <StylingLabel text={label} />
        </Linen>
    );
}

function StylingLabel({ text }: { readonly text: string }) {
    return (
        <div className={styles.styling} role="status">
            <Spinner />
            <span>{text}</span>
        </div>
    );
}

function LookSection({ onSwap }: { readonly onSwap: (slot: OutfitSlot) => void }) {
    const { today, weather } = useAccount();
    const state = useStore(today);
    const toast = useToast();
    const current = today.current(state);
    const nudge = today.weatherNudge(state);
    const addable = today.addableSlots();
    const notes = [state.readAs, state.note, relaxedNote(state.relaxed)].filter(
        (line): line is string => line !== null,
    );
    const wornToday = today.wornToday(state);
    const local = current?.source === "local";

    const wear = async () => {
        try {
            await today.wear();
            toast.show("Logged. Wear it well.");
        } catch (error) {
            toast.show(userMessage(error, "log this look").message);
        }
    };

    return (
        <section className={styles.look} aria-label="Today's looks">
            <StagePager onSwap={onSwap} />
            {state.looks.length > 1 || local ? (
                <div className={styles.pageRow}>
                    {state.looks.length > 1 ? (
                        <div className={styles.dots} role="group" aria-label="Looks">
                            {state.looks.map((look, index) => (
                                <button
                                    key={index}
                                    type="button"
                                    className={styles.dot}
                                    aria-label={`Look ${index + 1} of ${state.looks.length}: ${look.name}`}
                                    aria-current={index === state.selection ? "true" : undefined}
                                    onClick={() => {
                                        today.select(index);
                                    }}
                                >
                                    <span />
                                </button>
                            ))}
                        </div>
                    ) : (
                        <span />
                    )}
                    {local ? <span className={styles.local}>Styled on this device</span> : null}
                </div>
            ) : null}
            {current ? (
                <p className={styles.reason} aria-live="polite">
                    {current.reason}
                </p>
            ) : null}
            {notes.length > 0 ? (
                <div className={styles.notes}>
                    {notes.map((line) => (
                        <p key={line}>{line}</p>
                    ))}
                </div>
            ) : null}
            {nudge ? (
                <NudgeCard layer={nudge} summary={weather.brief()?.summary ?? "colder"} />
            ) : null}
            {addable.length > 0 ? (
                <div className={styles.addRow}>
                    {addable.map((slot) => (
                        <Button
                            key={slot}
                            variant="quiet"
                            icon={Plus}
                            onClick={() => {
                                onSwap(slot);
                            }}
                        >
                            {addSlotLabel(slot)}
                        </Button>
                    ))}
                </div>
            ) : null}
            <div className={styles.actions}>
                {wornToday ? (
                    // A confirmation, not a dimmed button: it reads as done, at full
                    // contrast. Editing the look brings the button back.
                    <p className={styles.worn} role="status">
                        <Check className={styles.wornIcon} strokeWidth={2} aria-hidden />
                        Worn today
                    </p>
                ) : (
                    <Button
                        block
                        disabled={state.isLogging || !current || state.phase === "styling"}
                        onClick={() => void wear()}
                        aria-busy={state.isLogging}
                    >
                        {state.isLogging ? <Spinner label="Logging" /> : null}
                        Wear this look
                    </Button>
                )}
                <Button
                    variant="circle"
                    icon={Shuffle}
                    aria-label="Three more looks"
                    disabled={state.phase === "styling"}
                    onClick={() => {
                        today.shuffle();
                    }}
                />
            </div>
        </section>
    );
}

/** One flat lay per look, side by side; swipe or use the dots to move between them. */
function StagePager({ onSwap }: { readonly onSwap: (slot: OutfitSlot) => void }) {
    const { today } = useAccount();
    const state = useStore(today);
    const track = useRef<HTMLDivElement>(null);

    // The selection moved (dots, a new set of looks, an adopted inspo look): follow it.
    useEffect(() => {
        const element = track.current;
        if (!element) return;
        const target = slideOffsets(element)[state.selection] ?? 0;
        if (Math.abs(element.scrollLeft - target) < 2) return;
        const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        element.scrollTo({ left: target, behavior: reduce ? "auto" : "smooth" });
    }, [state.selection, state.looks]);

    // A swipe settled on a look: select it.
    useEffect(() => {
        const element = track.current;
        if (!element) return;
        let timer = 0;
        const settle = () => {
            const offsets = slideOffsets(element);
            let nearest = 0;
            offsets.forEach((offset, index) => {
                const best = offsets[nearest] ?? 0;
                if (Math.abs(offset - element.scrollLeft) < Math.abs(best - element.scrollLeft)) {
                    nearest = index;
                }
            });
            today.select(nearest);
        };
        const onScroll = () => {
            window.clearTimeout(timer);
            timer = window.setTimeout(settle, 120);
        };
        element.addEventListener("scroll", onScroll, { passive: true });
        return () => {
            window.clearTimeout(timer);
            element.removeEventListener("scroll", onScroll);
        };
    }, [today]);

    const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        if (event.key === "ArrowRight") today.select(state.selection + 1);
        if (event.key === "ArrowLeft") today.select(state.selection - 1);
    };

    return (
        <div className={styles.pager}>
            <div
                ref={track}
                className={styles.track}
                tabIndex={state.looks.length > 1 ? 0 : -1}
                onKeyDown={onKeyDown}
                aria-roledescription="carousel"
                aria-label="Looks. Use the arrow keys to move between them"
            >
                {state.looks.map((styled, index) => {
                    const isCurrent = index === state.selection;
                    return (
                        <div
                            key={index}
                            className={styles.slide}
                            aria-hidden={!isCurrent}
                            inert={!isCurrent}
                            aria-roledescription="slide"
                        >
                            <FlatLay
                                pieces={today.pieces(styled.look)}
                                tag={today.tag(styled.look)}
                                label={styled.name}
                                {...(isCurrent ? { onSelect: onSwap } : {})}
                            />
                        </div>
                    );
                })}
            </div>
            {state.phase === "styling" ? (
                <div className={styles.stylingOverlay}>
                    <StylingLabel text="Styling your day" />
                </div>
            ) : null}
        </div>
    );
}

/** Where the track scrolls to for each slide: its offset past the track's padding. */
function slideOffsets(track: HTMLElement): number[] {
    const first = track.firstElementChild as HTMLElement | null;
    if (!first) return [];
    return Array.from(
        track.children,
        (child) => (child as HTMLElement).offsetLeft - first.offsetLeft,
    );
}

function NudgeCard({ layer, summary }: { readonly layer: Item; readonly summary: string }) {
    const { today } = useAccount();
    return (
        <Card>
            <div className={styles.nudge}>
                <p className={styles.nudgeTitle}>
                    <AccentDot />
                    The forecast turned
                </p>
                <p>
                    Now {summary}. Add the {layer.name.toLowerCase()}?
                </p>
                <div className={styles.nudgeActions}>
                    <Button
                        variant="outline"
                        onClick={() => {
                            today.applyWeatherNudge();
                        }}
                    >
                        Add it
                    </Button>
                    <Button
                        variant="quiet"
                        onClick={() => {
                            today.dismissWeatherNudge();
                        }}
                    >
                        Not today
                    </Button>
                </div>
            </div>
        </Card>
    );
}

// MARK: Tuning

function TuneSection({ onInspo }: { readonly onInspo: () => void }) {
    const { today } = useAccount();
    const state = useStore(today);
    const context = today.context(state);
    return (
        <section className={styles.tune} aria-labelledby="tune-today">
            <Divider />
            <Kicker as="h2">
                <span id="tune-today">Tune today</span>
            </Kicker>
            <DescribeField
                text={state.request ?? ""}
                onCommit={(text) => {
                    today.setRequest(text);
                }}
            />
            <div className={styles.toggles}>
                <Chip
                    selected={wantsComfort(context)}
                    disabled={occasionImpliesComfort(state.occasion)}
                    onClick={() => {
                        today.toggleComfort();
                    }}
                >
                    Long day on my feet
                </Chip>
                <Chip
                    selected={state.rediscover}
                    dot
                    onClick={() => {
                        today.toggleRediscover();
                    }}
                >
                    Rediscover
                </Chip>
            </div>
            <p className={styles.hint}>
                Long day on my feet leaves out dress shoes and stiff fabrics. Rediscover puts a
                piece you haven't worn in a month or more in every look.
            </p>
            <div>
                <Button variant="outline" icon={Images} onClick={onInspo}>
                    Match an inspo photo
                </Button>
            </div>
        </section>
    );
}

/**
 * "Cocktail", "old money but not try-hard": a dress code or vibe in your
 * words. Sent on return or when the field loses focus, not on every key.
 */
function DescribeField({
    text,
    onCommit,
}: {
    readonly text: string;
    readonly onCommit: (text: string) => void;
}) {
    const [draft, setDraft] = useState(text);
    const [focused, setFocused] = useState(false);
    const [shown, setShown] = useState(text);
    const input = useRef<HTMLInputElement>(null);

    // A change from elsewhere (a new day, the cleaned-up words) shows unless you're typing.
    if (text !== shown && !focused) {
        setShown(text);
        setDraft(text);
    }

    return (
        <div className={styles.describe}>
            <Quote className={styles.describeIcon} strokeWidth={1.6} aria-hidden />
            <input
                ref={input}
                className={styles.describeInput}
                type="text"
                value={draft}
                maxLength={MAX_REQUEST_LENGTH}
                placeholder="Dress code or vibe, like “cocktail”"
                aria-label="Dress code or vibe"
                enterKeyHint="done"
                autoComplete="off"
                onChange={(event) => {
                    setDraft(event.target.value);
                }}
                onFocus={() => {
                    setFocused(true);
                }}
                onBlur={() => {
                    setFocused(false);
                    onCommit(draft);
                }}
                onKeyDown={(event) => {
                    if (event.key === "Enter") input.current?.blur();
                }}
            />
            {draft ? (
                <button
                    type="button"
                    className={styles.clear}
                    aria-label="Clear"
                    onMouseDown={(event) => {
                        // Keeps the blur from committing the old text first.
                        event.preventDefault();
                    }}
                    onClick={() => {
                        setDraft("");
                        onCommit("");
                    }}
                >
                    <X strokeWidth={2} aria-hidden />
                </button>
            ) : null}
        </div>
    );
}

// MARK: States

function EmptyState({ hasItems }: { readonly hasItems: boolean }) {
    const [adding, setAdding] = useState(false);
    return (
        <div className={styles.empty}>
            <Linen
                className={styles.placeholder}
                style={{ aspectRatio: String(STAGE_ASPECT_RATIO) }}
            >
                <div className={styles.emptyText}>
                    <EditorialTitle as="h2" lead="Lay out your first " emphasis="look" size={28} />
                    <p>
                        {hasItems
                            ? "Today needs at least a top and bottoms (or a dress) that aren't in the wash."
                            : "Start with a top and bottoms or a dress. Pick several photos at once, one piece per photo."}
                    </p>
                </div>
            </Linen>
            <Button
                block
                icon={Plus}
                onClick={() => {
                    setAdding(true);
                }}
            >
                Add a piece
            </Button>
            <AddPieceFlow
                open={adding}
                onClose={() => {
                    setAdding(false);
                }}
            />
        </div>
    );
}
