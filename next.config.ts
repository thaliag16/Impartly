import type { NextConfig } from "next";

const ONNX = "node_modules/onnxruntime-node/bin/napi-v3";

const nextConfig: NextConfig = {
  // kokoro-js imports Node's file modules even in its browser entry. In the
  // browser they are never called, so point them at an empty module.
  turbopack: {
    resolveAlias: {
      "fs/promises": { browser: "./lib/empty.ts" },
      path: { browser: "./lib/empty.ts" },
    },
  },
  // The speech packages load native code and must not be bundled.
  serverExternalPackages: ["kokoro-js", "@huggingface/transformers", "onnxruntime-node", "sharp"],
  // The voice test runs the speech model on several CPU threads, which browsers
  // only allow on pages that opt in to cross-origin isolation.
  poweredByHeader: false,
  async headers() {
    return [
      {
        // Every page: no framing (clickjacking), no MIME sniffing, a tight referrer, and only the microphone this app uses.
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "microphone=(self), camera=(), geolocation=()" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
        ],
      },
      {
        // The service worker: always checked for a new version (polish iteration 3).
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
        ],
      },
      {
        source: "/spike/voice",
        headers: [
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          { key: "Cross-Origin-Embedder-Policy", value: "require-corp" },
        ],
      },
      {
        // ONNX Runtime's WASM files, copied from the pinned package at build
        // (scripts/copy-ort-runtime.mjs) so no runtime code comes from a CDN. The
        // version is in the path, so they can be cached for good. The policy headers
        // let an isolated page's worker load them (and start threads from the .mjs).
        source: "/onnxruntime/:path*",
        headers: [
          { key: "Cross-Origin-Embedder-Policy", value: "require-corp" },
          { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
          { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
      {
        // An isolated page may only start a worker whose script carries the
        // same policy, so the app's own script files declare it too.
        source: "/_next/static/:path*",
        headers: [
          { key: "Cross-Origin-Embedder-Policy", value: "require-corp" },
          { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
        ],
      },
    ];
  },
  // File tracing misses files that are loaded at run time rather than imported:
  // the speech runtime's shared library and Kokoro's voice files.
  outputFileTracingIncludes: {
    "/api/speech-test": [
      `${ONNX}/linux/x64/libonnxruntime.so.1`,
      `${ONNX}/linux/x64/libonnxruntime_providers_shared.so`,
      "node_modules/kokoro-js/voices/**",
    ],
  },
  // Keep the function small: drop GPU libraries (343 MB) and other platforms' binaries.
  outputFileTracingExcludes: {
    "/api/speech-test": [
      `${ONNX}/linux/x64/libonnxruntime_providers_cuda.so`,
      `${ONNX}/linux/x64/libonnxruntime_providers_tensorrt.so`,
      `${ONNX}/linux/arm64/**`,
      `${ONNX}/darwin/**`,
      `${ONNX}/win32/**`,
    ],
  },
};

export default nextConfig;
