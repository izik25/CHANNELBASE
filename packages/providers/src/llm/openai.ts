import OpenAI from "openai";
import type { ZodType } from "zod";
import { createLogger } from "@channelbase/logger";
import { describeSchema } from "../util/describe-schema.js";
import { reportLLMUsage } from "../usage-scope.js";
import type { AnalyzeParams, GenerateStructuredParams, GenerateTextParams, LLMProvider } from "../interfaces.js";

const log = createLogger("provider:llm:openai");

/**
 * Real LLM adapter on OpenAI's Chat Completions API. Activated by LLM_PROVIDER=openai,
 * LLM_API_KEY and LLM_MODEL (e.g. gpt-5.5).
 *
 * GPT-5 and o-series models are reasoning models: they reject `temperature`, take
 * `max_completion_tokens` (which also pays for hidden reasoning tokens, hence the
 * headroom below) and accept `reasoning_effort`. Older chat models take temperature.
 * Structured output uses JSON mode and is validated against the caller's Zod schema,
 * retrying once with the validation error when it doesn't fit.
 */
export class OpenAILLMProvider implements LLMProvider {
  readonly name = "openai";
  readonly isMock = false;
  private readonly client: OpenAI;
  private readonly reasoning: boolean;

  constructor(
    apiKey: string,
    private readonly model: string = "gpt-5.5",
    private readonly reasoningEffort: "minimal" | "low" | "medium" | "high" = "medium",
  ) {
    if (!apiKey) throw new Error("OpenAILLMProvider requires an API key. Set LLM_API_KEY.");
    this.client = new OpenAI({ apiKey, timeout: 10 * 60 * 1000, maxRetries: 2 });
    this.reasoning = /^(gpt-5|o\d)/.test(model);
  }

  private async complete(params: { systemPrompt?: string; prompt: string; maxTokens: number; temperature?: number; json: boolean }): Promise<string> {
    const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [];
    if (params.systemPrompt) messages.push({ role: "system", content: params.systemPrompt });
    messages.push({ role: "user", content: params.prompt });

    const response = await this.client.chat.completions.create({
      model: this.model,
      messages,
      ...(this.reasoning
        ? { max_completion_tokens: params.maxTokens * 4, reasoning_effort: this.reasoningEffort }
        : { max_completion_tokens: params.maxTokens, temperature: params.temperature ?? 0.7 }),
      ...(params.json ? { response_format: { type: "json_object" as const } } : {}),
    });

    reportLLMUsage({ provider: this.name, model: this.model, inputTokens: response.usage?.prompt_tokens ?? 0, outputTokens: response.usage?.completion_tokens ?? 0 });
    const choice = response.choices[0];
    const text = choice?.message?.content ?? "";
    if (choice?.finish_reason === "length") log.warn({ model: this.model }, "OpenAI response was cut off at the token limit");
    if (!text) throw new Error(`OpenAI returned an empty response (finish_reason: ${choice?.finish_reason ?? "unknown"}).`);
    return text;
  }

  async generateText({ systemPrompt, prompt, maxTokens = 2048, temperature }: GenerateTextParams): Promise<string> {
    return this.complete({ systemPrompt, prompt, maxTokens, temperature, json: false });
  }

  async analyze({ prompt, data, maxTokens = 1024 }: AnalyzeParams): Promise<string> {
    return this.generateText({ prompt: `${prompt}\n\nData:\n${JSON.stringify(data, null, 2)}`, maxTokens });
  }

  async generateStructured<T>({ systemPrompt, prompt, schema, maxTokens = 4096, temperature }: GenerateStructuredParams<T>): Promise<T> {
    const jsonInstruction =
      "Respond with ONLY a single valid JSON object of exactly this TypeScript type — these field names, nesting and " +
      "allowed values; fields marked ? may be omitted, every other field is required and must be filled in with real content:\n\n" +
      describeSchema(schema as never) +
      "\n\nNo markdown code fences, explanations or text outside the JSON object.";
    const system = [systemPrompt, jsonInstruction].filter(Boolean).join("\n\n");

    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      const retryNote =
        attempt === 0 ? "" : `\n\nYour previous response didn't match the required structure (${errorSummary(lastError)}). Return the complete JSON object again.`;
      const text = await this.complete({ systemPrompt: system, prompt: prompt + retryNote, maxTokens, temperature, json: true });
      try {
        return (schema as ZodType<T>).parse(JSON.parse(stripCodeFences(text)));
      } catch (err) {
        lastError = err;
        log.warn({ attempt, err: errorSummary(err) }, "structured generation didn't validate, retrying");
      }
    }
    throw new Error(`OpenAILLMProvider.generateStructured failed after retries: ${errorSummary(lastError)}`);
  }
}

function errorSummary(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).slice(0, 600);
}

function stripCodeFences(text: string): string {
  const trimmed = text.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  return fenceMatch ? fenceMatch[1]! : trimmed;
}
