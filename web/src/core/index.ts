// Guapo's domain core, ported from the iOS app's GuapoCore package: models,
// taxonomy, closet queries, looks, flat-lay geometry, palette images, the
// stylist (filters, rubric, on-device looks, wire formats) and the sample
// closet. Pure TypeScript: no DOM, no React, no network, no Supabase.

// Support
export type { CalendarDay, CalendarDayParts, EpochMs, ZonedParts } from "./support/calendar-day";
export {
  addDays,
  calendarDayAt,
  calendarDayParts,
  compareCalendarDays,
  daysBetween,
  hourIn,
  localTimeZone,
  makeCalendarDay,
  maxCalendarDay,
  parseCalendarDay,
  startOfDay,
  todayIn,
  zonedParts,
} from "./support/calendar-day";
export type { RandomNumberGenerator } from "./support/stable-random";
export {
  combinedHash,
  fnv1a,
  randomBelow,
  randomDouble,
  randomDoubleClosed,
  SeededGenerator,
} from "./support/stable-random";
export { characterCount, clip, localizedStandardCompare, trimmed } from "./support/text";
export type { Uuid } from "./support/wire";
export {
  base64Encode,
  DecodingError,
  formatTimestamp,
  isUuid,
  parseTimestamp,
} from "./support/wire";

// Taxonomy
export type {
  GarmentCategory,
  GarmentFit,
  GarmentPattern,
  IntRange,
  ItemStatus,
  Season,
  Vibe,
} from "./taxonomy/taxonomy";
export {
  categoryLabel,
  categoryPluralLabel,
  categorySlot,
  currentSeason,
  fitLabel,
  FORMALITY_RANGE,
  formalityLabel,
  GARMENT_CATEGORIES,
  GARMENT_FITS,
  GARMENT_PATTERNS,
  ITEM_STATUSES,
  patternLabel,
  rangeContains,
  seasonLabel,
  SEASONS,
  statusLabel,
  suggestedSubcategories,
  vibeLabel,
  VIBES,
  WARMTH_RANGE,
  warmthLabel,
} from "./taxonomy/taxonomy";
export type { ColorTemperature, GarmentColor } from "./taxonomy/garment-color";
export {
  COLOR_TEMPERATURES,
  colorHex,
  colorHexString,
  colorLabel,
  colorLuminance,
  colorTemperature,
  GARMENT_COLORS,
  isNeutralColor,
} from "./taxonomy/garment-color";

// Models
export type {
  Item,
  ItemDescriptiveJson,
  ItemInit,
  ItemInsertJson,
  ItemRowJson,
} from "./models/item";
export {
  decodeItemRow,
  decodeItemRows,
  dominantColor,
  encodeItemDescriptiveFields,
  encodeItemInsert,
  encodeItemRow,
  encodeItemStatusUpdate,
  encodeItemUpdate,
  isAvailable,
  makeItem,
} from "./models/item";
export type {
  EdgeFunctionError,
  ItemTags,
  ItemTagsJson,
  PhotoEdge,
  TagItemRequestJson,
  TagItemResponse,
} from "./models/item-tags";
export {
  decodeEdgeFunctionError,
  decodeItemTags,
  decodeTagItemResponse,
  encodeItemTags,
  encodeTagItemRequest,
  PHOTO_EDGES,
  quarterTurnsToUpright,
} from "./models/item-tags";
export type { DraftIssue, ItemDraft } from "./models/item-draft";
export {
  applyDraft,
  DRAFT_ISSUES,
  DRAFT_MAX_COLORS,
  DRAFT_MAX_NAME_LENGTH,
  DRAFT_MAX_VIBES,
  draftFromItem,
  draftFromTags,
  draftIssueMessage,
  draftIssues,
  isDraftValid,
  makeItemDraft,
  makeItemFromDraft,
  toggleDraftColor,
  toggleDraftSeason,
  toggleDraftVibe,
} from "./models/item-draft";
export type {
  FitProfile,
  FitProfileJson,
  FitProfileUpsertJson,
  LogWearParamsJson,
  OutfitMeta,
  WearLogEntry,
  WearLogEntryJson,
  WearStats,
  WearStatsById,
  WearStatsJson,
} from "./models/records";
export {
  cutoutPhotoPath,
  decodeFitProfile,
  decodeWearLogEntry,
  decodeWearStatsRows,
  EMPTY_FIT_PROFILE,
  encodeFitProfile,
  encodeFitProfileUpsert,
  encodeLogWearParams,
  encodeWearLogEntry,
  encodeWearStats,
  FIT_PROFILE_HEIGHT_RANGE,
  FIT_PROFILE_MAX_NOTES,
  itemFolder,
  NO_OUTFIT_META,
  originalPhotoPath,
  recordingWear,
  STORAGE_BUCKET,
  wearStatsById,
} from "./models/records";

// Closet
export type { ClosetQuery, ClosetSort } from "./closet/closet-query";
export {
  applyClosetQuery,
  CLOSET_SORTS,
  closetSortLabel,
  isFiltering,
  makeClosetQuery,
  matchesSearch,
  searchableText,
  searchTokens,
} from "./closet/closet-query";
export type { ClosetSummary } from "./closet/freshness";
export { closetSummary, idleDays, isStale, STALE_AFTER_DAYS } from "./closet/freshness";

// Looks
export type { Look, SlotPieces } from "./looks/look";
export {
  decodeLook,
  EMPTY_LOOK,
  encodeLook,
  isLookEmpty,
  lookFilledSlots,
  lookItemIds,
  lookKey,
  lookPruned,
  looksEqual,
  lookSetting,
  makeLook,
} from "./looks/look";
export type { LookNarrative, SuggestOptions } from "./looks/look-builder";
export { LookBuilder } from "./looks/look-builder";
export { hasBaseTop, isMidLayer, layeringSlot, layeringSlots } from "./looks/layering";

// Flat lay
export type { OutfitSlot } from "./flat-lay/outfit-slot";
export { OUTFIT_SLOTS, slotCategory, slotNoun, slotOrder } from "./flat-lay/outfit-slot";
export type {
  FlatLayOptions,
  FlatLayPiece,
  FlatLayPlacement,
  UnitPair,
} from "./flat-lay/flat-lay-layout";
export { flatLayPiece, flatLayPlacements, STAGE_ASPECT_RATIO } from "./flat-lay/flat-lay-layout";
export type { GarmentScaleAxis } from "./flat-lay/garment-scale";
export { garmentScaleAxis, garmentScaleIsBag, garmentScaleSize } from "./flat-lay/garment-scale";
export { TILE_FIT_COVERAGE, tileFitSize } from "./flat-lay/tile-fit";

// Images
export type { IndexedImage } from "./images/indexed-colors";
export {
  indexedColorCount,
  MAX_INDEXED_COLORS,
  reduceToIndexedColors,
} from "./images/indexed-colors";
export { crc32, encodeIndexedPng } from "./images/indexed-png";

// Styling
export type { Occasion } from "./styling/occasion";
export {
  dressCodeFormality,
  mentionsPhrase,
  occasionFavoredVibes,
  occasionFormality,
  occasionImpliesComfort,
  occasionLabel,
  OCCASIONS,
} from "./styling/occasion";
export type {
  DayForecast,
  HourlyForecast,
  WeatherBrief,
  WeatherWire,
  WeatherWireJson,
} from "./styling/weather";
export {
  callsForChange,
  decodeWeatherWire,
  encodeWeatherWire,
  forecastBrief,
  hourLabel,
  isWetCode,
  layerWarmth,
  makeDayForecast,
  maxTopWarmth,
  minTopWarmthWithoutLayer,
  needsLayer,
  rangeLabel,
  wakingHours,
  weatherBrief,
  weatherRangeLabel,
  weatherWire,
  WET_PROBABILITY,
  WINDY_KPH,
} from "./styling/weather";
export type { Place } from "./styling/open-meteo";
export {
  decodeForecast,
  decodePlaces,
  forecastUrl,
  placeId,
  placeLabel,
  placeSearchUrl,
} from "./styling/open-meteo";
export type { FitPreferences, PieceFit, StyleContext } from "./styling/style-context";
export {
  cleanRequest,
  contextFormality,
  favoredVibes,
  fitOf,
  fitPreferences,
  isRuledOut,
  makeStyleContext,
  MAX_REQUEST_LENGTH,
  NO_FIT_PREFERENCES,
  runsShort,
  wantsComfort,
} from "./styling/style-context";
export type { CandidatePoolInit, Relaxation } from "./styling/candidate-pool";
export { CandidatePool } from "./styling/candidate-pool";
export type { OutfitPieces, RubricDimension, RubricScore, Surface } from "./styling/outfit-rubric";
export {
  dimensionWeight,
  orderedPieces,
  OutfitRubric,
  RUBRIC_DIMENSIONS,
} from "./styling/outfit-rubric";
export type { LookProblem, ScoredLook, SwapOption } from "./styling/local-stylist";
export { dimensionPhrase, LocalStylist, lookDifference } from "./styling/local-stylist";
export {
  duration,
  garmentNoun,
  isPlural,
  lookName,
  lookReason,
  occasionPhrase,
  spelled,
} from "./styling/look-copy";
export type {
  CandidateJson,
  CandidateWire,
  FormalityBounds,
  ImageJson,
  ImageWire,
  MissingPiece,
  ProfileJson,
  ProfileWire,
  StyledLook,
  StyledLookJson,
  StyledLookSource,
  StyleMode,
  StyleOutfit,
  StyleReadAs,
  StyleRequest,
  StyleRequestContext,
  StyleRequestInit,
  StyleRequestJson,
  StyleResponse,
} from "./styling/style-wire";
export {
  candidateWire,
  decodeStyledLook,
  decodeStyleResponse,
  encodeCandidateWire,
  encodeImageWire,
  encodeProfileWire,
  encodeStyledLook,
  encodeStyleRequest,
  formalityBoundsRange,
  imageWire,
  looksFromStyleResponse,
  makeStyleRequest,
  MAX_STYLE_CANDIDATES,
  profileWire,
  STYLE_MODES,
  STYLED_LOOK_SOURCES,
} from "./styling/style-wire";
export type {
  FitCheckInsertJson,
  FitCheckRequest,
  FitCheckRequestInit,
  FitCheckRequestJson,
  FitCheckResponse,
  FitCheckResponseNote,
  FitCheckResponsePoint,
  FitCheckResult,
  FitNoteSuggestion,
  FitPoint,
  FitPointJson,
  FitPointKind,
  FitVerdict,
} from "./styling/fit-check";
export {
  decodeFitCheckResponse,
  encodeFitCheckInsert,
  encodeFitCheckRequest,
  encodeFitPoint,
  FIT_CHECK_MAX_PIECES,
  FIT_POINT_KINDS,
  FIT_VERDICTS,
  fitCheckIssues,
  fitCheckResult,
  fitNoteSuggestionId,
  fitVerdictLabel,
  makeFitCheckRequest,
  makeFitPoint,
} from "./styling/fit-check";

// Samples
export type { SampleClosetSnapshot } from "./samples/sample-closet";
export {
  DEMO_PATH_PREFIX,
  placeholderAspectRatio,
  sampleCloset,
  SIGNATURE_LOOK,
} from "./samples/sample-closet";
