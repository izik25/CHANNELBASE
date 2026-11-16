import { describe, expect, it } from "vitest";
import { wavDurationSeconds } from "../voice/openai.js";
import { fitNumber, fitOption, pickField, type ModelInfo } from "../util/replicate.js";

function wav(seconds: number, sampleRate = 24000, channels = 1, bytesPerSample = 2): Buffer {
  const dataSize = Math.round(seconds * sampleRate * channels * bytesPerSample);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + dataSize, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * channels * bytesPerSample, 28);
  header.writeUInt16LE(channels * bytesPerSample, 32);
  header.writeUInt16LE(bytesPerSample * 8, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(dataSize, 40);
  return Buffer.concat([header, Buffer.alloc(dataSize)]);
}

describe("wavDurationSeconds", () => {
  it("reads the length from the header", () => {
    expect(wavDurationSeconds(wav(3.5))).toBe(3.5);
  });

  it("handles streamed WAVs whose data size is a placeholder", () => {
    const buffer = wav(2);
    buffer.writeUInt32LE(0xffffffff, 40);
    expect(wavDurationSeconds(buffer)).toBe(2);
  });

  it("returns null for non-WAV data", () => {
    expect(wavDurationSeconds(Buffer.from("ID3 not a wav file at all, just some mp3 bytes........"))).toBeNull();
  });
});

describe("Replicate schema fitting", () => {
  const model: ModelInfo = {
    owner: "o",
    name: "n",
    versionId: "v",
    required: ["prompt"],
    input: {
      prompt: { type: "string" },
      start_image: { type: "string", format: "uri" },
      duration: { type: "integer", enum: [5, 10] },
      resolution: { type: "string", enum: ["480p", "720p", "1080p"] },
      seconds: { type: "integer", minimum: 2, maximum: 8 },
    },
  };

  it("finds the model's image field", () => {
    expect(pickField(model, ["first_frame_image", "start_image", "image"])).toBe("start_image");
    expect(pickField(model, ["image"])).toBeUndefined();
  });

  it("snaps durations to what the model accepts", () => {
    expect(fitNumber(model.input.duration, 7)).toBe(5);
    expect(fitNumber(model.input.duration, 9)).toBe(10);
    expect(fitNumber(model.input.seconds, 12)).toBe(8);
    expect(fitNumber(model.input.seconds, 3.6)).toBe(4);
  });

  it("only sends options the model offers", () => {
    expect(fitOption(model.input.resolution, "720p")).toBe("720p");
    expect(fitOption({ type: "string", enum: ["540p", "1080p"] }, "720p")).toBeUndefined();
    expect(fitOption(undefined, "16:9")).toBeUndefined();
  });
});
