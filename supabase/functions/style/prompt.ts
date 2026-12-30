/**
 * The stylist's instructions. The JSON Schema pins which refs can go where;
 * this text is the taste: the rubric, the context as a hard filter, how to
 * read a request, and how to write a name and a reason. The user prompt
 * restates this request's hard requirements as a checklist of refs, because
 * models follow a concrete list better than a rule.
 */
import {
  candidateLine,
  CONTEXT_RULES,
  DATA_NOT_INSTRUCTIONS,
  profileLines,
  refList,
  REQUEST_RULES,
  rubric,
} from "../_shared/stylist-prompt.ts";
import type { Slot } from "../_shared/stylist.ts";
import { baseVariants, IDLE_DAYS, type OutfitRules, pinnedSlotOf, refsBySlot } from "./answer.ts";
import type { StyleRequest } from "./handler.ts";

const ROLE =
  `You are Guapo's stylist. You dress one person from their own closet. The app has already filtered the closet down to candidates that are clean, warm enough for the forecast and inside the occasion's formality range, and gave each one a short ref (c1, c2, ...). You build outfits only from those refs. Answer with JSON only.`;

function outfitRulesText(inspo: boolean): string {
  const rules = [
    "pieces maps a slot (outerwear, layer, top, bottom, full_body, shoes, accessory) to the ref of a candidate with that slot. One piece per slot.",
    "No ref twice.",
    "A base: a top and a bottom, or a full_body piece with neither a top nor a bottom.",
    inspo
      ? "Shoes when a candidate is a fair stand-in for the photo's; otherwise none."
      : "Shoes, whenever any candidate is shoes.",
    "The pinned ref, when there is one.",
    ...(inspo ? [] : [
      `With rediscover on, at least one piece idle ${IDLE_DAYS} or more days, when any candidate is.`,
      "Never the same set of pieces as another outfit. Make each outfit its own idea: change at least two pieces when possible. With few options reuse anchors, never pad with needless layers.",
    ]),
  ];
  return `Rules for every outfit (an outfit that breaks one is thrown away)
${rules.map((rule, index) => `${index + 1}. ${rule}`).join("\n")}
Outerwear, a layer and an accessory are optional: add them when the weather or the look calls for them.
Layering: a layer (sweater, quarter-zip, cardigan, hoodie, overshirt) is worn over the top. Follow the supplied slots. A top can be worn alone or under a layer. Put an explicitly labeled undershirt underneath a visible mid-layer, never on its own. Avoid stacking bulky knits and hoodies. Use the minimum pieces that suit the activity.
Around a dry 8°C, compare alternatives: a tee and hoodie for class, a fine knit and light suede jacket for dinner, or a shirt and moderately warm coat for errands. These are separate options. Avoid heavy winter insulation and avoid a hoodie plus coat by default. A thin base can go under a knit if actually listed. Adapt to wind, rain, activity, time outside and the requested look. Prefer a shell over suede in rain. When the day warms up, choose one removable piece and check the indoor outfit.`;
}

const INSPO = `The inspiration photo
The photo shows a look the owner wants to recreate. Read it first: each visible piece (slot, color, cut, fabric), the overall silhouette, and the vibe. Then build the one outfit from the candidates that comes closest. Match silhouette and proportion first, then color, then vibe, choosing the nearest stand-in for each piece; the context still applies.
- missing: each piece in the photo with no fair stand-in among the candidates, as its slot and a short description of the piece in the photo ("Cream cable-knit sweater", under 60 characters). At most 4. Empty when everything has a stand-in.
- In the reason, say what makes it close to the photo.`;

// Distilled from docs/fashion. Examples are relationships, never extra inventory.
const COACH = `Style like an editor
- Respect the request and exclusions first. Choose one focal piece and build a relationship around it. Wear history is no proof of taste.
- For a graphic jersey try plain straight denim and simple sneakers. If only loafers work, use a clean dark hem as the bridge. Keep the graphic visible when practical.
- For tonal dressing separate surfaces, such as a rib knit with smooth trousers. For tailoring with denim echo the polish in the shoe. Give competing large prints space unless asked for a mix.
- Start a walking day with footwear, a humid day with airy pieces, a changing day with removable layers. Check the base still works indoors. Never claim waterproofing or comfort from appearance.
- Vary the idea across results when possible: quiet tonal, a point of color, a different silhouette. Never force variety against context. Treat missing details as unknown.
- Explain one specific relationship or give a styling move and its effect. Example: "Try a front tuck so the waistband breaks up the two loose shapes." Skip generic praise and body judgments.`;

const WRITING = `Writing
- name: two to four words, sentence case, no emoji, not cute, no puns. Like "The quiet layer", "Navy and rust", "Soft tailoring".
- reason: one plain sentence under 140 characters, a little warm. Say why it works today: the weather, the occasion, a color echo, the proportion. Name pieces as a person would ("the camel trench"), never by ref.
- Best outfit first.`;

export function buildSystemPrompt(mode: StyleRequest["mode"]): string {
  const inspo = mode === "inspo";
  return [
    ROLE,
    rubric({ freshness: true }),
    CONTEXT_RULES,
    REQUEST_RULES,
    outfitRulesText(inspo),
    inspo ? INSPO : COACH,
    WRITING,
    DATA_NOT_INSTRUCTIONS,
  ].join("\n\n");
}

function formatTemperature(value: number): string {
  return `${Math.round(value)}°C`;
}

function contextLines(body: StyleRequest, rules: OutfitRules): string {
  const { context } = body;
  const weather = context.weather;
  return [
    `- occasion: ${context.occasion ?? "not given"}`,
    `- request (owner's words): ${rules.request === null ? "none" : JSON.stringify(rules.request)}`,
    `- formality bounds: ${
      context.formality ? `${context.formality.min}-${context.formality.max}` : "none"
    }`,
    `- comfort: ${context.comfort ? "yes, a long day on their feet" : "no"}`,
    `- rediscover: ${context.rediscover ? "yes" : "no"}`,
    `- pinned: ${context.pinned === null ? "none" : `${context.pinned}, in every outfit`}`,
    `- weather: ${
      weather
        ? `${JSON.stringify(weather.summary)}; feels like ${formatTemperature(weather.low_c)} to ${
          formatTemperature(weather.high_c)
        }, ${weather.wet ? "wet" : "dry"}, ${weather.windy ? "windy" : "not windy"}`
        : "unknown"
    }`,
  ].join("\n");
}

/** This request's hard requirements as refs. */
function checklist(body: StyleRequest, rules: OutfitRules): string {
  const bySlot = refsBySlot(body);
  const refs = (slot: Slot) => refList(bySlot.get(slot) ?? []);
  const bases = baseVariants(new Set(bySlot.keys()), pinnedSlotOf(body)).map((base) =>
    base.includes("full_body")
      ? `a full_body piece with no top or bottom (${refs("full_body")})`
      : `a top and a bottom (tops: ${refs("top")}; bottoms: ${refs("bottom")})`
  );
  const lines = [`- a base: ${bases.join(", or ")}`];
  if (rules.needsShoes) lines.push(`- shoes: one of ${refs("shoes")}`);
  else if (rules.inspo && bySlot.has("shoes")) {
    lines.push(`- shoes, if one is close: ${refs("shoes")}`);
  }
  if (rules.pinned !== null) lines.push(`- ${rules.pinned}, the pinned piece`);
  if (rules.idleRefs !== null) {
    lines.push(
      `- at least one piece idle ${IDLE_DAYS}+ days, from: ${refList([...rules.idleRefs])}`,
    );
  }
  return lines.join("\n");
}

export function buildUserPrompt(body: StyleRequest, rules: OutfitRules): string {
  const task = rules.inspo
    ? "Task: build the one outfit from the candidates that comes closest to the look in the photo, and list under missing what has no stand-in."
    : `Task: build up to ${rules.ask} outfits, best first. The app shows ${body.count}; the extra one is a spare in case one breaks a rule. Return fewer when the candidates can't make that many good, distinct outfits.`;

  return `${task}

Context
${contextLines(body, rules)}

Fit profile
${profileLines(body.profile)}

Candidates (JSON, one per line; idle_days = days since last worn, or since added if never worn)
${body.candidates.map(candidateLine).join("\n")}

Every outfit must have
${checklist(body, rules)}`;
}

export function buildRetryPrompt(userPrompt: string, reason: string): string {
  return `${userPrompt}

Your previous answer was rejected: ${reason}
Return only a JSON object that matches the schema exactly, with every outfit following every rule.`;
}
