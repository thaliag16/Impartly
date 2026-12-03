import { describe, expect, it } from "vitest";
import { mirrorPath } from "./model-mirror.mjs";

const kokoro = { repo: "onnx-community/Kokoro-82M-v1.0-ONNX", revision: "1939ad2a8e416c0acfeecc08a694d14ef25f2231" };
const base = `/${kokoro.repo}/resolve/${kokoro.revision}`;

describe("the benchmark's model mirror serves only the pinned repository at the pinned commit", () => {
  it("maps pinned-commit paths to repository paths", () => {
    expect(mirrorPath(`${base}/onnx/model_quantized.onnx`, kokoro)).toBe("onnx/model_quantized.onnx");
    expect(mirrorPath(`${base}/voices/af_heart.bin`, kokoro)).toBe("voices/af_heart.bin");
  });

  it("refuses main, another commit, another repository and path tricks", () => {
    expect(mirrorPath(`/${kokoro.repo}/resolve/main/config.json`, kokoro)).toBeNull();
    expect(mirrorPath(`/${kokoro.repo}/resolve/${"a".repeat(40)}/config.json`, kokoro)).toBeNull();
    expect(mirrorPath(`/someone/else/resolve/${kokoro.revision}/config.json`, kokoro)).toBeNull();
    expect(mirrorPath(`${base}/../../etc/passwd`, kokoro)).toBeNull();
    expect(mirrorPath(`${base}/%2e%2e/secret`, kokoro)).toBeNull();
    expect(mirrorPath("/__health", kokoro)).toBeNull();
  });
});
