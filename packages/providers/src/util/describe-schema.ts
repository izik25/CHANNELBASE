import type { ZodTypeAny } from "zod";

/**
 * Renders a Zod (v3) schema as a compact TypeScript-style type for an LLM prompt, so a real
 * model knows the exact JSON shape to return: field names, nesting, enum values, which
 * fields are optional and array/string minimums. Without it the model only hears "return
 * JSON" and invents its own field names, which then fail validation.
 */
export function describeSchema(schema: ZodTypeAny): string {
  return render(schema, 0);
}

function render(schema: ZodTypeAny, depth: number): string {
  const def = (schema as { _def: Record<string, any> })._def;
  const pad = "  ".repeat(depth + 1);
  const close = "  ".repeat(depth);
  const desc = typeof schema.description === "string" ? ` /* ${schema.description} */` : "";

  switch (def.typeName) {
    case "ZodObject": {
      const shape = typeof def.shape === "function" ? def.shape() : def.shape;
      const fields = Object.entries(shape as Record<string, ZodTypeAny>).map(([key, value]) => {
        const optional = isOptional(value);
        return `${pad}${key}${optional ? "?" : ""}: ${render(unwrapOptional(value), depth + 1)};`;
      });
      return `{\n${fields.join("\n")}\n${close}}${desc}`;
    }
    case "ZodArray": {
      const min = def.minLength?.value;
      const max = def.maxLength?.value;
      const bounds = [min !== undefined ? `at least ${min}` : "", max !== undefined ? `at most ${max}` : ""].filter(Boolean).join(", ");
      return `Array<${render(def.type, depth)}>${bounds ? ` /* ${bounds} items */` : ""}${desc}`;
    }
    case "ZodString": {
      const checks = (def.checks ?? []) as { kind: string; value?: number }[];
      const notes = checks
        .map((c) => (c.kind === "min" && c.value ? `min ${c.value} chars` : c.kind === "max" ? `max ${c.value} chars` : c.kind === "url" ? "URL" : c.kind === "email" ? "email" : c.kind === "datetime" ? "ISO datetime" : c.kind === "regex" ? "pattern" : ""))
        .filter(Boolean);
      return `string${notes.length ? ` /* ${notes.join(", ")} */` : ""}${desc}`;
    }
    case "ZodNumber": {
      const checks = (def.checks ?? []) as { kind: string; value?: number; inclusive?: boolean }[];
      const notes = checks.map((c) => (c.kind === "int" ? "integer" : c.kind === "min" ? `${c.inclusive === false ? ">" : ">="} ${c.value}` : c.kind === "max" ? `${c.inclusive === false ? "<" : "<="} ${c.value}` : "")).filter(Boolean);
      return `number${notes.length ? ` /* ${notes.join(", ")} */` : ""}${desc}`;
    }
    case "ZodBoolean":
      return `boolean${desc}`;
    case "ZodDate":
      return `string /* ISO date */${desc}`;
    case "ZodEnum":
      return (def.values as string[]).map((v) => JSON.stringify(v)).join(" | ") + desc;
    case "ZodNativeEnum":
      return Object.values(def.values as Record<string, string | number>)
        .filter((v) => typeof v === "string")
        .map((v) => JSON.stringify(v))
        .join(" | ");
    case "ZodLiteral":
      return JSON.stringify(def.value);
    case "ZodUnion":
    case "ZodDiscriminatedUnion": {
      const options = (Array.isArray(def.options) ? def.options : [...(def.options as Map<unknown, ZodTypeAny>).values()]) as ZodTypeAny[];
      return options.map((o) => render(o, depth)).join(" | ");
    }
    case "ZodRecord":
      return `Record<string, ${render(def.valueType, depth)}>`;
    case "ZodTuple":
      return `[${(def.items as ZodTypeAny[]).map((i) => render(i, depth)).join(", ")}]`;
    case "ZodOptional":
    case "ZodDefault":
      return render(def.innerType, depth);
    case "ZodNullable":
      return `${render(def.innerType, depth)} | null`;
    case "ZodEffects":
      return render(def.schema, depth);
    case "ZodPipeline":
      return render(def.in, depth);
    case "ZodLazy":
      return render(def.getter(), depth);
    case "ZodBranded":
    case "ZodReadonly":
    case "ZodCatch":
      return render(def.type ?? def.innerType, depth);
    default:
      return "any";
  }
}

function isOptional(schema: ZodTypeAny): boolean {
  const name = (schema as { _def: { typeName: string } })._def.typeName;
  return name === "ZodOptional" || name === "ZodDefault";
}

function unwrapOptional(schema: ZodTypeAny): ZodTypeAny {
  return schema;
}
