import { z } from "zod";

/**
 * Renders a Zod schema as a compact TypeScript-style type for an LLM prompt, so a real
 * model knows the exact JSON shape to return: field names, nesting, enum values, which
 * fields are optional and array/string minimums. Without it the model only hears "return
 * JSON" and invents its own field names, which then fail validation.
 *
 * Built on Zod's own JSON Schema export (input side, since the model writes the input that
 * gets parsed: fields with a default are optional), so it never reads Zod's internals.
 */
export function describeSchema(schema: z.ZodType): string {
  const json = z.toJSONSchema(schema, {
    io: "input",
    // Transforms, dates and the like can't be expressed in JSON Schema; describe them loosely
    // instead of throwing.
    unrepresentable: "any",
    override: (ctx) => {
      if (ctx.zodSchema._zod.def.type === "date") Object.assign(ctx.jsonSchema, { type: "string", format: "date" });
    },
  }) as JsonSchema;
  return render(json, 0);
}

interface JsonSchema {
  type?: string | string[];
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema | JsonSchema[];
  prefixItems?: JsonSchema[];
  additionalProperties?: JsonSchema | boolean;
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  allOf?: JsonSchema[];
  enum?: unknown[];
  const?: unknown;
  minItems?: number;
  maxItems?: number;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  format?: string;
  pattern?: string;
  $ref?: string;
}

const FORMATS: Record<string, string> = { uri: "URL", email: "email", "date-time": "ISO datetime", date: "ISO date" };

function render(schema: JsonSchema, depth: number): string {
  const desc = schema.description ? ` /* ${schema.description} */` : "";
  return renderType(schema, depth) + desc;
}

function renderType(schema: JsonSchema, depth: number): string {
  const pad = "  ".repeat(depth + 1);
  const close = "  ".repeat(depth);

  if (schema.$ref) return "any";
  if (schema.const !== undefined) return JSON.stringify(schema.const);
  if (schema.enum) return schema.enum.map((v) => JSON.stringify(v)).join(" | ");

  const union = schema.anyOf ?? schema.oneOf;
  if (union) return union.map((option) => render(option, depth)).join(" | ");
  if (schema.allOf?.length === 1) return render(schema.allOf[0]!, depth);

  const type = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : [];
  if (type.length > 1) return type.map((t) => renderType({ ...schema, type: t }, depth)).join(" | ");

  switch (type[0]) {
    case "object": {
      const properties = schema.properties ?? {};
      if (!Object.keys(properties).length && schema.additionalProperties && typeof schema.additionalProperties === "object") {
        return `Record<string, ${render(schema.additionalProperties, depth)}>`;
      }
      const required = new Set(schema.required ?? []);
      const fields = Object.entries(properties).map(([key, value]) => `${pad}${key}${required.has(key) ? "" : "?"}: ${render(value, depth + 1)};`);
      return `{\n${fields.join("\n")}\n${close}}`;
    }
    case "array": {
      if (schema.prefixItems) return `[${schema.prefixItems.map((item) => render(item, depth)).join(", ")}]`;
      const items = Array.isArray(schema.items) ? `[${schema.items.map((item) => render(item, depth)).join(", ")}]` : `Array<${schema.items ? render(schema.items, depth) : "any"}>`;
      const bounds = [schema.minItems ? `at least ${schema.minItems}` : "", schema.maxItems !== undefined ? `at most ${schema.maxItems}` : ""].filter(Boolean).join(", ");
      return `${items}${bounds ? ` /* ${bounds} items */` : ""}`;
    }
    case "string": {
      const notes = [
        schema.minLength ? `min ${schema.minLength} chars` : "",
        schema.maxLength !== undefined ? `max ${schema.maxLength} chars` : "",
        schema.format ? (FORMATS[schema.format] ?? schema.format) : "",
        schema.pattern && !schema.format ? "pattern" : "",
      ].filter(Boolean);
      return `string${notes.length ? ` /* ${notes.join(", ")} */` : ""}`;
    }
    case "number":
    case "integer": {
      const notes = [
        type[0] === "integer" ? "integer" : "",
        // .int() adds the safe-integer range on its own; that's noise for the model.
        schema.minimum !== undefined && schema.minimum !== Number.MIN_SAFE_INTEGER ? `>= ${schema.minimum}` : "",
        schema.exclusiveMinimum !== undefined ? `> ${schema.exclusiveMinimum}` : "",
        schema.maximum !== undefined && schema.maximum !== Number.MAX_SAFE_INTEGER ? `<= ${schema.maximum}` : "",
        schema.exclusiveMaximum !== undefined ? `< ${schema.exclusiveMaximum}` : "",
      ].filter(Boolean);
      return `number${notes.length ? ` /* ${notes.join(", ")} */` : ""}`;
    }
    case "boolean":
      return "boolean";
    case "null":
      return "null";
    default:
      return "any";
  }
}
