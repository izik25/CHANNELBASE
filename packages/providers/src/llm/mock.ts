import { z, type ZodType } from "zod";
import { createLogger } from "@channelbase/logger";
import type { AnalyzeParams, GenerateStructuredParams, GenerateTextParams, LLMProvider } from "../interfaces.js";

const log = createLogger("provider:llm:mock");

/**
 * Deterministic, offline LLM stand-in. It does not call any external API —
 * it builds structurally-valid output by inspecting the Zod schema shape and
 * filling plausible-looking values so the rest of the pipeline (which only
 * cares that the contract is satisfied) works end-to-end without a real key.
 *
 * This is intentionally simple pattern matching, not a language model: swap
 * LLM_PROVIDER=anthropic (see ./anthropic.ts) once you have a key to get real
 * generations using the exact same call sites.
 */
export class MockLLMProvider implements LLMProvider {
  readonly name = "mock-llm";
  readonly isMock = true;

  async generateStructured<T>({ schema, prompt }: GenerateStructuredParams<T>): Promise<T> {
    log.debug({ promptPreview: prompt.slice(0, 120) }, "mock LLM generateStructured");
    const value = fabricateFromSchema(schema, extractSeedWords(prompt));
    return schema.parse(value);
  }

  async generateText({ prompt }: GenerateTextParams): Promise<string> {
    const seed = extractSeedWords(prompt).slice(0, 6).join(" ");
    return `[MOCK] Generated response for: ${seed || "your request"}. Configure LLM_PROVIDER and LLM_API_KEY to use a real model.`;
  }

  async analyze({ prompt }: AnalyzeParams): Promise<string> {
    return `[MOCK] Analysis (${prompt.slice(0, 60)}...): no anomalies detected in mock mode.`;
  }
}

const STOPWORDS = new Set([
  "this",
  "that",
  "with",
  "from",
  "have",
  "your",
  "will",
  "which",
  "about",
  "into",
  "only",
  "each",
  "produce",
  "generate",
  "complete",
  "structured",
  "following",
  "should",
  "build",
]);

/**
 * Prompts sent to generateStructured are engineering instructions wrapped
 * around the actual user-facing idea (e.g. `packages/channel-brain` wraps the
 * source prompt in `"""..."""`). Prefer that quoted excerpt so mock output
 * reflects the channel's actual topic instead of leaking instruction text
 * like "produce a complete ChannelSpec" into every generated field.
 */
function extractSeedWords(text: string): string[] {
  const quoted = text.match(/"""([\s\S]*?)"""/)?.[1];
  const source = quoted ?? text;
  return source
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 3 && !STOPWORDS.has(w.toLowerCase()))
    .slice(0, 12);
}

let counter = 0;
function nextId(prefix: string): string {
  counter += 1;
  return `${prefix}-mock-${Date.now().toString(36)}-${counter}`;
}

/** The parts of Zod's JSON Schema export the mock reads. */
interface JsonSchema {
  type?: string | string[];
  properties?: Record<string, JsonSchema>;
  items?: JsonSchema | JsonSchema[];
  prefixItems?: JsonSchema[];
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  allOf?: JsonSchema[];
  enum?: unknown[];
  const?: unknown;
  default?: unknown;
  minItems?: number;
  maxItems?: number;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
}

/**
 * Produces a value satisfying a Zod schema, walking Zod's own JSON Schema export (input side,
 * so fields with a default can take it) rather than Zod's internals. Covers what ChannelSpec and
 * friends use: object, array, string, number, boolean, enum, literal, optional, default,
 * nullable, record, union. Anything else gets a labeled placeholder so the mock never throws.
 */
function fabricateFromSchema(schema: ZodType<any>, seedWords: string[]): any {
  const json = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as JsonSchema;
  return fabricate(json, seedWords, []);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function fabricate(schema: JsonSchema, seedWords: string[], path: string[]): any {
  const label = path[path.length - 1] ?? "value";
  const context = seedWords.length ? seedWords.join(" ") : "channel concept";

  if (schema.default !== undefined && !(Array.isArray(schema.default) && schema.default.length === 0)) return schema.default;
  if (schema.const !== undefined) return schema.const;
  if (schema.enum) {
    // Inside an array (e.g. `z.array(qualityCheckSchema).length(7)`, each with a `key:
    // z.enum([...])` field), always picking values[0] would give every element the exact
    // same enum value — for qualityCheckSchema.key specifically, that means all 7 "quality
    // checks" fabricate as duplicate "storySimilarity" entries (a real bug this caused: a
    // React key-collision warning, and a quality review that silently checked the same
    // thing seven times). Cycling by array index keeps each element distinct instead.
    const index = nearestArrayIndex(path);
    return schema.enum[index !== undefined ? index % schema.enum.length : 0];
  }
  const union = schema.anyOf ?? schema.oneOf;
  if (union) {
    // Nullable fields come out as `anyOf: [T, null]`: fill in the real type.
    const option = union.find((o) => o.type !== "null") ?? union[0]!;
    return fabricate(option, seedWords, path);
  }
  if (schema.allOf?.length) return fabricate(schema.allOf[0]!, seedWords, path);

  const type = Array.isArray(schema.type) ? schema.type.find((t) => t !== "null") : schema.type;
  switch (type) {
    case "object": {
      const out: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(schema.properties ?? {})) out[key] = fabricate(value, seedWords, [...path, key]);
      return out;
    }
    case "array": {
      if (schema.prefixItems) return schema.prefixItems.map((item, i) => fabricate(item, seedWords, [...path, `${label}[${i}]`]));
      const heuristicCount = /^(scenes|items|characters|characterIds)$/i.test(label) ? 2 : 1;
      const count = Math.min(schema.maxItems ?? Infinity, Math.max(schema.minItems ?? 0, heuristicCount));
      const items = Array.isArray(schema.items) ? schema.items[0] : schema.items;
      return Array.from({ length: count }, (_, i) => (items ? fabricate(items, seedWords, [...path, `${label}[${i}]`]) : `mock-${label}-${nextId("val")}`));
    }
    case "string":
      return fabricateString(label, context);
    case "number":
    case "integer":
      return fabricateNumber(label, schema, path);
    case "boolean":
      return /disallow|forbidden|explicit/i.test(label) ? false : true;
    default:
      return `mock-${label}-${nextId("val")}`;
  }
}

const MOCK_HEX_PALETTE = ["#6D28D9", "#F97316", "#FACC15", "#0EA5E9", "#EC4899", "#10B981"];
let colorCounter = 0;

function fabricateString(label: string, context: string): string {
  const lower = label.toLowerCase();
  const shortContext = context.split(" ").slice(0, 4).join(" ");
  // Only real identifier fields (exactly "id", or camelCase ending in "...Id" like
  // "characterId"/"sceneId") should get a random id. A naive `lower.includes("id")` also
  // matches fields like "titleIdea" (contains "idea" -> "id") or "provider", turning
  // human-facing text like episode titles into garbage like "id-mock-8xk2-3".
  if (label === "id" || /Id$/.test(label)) return nextId("id");
  if (lower.includes("color")) return MOCK_HEX_PALETTE[colorCounter++ % MOCK_HEX_PALETTE.length]!;
  if (lower.includes("date")) return new Date().toISOString();
  if (lower.includes("prompt")) return `A vibrant, consistent illustration of ${shortContext}, mock-generated placeholder art direction.`;
  if (lower.includes("titleidea") || lower === "title") return `${titleCase(shortContext) || "A New Episode"}!`;
  if (lower.includes("name")) return `The ${titleCase(shortContext) || "New"} Channel`;
  if (lower === "tagline") return `Big adventures, small ${shortContext || "wonders"}.`;
  if (lower.includes("hook")) return `You won't believe what happens with ${shortContext || "our heroes"} today!`;
  if (lower.includes("description") || lower.includes("summary") || lower.includes("premise"))
    return `[MOCK] A friendly, structured placeholder description about ${context || "the channel concept"}, generated without a live LLM connection.`;
  return `[MOCK] ${titleCase(label)} about ${shortContext || "the concept"}`;
}

/** Recovers the 0-based index of the nearest enclosing array element from a fabrication path like [..., "scenes[2]", "sceneNumber"]. */
function nearestArrayIndex(path: string[]): number | undefined {
  for (let i = path.length - 2; i >= 0; i--) {
    const match = path[i]!.match(/\[(\d+)\]$/);
    if (match) return Number(match[1]);
  }
  return undefined;
}

function fabricateNumber(label: string, schema: JsonSchema, path: string[]): number {
  const lower = label.toLowerCase();
  // A `.positive()`/exclusive `.min()` constraint is an exclusive bound — returning it
  // would fail validation, so bump past it.
  const min = schema.exclusiveMinimum !== undefined ? schema.exclusiveMinimum + 1 : schema.minimum;
  const max = schema.exclusiveMaximum !== undefined ? schema.exclusiveMaximum - 1 : schema.maximum;

  const clamp = (n: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n));

  // Sequence numbers (sceneNumber, shotNumber, ...) must be unique per array element —
  // derive them from the element's own index rather than a constant, or every scene/shot
  // in a fabricated array would collide on the same DB unique constraint.
  if (/(scene|shot)number$/i.test(label)) {
    const index = nearestArrayIndex(path);
    return clamp((index ?? 0) + 1);
  }

  if (lower.includes("agemin")) return clamp(4);
  if (lower.includes("agemax")) return clamp(7);
  // Most specific first: a per-scene/shot duration is seconds-of-screen-time (tens of
  // seconds), NOT the same magnitude as a whole episode's target length — conflating them
  // previously made every scene "480 seconds" and inflated mock generation cost 10-20x.
  if (lower.includes("durationestimateseconds")) return clamp(30);
  if (lower.includes("short") && (lower.includes("durationseconds") || lower.includes("targetseconds"))) return clamp(45);
  if (lower.includes("durationseconds") || lower.includes("targetseconds") || lower === "duration") return clamp(480);
  if (lower.includes("perweek")) return clamp(3);
  if (lower.includes("priority")) return clamp(3);
  // Check/quality scores default to a plausible mid-high value rather than the schema's
  // bare minimum (0), which otherwise makes every mock QualityReview look like a failure.
  if (lower === "score" || lower.endsWith("score")) return clamp(78);
  if (min !== undefined) return min;
  return clamp(1);
}

function titleCase(s: string): string {
  return s
    .split(" ")
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join(" ");
}
