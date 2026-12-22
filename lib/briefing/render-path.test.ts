import { describe, expect, it } from "vitest";
import {
  GPU_ADAPTER_TIMEOUT_MS,
  RENDER_PATHS,
  chooseRenderPath,
  fallbackPaths,
  hasGpuAdapter,
  lazyRender,
  prepareRenderer,
  renderPathOptions,
  warmUpCheck,
  type RenderPath,
} from "./render-path";
import { createFakeRenderer } from "./fake-renderer";
import { memoryClipStore, prepareClips, type RenderSentence } from "./render-ahead";
import { assembleBriefing } from "./script";

const adapter = { features: new Set<string>() };
const gpuWith = (answer: () => Promise<unknown>) => ({ requestAdapter: answer });

describe("hasGpuAdapter", () => {
  it("is true only when the browser hands over an adapter", async () => {
    expect(await hasGpuAdapter(gpuWith(async () => adapter))).toBe(true);
    expect(await hasGpuAdapter(gpuWith(async () => null))).toBe(false);
    expect(await hasGpuAdapter(undefined)).toBe(false);
    expect(await hasGpuAdapter(null)).toBe(false);
  });

  it("is false when asking throws or never answers", async () => {
    expect(await hasGpuAdapter(gpuWith(async () => Promise.reject(new Error("GPU process crashed"))))).toBe(false);
    expect(await hasGpuAdapter(gpuWith(() => { throw new Error("sync failure"); }))).toBe(false);
    const began = Date.now();
    expect(await hasGpuAdapter(gpuWith(() => new Promise(() => undefined)), 20)).toBe(false);
    expect(Date.now() - began).toBeLessThan(1000);
    expect(GPU_ADAPTER_TIMEOUT_MS).toBeGreaterThan(0);
  });

  it("is false for something that is not a GPU object", async () => {
    expect(await hasGpuAdapter({} as never)).toBe(false);
  });
});

describe("chooseRenderPath", () => {
  // A phone's tab is killed when the full-precision model loads for the graphics chip
  // ("A problem repeatedly occurred" on iPhone, 2026-12-21; no phone row in render_log),
  // and a killed tab can't fall back. Phones and tablets go straight to the 8-bit model.
  it("on a phone or tablet, never the graphics chip, even with an adapter", async () => {
    let asked = false;
    const gpu = gpuWith(async () => ((asked = true), adapter));
    expect(await chooseRenderPath({ gpu, crossOriginIsolated: false, mobile: true })).toBe("wasm-1");
    expect(await chooseRenderPath({ gpu, crossOriginIsolated: true, mobile: true })).toBe("wasm-4");
    expect(asked, "does not even ask for an adapter").toBe(false);
  });

  it("on a desktop, still the graphics chip when there is an adapter", async () => {
    expect(await chooseRenderPath({ gpu: gpuWith(async () => adapter), crossOriginIsolated: false, mobile: false })).toBe("webgpu");
  });

  it("prefers the graphics chip when there is an adapter", async () => {
    expect(await chooseRenderPath({ gpu: gpuWith(async () => adapter), crossOriginIsolated: true })).toBe("webgpu");
    expect(await chooseRenderPath({ gpu: gpuWith(async () => adapter), crossOriginIsolated: false })).toBe("webgpu");
  });

  it("falls back to 8-bit WASM with 4 threads when cross-origin isolated, else 1 thread", async () => {
    expect(await chooseRenderPath({ gpu: gpuWith(async () => null), crossOriginIsolated: true })).toBe("wasm-4");
    expect(await chooseRenderPath({ gpu: undefined, crossOriginIsolated: true })).toBe("wasm-4");
    expect(await chooseRenderPath({ gpu: undefined, crossOriginIsolated: false })).toBe("wasm-1");
  });
});

describe("renderPathOptions and fallbackPaths", () => {
  it("map each path to the worker's device and thread count", () => {
    expect(renderPathOptions("webgpu")).toEqual({ device: "webgpu", threads: 1 });
    expect(renderPathOptions("wasm-4")).toEqual({ device: "wasm", threads: 4 });
    expect(renderPathOptions("wasm-1")).toEqual({ device: "wasm", threads: 1 });
    expect([...RENDER_PATHS]).toEqual(["webgpu", "wasm-4", "wasm-1"]);
  });

  it("list the chosen path first, then slower ones the page can still run", () => {
    expect(fallbackPaths("webgpu", true)).toEqual(["webgpu", "wasm-4", "wasm-1"]);
    expect(fallbackPaths("webgpu", false)).toEqual(["webgpu", "wasm-1"]);
    expect(fallbackPaths("wasm-4", true)).toEqual(["wasm-4", "wasm-1"]);
    expect(fallbackPaths("wasm-1", true)).toEqual(["wasm-1"]);
  });
});

/** A fake renderer: its load and render succeed or fail as told. */
function fakeRenderer(path: RenderPath, behaviour: { load?: "ok" | "fail"; samples?: Float32Array }) {
  const state = { disposed: false, loads: 0, renders: 0 };
  const render: RenderSentence = async () => {
    state.renders++;
    return { clip: { samples: behaviour.samples ?? new Float32Array([0, 0.2, -0.3, 0.1]), sampleRate: 24000 }, seconds: 0.01 };
  };
  return {
    path,
    state,
    load: async () => {
      state.loads++;
      if (behaviour.load === "fail") throw Object.assign(new Error(`${path} failed to load`), { stage: "model" });
      return { seconds: 0.1 };
    },
    render,
    dispose: () => {
      state.disposed = true;
    },
  };
}

describe("prepareRenderer", () => {
  it("uses the first path that loads and passes its check", async () => {
    const made: ReturnType<typeof fakeRenderer>[] = [];
    const out = await prepareRenderer({
      paths: ["webgpu", "wasm-4", "wasm-1"],
      create: (path) => {
        const r = fakeRenderer(path, {});
        made.push(r);
        return r;
      },
    });
    expect(out.path).toBe("webgpu");
    expect(out.failed).toEqual([]);
    expect(made).toHaveLength(1);
    expect(made[0].state.disposed).toBe(false);
  });

  it("falls back from the graphics chip to WASM when the GPU load fails, disposing the failed renderer", async () => {
    const made: ReturnType<typeof fakeRenderer>[] = [];
    const notes: string[] = [];
    const out = await prepareRenderer({
      paths: ["webgpu", "wasm-4", "wasm-1"],
      create: (path) => {
        const r = fakeRenderer(path, { load: path === "webgpu" ? "fail" : "ok" });
        made.push(r);
        return r;
      },
      onFallback: (from, error) => notes.push(`${from}: ${error.message}`),
    });
    expect(out.path).toBe("wasm-4");
    expect(out.failed).toEqual([{ path: "webgpu", message: "webgpu failed to load" }]);
    expect(notes).toEqual(["webgpu: webgpu failed to load"]);
    expect(made.map((r) => [r.path, r.state.disposed])).toEqual([
      ["webgpu", true],
      ["wasm-4", false],
    ]);
  });

  it("falls back when the warm-up check fails (silent or broken audio from the GPU)", async () => {
    const out = await prepareRenderer({
      paths: ["webgpu", "wasm-1"],
      create: (path) => fakeRenderer(path, { samples: path === "webgpu" ? new Float32Array(2400) : undefined }),
      check: (renderer, path) => (path === "webgpu" ? warmUpCheck(renderer.render) : Promise.resolve()),
    });
    expect(out.path).toBe("wasm-1");
    expect(out.failed[0].path).toBe("webgpu");
    expect(out.failed[0].message).toMatch(/silent/);
  });

  it("rejects with the last error when every path fails, after disposing them all", async () => {
    const made: ReturnType<typeof fakeRenderer>[] = [];
    await expect(
      prepareRenderer({
        paths: ["wasm-4", "wasm-1"],
        create: (path) => {
          const r = fakeRenderer(path, { load: "fail" });
          made.push(r);
          return r;
        },
      }),
    ).rejects.toMatchObject({ message: "wasm-1 failed to load", stage: "model" });
    expect(made.every((r) => r.state.disposed)).toBe(true);
  });

  it("stops at once when aborted, without trying the next path", async () => {
    const abort = new AbortController();
    const made: RenderPath[] = [];
    const out = prepareRenderer({
      paths: ["webgpu", "wasm-1"],
      create: (path) => {
        made.push(path);
        const r = fakeRenderer(path, { load: "fail" });
        abort.abort();
        return r;
      },
      signal: abort.signal,
    });
    await expect(out).rejects.toMatchObject({ name: "AbortError" });
    expect(made).toEqual(["webgpu"]);
  });

  it("refuses an empty path list", async () => {
    await expect(prepareRenderer({ paths: [], create: (p) => fakeRenderer(p, {}) })).rejects.toThrow(/no render path/i);
  });
});

describe("warmUpCheck", () => {
  const renderOf = (samples: Float32Array): RenderSentence => async () => ({ clip: { samples, sampleRate: 24000 }, seconds: 0.01 });

  it("passes real-looking audio", async () => {
    await expect(warmUpCheck(renderOf(new Float32Array([0, 0.1, -0.25, 0.05])))).resolves.toBeUndefined();
  });

  it("fails on silence, NaN, Infinity or no samples", async () => {
    await expect(warmUpCheck(renderOf(new Float32Array(100)))).rejects.toThrow(/silent/);
    await expect(warmUpCheck(renderOf(new Float32Array([0.1, NaN])))).rejects.toThrow(/not finite/);
    await expect(warmUpCheck(renderOf(new Float32Array([0.1, Infinity])))).rejects.toThrow(/not finite/);
    await expect(warmUpCheck(renderOf(new Float32Array(0)))).rejects.toThrow(/no audio/);
  });
});

describe("lazyRender: the model loads only when a sentence must be rendered", () => {
  const script = assembleBriefing([
    {
      id: "n1",
      feedId: "11111111-1111-4111-8111-111111111111",
      source: "The Invented Ledger",
      subject: "Larkspur Robotics raises a Series B",
      summary: "Larkspur Robotics raised $40 million. The round was led by Fernhill Capital.",
      partial: false,
      receivedAt: "2026-11-24T06:00:00Z",
    },
  ]);
  const subtle = globalThis.crypto.subtle;
  const counted = () => {
    let prepares = 0;
    const lazy = lazyRender(async () => {
      prepares += 1;
      return createFakeRenderer({ delayMs: 0 }).render;
    });
    return { lazy, prepares: () => prepares };
  };

  it("a first visit prepares the renderer once, however many sentences render", async () => {
    const store = memoryClipStore();
    const { lazy, prepares } = counted();
    const { report } = await prepareClips(script, { voice: "af_heart", speed: 1, store, render: lazy.render, subtle });
    expect(report.rendered).toBe(script.sentences.length);
    expect(script.sentences.length).toBeGreaterThan(1);
    expect(prepares()).toBe(1);
    expect(lazy.started()).toBe(true);
  });

  it("a fully cached reload never prepares the renderer (no model download)", async () => {
    const store = memoryClipStore();
    await prepareClips(script, { voice: "af_heart", speed: 1, store, render: counted().lazy.render, subtle });
    const { lazy, prepares } = counted();
    const { report } = await prepareClips(script, { voice: "af_heart", speed: 1, store, render: lazy.render, subtle });
    expect(report.rendered).toBe(0);
    expect(prepares()).toBe(0);
    expect(lazy.started()).toBe(false);
  });

  it("calls made at the same time share one preparation", async () => {
    const { lazy, prepares } = counted();
    await Promise.all([lazy.render("One.", "af_heart", 1), lazy.render("Two.", "af_heart", 1)]);
    expect(prepares()).toBe(1);
  });

  it("a failed preparation rejects every render with its error and is not retried", async () => {
    let prepares = 0;
    const lazy = lazyRender(async () => {
      prepares += 1;
      throw Object.assign(new Error("no model"), { stage: "model" });
    });
    await expect(lazy.render("One.", "af_heart", 1)).rejects.toThrow("no model");
    await expect(lazy.render("Two.", "af_heart", 1)).rejects.toMatchObject({ stage: "model" });
    expect(prepares).toBe(1);
  });

  it("passes each call's arguments and signal through to the prepared renderer", async () => {
    const seen: unknown[][] = [];
    const inner: RenderSentence = async (...args) => {
      seen.push(args);
      return { clip: { samples: new Float32Array(1), sampleRate: 24_000 }, seconds: 0 };
    };
    const lazy = lazyRender(async () => inner);
    const signal = new AbortController().signal;
    await lazy.render("Hello.", "bm_daniel", 1.25, signal);
    expect(seen).toEqual([["Hello.", "bm_daniel", 1.25, signal]]);
  });
});
