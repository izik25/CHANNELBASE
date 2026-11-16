import { createLogger } from "@channelbase/logger";
import { ProviderRequestError } from "../errors.js";

const log = createLogger("provider:replicate");

const BASE_URL = "https://api.replicate.com/v1";
const POLL_INTERVAL_MS = 4000;

export interface SchemaProperty {
  type?: string;
  enum?: (string | number)[];
  allOf?: { $ref?: string; enum?: (string | number)[] }[];
  minimum?: number;
  maximum?: number;
  default?: unknown;
  format?: string;
}

export interface ModelInfo {
  owner: string;
  name: string;
  versionId: string | null;
  /** The model's Input schema properties; empty when Replicate doesn't publish one. */
  input: Record<string, SchemaProperty>;
  required: string[];
}

interface Prediction {
  id: string;
  status: "starting" | "processing" | "succeeded" | "failed" | "canceled";
  output?: unknown;
  error?: string | null;
  metrics?: { predict_time?: number };
}

/**
 * Minimal Replicate HTTP client shared by the video and music adapters: reads a model's
 * input schema (so adapters fill whatever fields that model actually takes), uploads
 * input files, runs a prediction and waits for it.
 */
export class ReplicateClient {
  private readonly models = new Map<string, Promise<ModelInfo>>();

  constructor(
    private readonly apiToken: string,
    private readonly providerName: string,
  ) {
    if (!apiToken) throw new Error(`${providerName} requires a Replicate API token.`);
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return { Authorization: `Bearer ${this.apiToken}`, ...extra };
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(`${BASE_URL}${path}`, { ...init, headers: { ...this.headers(), ...(init.headers as Record<string, string>) } });
    if (!res.ok) throw new ProviderRequestError(this.providerName, `Replicate ${init.method ?? "GET"} ${path} failed (${res.status}): ${(await res.text()).slice(0, 800)}`);
    return (await res.json()) as T;
  }

  /** "owner/name" or "owner/name:version". Cached per process. */
  getModel(ref: string): Promise<ModelInfo> {
    let cached = this.models.get(ref);
    if (!cached) {
      cached = this.loadModel(ref);
      cached.catch(() => this.models.delete(ref));
      this.models.set(ref, cached);
    }
    return cached;
  }

  private async loadModel(ref: string): Promise<ModelInfo> {
    const [slug, pinnedVersion] = ref.split(":");
    const [owner, name] = (slug ?? "").split("/");
    if (!owner || !name) throw new Error(`Invalid Replicate model "${ref}" — expected "owner/name".`);

    type VersionJson = { id: string; openapi_schema?: { components?: { schemas?: Record<string, { properties?: Record<string, SchemaProperty>; required?: string[] } & Record<string, unknown>> } } };
    const version = pinnedVersion
      ? await this.request<VersionJson>(`/models/${owner}/${name}/versions/${pinnedVersion}`)
      : (await this.request<{ latest_version?: VersionJson | null }>(`/models/${owner}/${name}`)).latest_version ?? null;

    const schemas = version?.openapi_schema?.components?.schemas ?? {};
    const inputSchema = schemas.Input ?? {};
    const input: Record<string, SchemaProperty> = {};
    for (const [key, prop] of Object.entries(inputSchema.properties ?? {})) {
      // Enum fields are usually declared as allOf: [{ $ref: "#/components/schemas/duration" }].
      const refName = prop.allOf?.[0]?.$ref?.split("/").pop();
      const referenced = refName ? (schemas[refName] as SchemaProperty | undefined) : undefined;
      input[key] = { ...prop, enum: prop.enum ?? referenced?.enum, type: prop.type ?? referenced?.type };
    }
    return { owner, name, versionId: version?.id ?? null, input, required: inputSchema.required ?? [] };
  }

  /** Uploads a file Replicate's models can read; returns its URL. */
  async uploadFile(body: Buffer, filename: string, contentType: string): Promise<string> {
    const form = new FormData();
    form.append("content", new Blob([new Uint8Array(body)], { type: contentType }), filename);
    const file = await this.request<{ urls?: { get?: string } }>("/files", { method: "POST", body: form });
    if (!file.urls?.get) throw new ProviderRequestError(this.providerName, "Replicate file upload returned no URL.");
    return file.urls.get;
  }

  /** Runs a prediction to completion and returns its output URLs. */
  async run(model: ModelInfo, input: Record<string, unknown>, timeoutMs: number): Promise<{ urls: string[]; predictionId: string; predictSeconds?: number }> {
    const created = model.versionId
      ? await this.request<Prediction>("/predictions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version: model.versionId, input }) })
      : await this.request<Prediction>(`/models/${model.owner}/${model.name}/predictions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ input }) });
    log.info({ predictionId: created.id, model: `${model.owner}/${model.name}` }, "Replicate prediction created");

    const deadline = Date.now() + timeoutMs;
    let prediction = created;
    while (prediction.status === "starting" || prediction.status === "processing") {
      if (Date.now() > deadline) {
        await this.request(`/predictions/${created.id}/cancel`, { method: "POST" }).catch(() => undefined);
        throw new ProviderRequestError(this.providerName, `Replicate prediction ${created.id} didn't finish within ${Math.round(timeoutMs / 1000)}s.`);
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
      prediction = await this.request<Prediction>(`/predictions/${created.id}`);
    }
    if (prediction.status !== "succeeded") {
      throw new ProviderRequestError(this.providerName, `Replicate prediction ${prediction.status}: ${prediction.error ?? "no error message"}`);
    }

    const urls = collectUrls(prediction.output);
    if (urls.length === 0) throw new ProviderRequestError(this.providerName, "Replicate prediction succeeded but returned no output file.");
    return { urls, predictionId: prediction.id, predictSeconds: prediction.metrics?.predict_time };
  }

  async download(url: string): Promise<Buffer> {
    // Output files on replicate.delivery are public; API file URLs need the token.
    const res = await fetch(url, url.startsWith(BASE_URL) ? { headers: this.headers() } : undefined);
    if (!res.ok) throw new ProviderRequestError(this.providerName, `Failed to download Replicate output (${res.status}).`);
    return Buffer.from(await res.arrayBuffer());
  }
}

function collectUrls(output: unknown): string[] {
  if (typeof output === "string") return /^https?:\/\//.test(output) ? [output] : [];
  if (Array.isArray(output)) return output.flatMap(collectUrls);
  if (output && typeof output === "object") return Object.values(output).flatMap(collectUrls);
  return [];
}

/** The first of `candidates` the model's schema has, if any. */
export function pickField(model: ModelInfo, candidates: string[]): string | undefined {
  return candidates.find((c) => c in model.input);
}

/** A value the field accepts that's closest to `wanted` (enum → nearest option, range → clamped). */
export function fitNumber(prop: SchemaProperty | undefined, wanted: number): number {
  const options = prop?.enum?.map(Number).filter((n) => Number.isFinite(n));
  if (options?.length) return options.reduce((best, n) => (Math.abs(n - wanted) < Math.abs(best - wanted) ? n : best));
  let value = wanted;
  if (prop?.minimum !== undefined) value = Math.max(prop.minimum, value);
  if (prop?.maximum !== undefined) value = Math.min(prop.maximum, value);
  return prop?.type === "integer" ? Math.round(value) : value;
}

/** `preferred` if the field is an enum that offers it (or isn't an enum); otherwise undefined (use the model's default). */
export function fitOption(prop: SchemaProperty | undefined, preferred: string): string | undefined {
  if (!prop) return undefined;
  if (!prop.enum) return preferred;
  return prop.enum.map(String).includes(preferred) ? preferred : undefined;
}
