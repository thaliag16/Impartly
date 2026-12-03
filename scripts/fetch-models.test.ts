import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  discover,
  gitBlobSha1,
  isAllowedHost,
  isAllowedModelFile,
  isPinned,
  readPins,
  sha256Bytes,
  verifyModel,
} from "./fetch-models.mjs";

const REV = "a".repeat(40);

describe("model pin rules", () => {
  it("accepts only ONNX, safetensors and JSON files, never pickle formats or path tricks", () => {
    for (const ok of ["onnx/model_quantized.onnx", "model.safetensors", "config.json"]) {
      expect(isAllowedModelFile(ok)).toBe(true);
    }
    for (const bad of ["model.pt", "model.pth", "model.bin", "weights.pkl", "x.ckpt", "../x.onnx", "/etc/x.json"]) {
      expect(isAllowedModelFile(bad)).toBe(false);
    }
  });

  it("downloads only from Hugging Face's own hosts over HTTPS", () => {
    expect(isAllowedHost("https://huggingface.co/x/y/resolve/abc/config.json")).toBe(true);
    expect(isAllowedHost("https://cas-bridge.xethub.hf.co/abc")).toBe(true);
    expect(isAllowedHost("http://huggingface.co/x")).toBe(false);
    expect(isAllowedHost("https://hf-mirror.com/x")).toBe(false);
    expect(isAllowedHost("https://huggingface.co.evil.example/x")).toBe(false);
  });

  it("treats a branch name or a missing hash as unpinned", () => {
    const file = { path: "config.json", sha256: "b".repeat(64) };
    expect(isPinned({ repo: "o/r", revision: REV, files: [file] })).toBe(true);
    expect(isPinned({ repo: "o/r", revision: "main", files: [file] })).toBe(false);
    expect(isPinned({ repo: "o/r", revision: REV, files: [{ path: "config.json", sha256: null }] })).toBe(false);
    expect(isPinned({ repo: "o/r", revision: REV, files: [] })).toBe(false);
  });

  it("computes git blob ids the way git does", () => {
    // `printf 'hello\n' | git hash-object --stdin`
    expect(gitBlobSha1(Buffer.from("hello\n"))).toBe("ce013625030ba8dba906f756967f9e9ca394464a");
  });

  it("lists every Kokoro file the app loads, all of allowed types", async () => {
    const { kokoro } = await readPins();
    expect(kokoro.repo).toBe("onnx-community/Kokoro-82M-v1.0-ONNX");
    // onnx/model.onnx: the full-precision weights the graphics-chip (WebGPU) path loads.
    expect(kokoro.files.map((file: { path: string }) => file.path).sort()).toEqual(
      ["config.json", "onnx/model.onnx", "onnx/model_quantized.onnx", "tokenizer.json", "tokenizer_config.json"],
    );
    for (const file of kokoro.files) expect(isAllowedModelFile(file.path)).toBe(true);
  });
});

describe("discover (trust on first use)", () => {
  const configBytes = Buffer.from('{"model_type":"style_text_to_speech_2"}');
  const weightBytes = Buffer.from("pretend onnx weights");
  const OTHER = "c".repeat(40);

  // A stand-in for the Hub: the model info API and the files at one commit.
  function fakeHub(options: { commit?: string; lfs?: string; files?: Record<string, Buffer> } = {}) {
    const commit = options.commit ?? REV;
    const files = options.files ?? { "config.json": configBytes, "onnx/model.onnx": weightBytes };
    const requested: string[] = [];
    const download = async (url: string) => {
      requested.push(url);
      const info = /\/api\/models\/o\/r\/revision\/([^?]+)\?blobs=true$/.exec(url);
      if (info) {
        return Buffer.from(
          JSON.stringify({
            sha: info[1] === "main" ? OTHER : commit,
            siblings: [
              { rfilename: "config.json", blobId: gitBlobSha1(files["config.json"]) },
              { rfilename: "onnx/model.onnx", lfs: { sha256: options.lfs ?? sha256Bytes(files["onnx/model.onnx"]) } },
            ],
          }),
        );
      }
      const file = new RegExp(`/o/r/resolve/${commit}/(.+)$`).exec(url);
      if (file && files[file[1]]) return files[file[1]];
      throw new Error(`HTTP 404 for ${url}`);
    };
    return { download, requested };
  }

  const partlyPinned = () => ({
    repo: "o/r",
    revision: REV,
    files: [{ path: "config.json", sha256: sha256Bytes(configBytes) }, { path: "onnx/model.onnx" }],
  });

  it("adds a file to a pinned model at the pinned commit, never main, and still never passes", async () => {
    const hub = fakeHub();
    const out = await discover(partlyPinned(), { download: hub.download, log: () => undefined });
    expect(out.ok).toBe(false);
    expect(out.revision).toBe(REV);
    expect(out.files).toEqual([
      { path: "config.json", sha256: sha256Bytes(configBytes), bytes: configBytes.length, crossCheck: "matches Hub git blob SHA-1", existing: true },
      { path: "onnx/model.onnx", sha256: sha256Bytes(weightBytes), bytes: weightBytes.length, crossCheck: "matches Hub LFS SHA-256", existing: false },
    ]);
    expect(hub.requested.some((u) => u.includes("/revision/main"))).toBe(false);
    expect(hub.requested.filter((u) => u.includes("/resolve/")).every((u) => u.includes(`/resolve/${REV}/`))).toBe(true);
  });

  it("refuses when the Hub answers for another commit than the pinned one", async () => {
    const hub = fakeHub({ commit: OTHER });
    await expect(discover(partlyPinned(), { download: hub.download, log: () => undefined })).rejects.toThrow(/commit/);
  });

  it("refuses bytes that do not match the Hub's LFS SHA-256", async () => {
    const hub = fakeHub({ lfs: "d".repeat(64) });
    await expect(discover(partlyPinned(), { download: hub.download, log: () => undefined })).rejects.toThrow(/LFS SHA-256/);
  });

  it("refuses when a file that is already pinned no longer matches its pin", async () => {
    const hub = fakeHub();
    const model = partlyPinned();
    model.files[0].sha256 = "e".repeat(64);
    await expect(discover(model, { download: hub.download, log: () => undefined })).rejects.toThrow(/existing pin/);
  });

  it("resolves main to a commit only for a model with no pinned revision", async () => {
    const hub = fakeHub({ commit: OTHER });
    const out = await discover({ repo: "o/r", revision: null, files: [{ path: "config.json" }] }, { download: hub.download, log: () => undefined });
    expect(out.revision).toBe(OTHER);
    expect(hub.requested[0]).toMatch(/\/revision\/main\?blobs=true$/);
  });
});

describe("verifyModel", () => {
  let dir = "";
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  async function setup(content: string) {
    dir = await mkdtemp(join(tmpdir(), "impartly-models-"));
    await mkdir(join(dir, "o/r"), { recursive: true });
    await writeFile(join(dir, "o/r/config.json"), content);
  }

  it("passes when every pinned file is present with the right SHA-256", async () => {
    await setup("{}");
    const model = { repo: "o/r", revision: REV, files: [{ path: "config.json", sha256: sha256Bytes(Buffer.from("{}")) }] };
    expect(await verifyModel(model, dir)).toEqual({ ok: true, problems: [] });
  });

  it("fails on a changed file, a missing file, or an unpinned model", async () => {
    await setup('{"tampered":true}');
    const good = sha256Bytes(Buffer.from("{}"));
    const changed = await verifyModel({ repo: "o/r", revision: REV, files: [{ path: "config.json", sha256: good }] }, dir);
    expect(changed.ok).toBe(false);
    expect(changed.problems[0]).toMatch(/SHA-256 mismatch/);

    const missing = await verifyModel({ repo: "o/r", revision: REV, files: [{ path: "tokenizer.json", sha256: good }] }, dir);
    expect(missing.problems).toEqual(["tokenizer.json: missing"]);

    const unpinned = await verifyModel({ repo: "o/r", revision: null, files: [{ path: "config.json", sha256: null }] }, dir);
    expect(unpinned.ok).toBe(false);
  });
});
