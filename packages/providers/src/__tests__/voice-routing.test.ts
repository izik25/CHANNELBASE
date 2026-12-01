import { describe, expect, it, vi } from "vitest";
import { ProviderRouter, type ProviderRegistry } from "../router/provider-router.js";
import { ElevenLabsVoiceProvider } from "../voice/elevenlabs.js";
import type { GenerateSpeechRequest, VoiceProvider } from "../interfaces.js";

function fakeVoice(name: string, supports?: (r: GenerateSpeechRequest) => boolean): VoiceProvider {
  return {
    name,
    isMock: false,
    supports,
    generateSpeech: vi.fn(async () => ({ status: "READY" as const, durationSeconds: 1 })),
    listVoices: vi.fn(async () => []),
  };
}

function routerWith(voice: Map<string, VoiceProvider>, chain: string[]) {
  const registry: ProviderRegistry = { llm: new Map(), image: new Map(), video: new Map(), voice, music: new Map(), publishing: new Map(), storage: {} as never, billing: {} as never };
  return new ProviderRouter(registry, () => chain);
}

const request = (over: Partial<GenerateSpeechRequest> = {}): GenerateSpeechRequest => ({ text: "Hello", voiceId: "coral", idempotencyKey: "k", ...over });

describe("voice routing", () => {
  it("skips a provider that doesn't take the request, without counting it as a failure", async () => {
    const eleven = fakeVoice("elevenlabs", (r) => r.language === "en");
    const openai = fakeVoice("openai");
    const router = routerWith(new Map([["elevenlabs", eleven], ["openai", openai]]), ["elevenlabs", "openai"]);

    expect((await router.generateSpeech(request({ language: "en" }))).provider).toBe("elevenlabs");
    const hebrew = await router.generateSpeech(request({ language: "he" }));
    expect(hebrew.provider).toBe("openai");
    expect(hebrew.attempts).toEqual([{ provider: "elevenlabs", error: "not registered" }]);
  });
});

describe("ElevenLabsVoiceProvider.supports", () => {
  const provider = new ElevenLabsVoiceProvider("key", {} as never, { languages: ["en"], voices: { boy: "boy-voice" } });

  it("takes its languages only", () => {
    expect(provider.supports(request({ language: "en" }))).toBe(true);
    expect(provider.supports(request({ language: "EN-us" }))).toBe(true);
    expect(provider.supports(request({ language: "he" }))).toBe(false);
  });

  it("picks voices by narrator and passes on children without a library voice", () => {
    expect(provider.voiceFor({ narrator: { gender: "male", age: "adult" } })).toBe("iP95p4xoKVk53GoZ742B");
    expect(provider.voiceFor({})).toBe("cgSgspJ2msm6clMCkdW9");
    expect(provider.supports(request({ language: "en", narrator: { gender: "male", age: "child" } }))).toBe(true);
    expect(provider.supports(request({ language: "en", narrator: { gender: "female", age: "child" } }))).toBe(false);
  });

  it("voices every language when it's the selected provider", () => {
    const all = new ElevenLabsVoiceProvider("key", {} as never, { languages: null });
    expect(all.supports(request({ language: "he" }))).toBe(true);
  });
});
