export type OrtModule = typeof import("onnxruntime-web");
export type OrtInferenceSession = import("onnxruntime-web").InferenceSession;
export type OrtSessionOptions = import("onnxruntime-web").InferenceSession.SessionOptions;
export type OrtTensor = import("onnxruntime-web").Tensor;

const SESSION_OPTIONS: OrtSessionOptions = {
  executionProviders: ["wasm"],
  graphOptimizationLevel: "all",
};

let ortPromise: Promise<OrtModule> | null = null;
const sessionCache = new Map<string, Promise<OrtInferenceSession>>();

/**
 * Lazily loads onnxruntime-web only when the user invokes an ML feature.
 * Clears the cached promise on failure so subsequent calls can retry.
 */
export async function getOrt(): Promise<OrtModule> {
  if (!ortPromise) {
    ortPromise = import("onnxruntime-web")
      .then((ort) => {
        // Single-threaded WASM avoids requiring Cross-Origin-Isolation headers on Vercel.
        ort.env.wasm.numThreads = 1;
        return ort;
      })
      .catch((err: unknown) => {
        ortPromise = null;
        throw err;
      });
  }
  return ortPromise;
}

async function fetchModelBytes(modelUrl: string): Promise<Uint8Array | string> {
  if (typeof fetch !== "function") {
    return modelUrl;
  }

  const response = await fetch(modelUrl);
  if (!response.ok) {
    throw new Error(`ML model unavailable at ${modelUrl} (HTTP ${response.status}).`);
  }

  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  if (contentType.includes("text/html")) {
    throw new Error(`ML model not found at ${modelUrl}.`);
  }

  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength === 0) {
    throw new Error(`ML model at ${modelUrl} is empty.`);
  }

  return bytes;
}

/**
 * Loads and caches an ONNX InferenceSession from a static /models/*.onnx URL.
 */
export async function loadSession(modelUrl: string): Promise<OrtInferenceSession> {
  const cached = sessionCache.get(modelUrl);
  if (cached) {
    return cached;
  }

  const pending = (async () => {
    const [ort, modelSource] = await Promise.all([getOrt(), fetchModelBytes(modelUrl)]);
    return typeof modelSource === "string"
      ? ort.InferenceSession.create(modelSource, SESSION_OPTIONS)
      : ort.InferenceSession.create(modelSource, SESSION_OPTIONS);
  })();

  sessionCache.set(modelUrl, pending);
  try {
    return await pending;
  } catch (err) {
    if (sessionCache.get(modelUrl) === pending) {
      sessionCache.delete(modelUrl);
    }
    throw err;
  }
}

/**
 * Releases a cached session's WASM resources and removes it from the cache.
 */
export async function releaseSession(modelUrl: string): Promise<void> {
  const pending = sessionCache.get(modelUrl);
  if (!pending) return;

  sessionCache.delete(modelUrl);
  let session: OrtInferenceSession;
  try {
    session = await pending;
  } catch {
    // Initialization failure was already surfaced to the loadSession caller.
    return;
  }
  await session.release?.();
}

/**
 * Helper to wrap a Float32Array in an ONNX Tensor.
 */
export async function createFloatTensor(
  data: Float32Array,
  dims: readonly number[],
): Promise<OrtTensor> {
  const ort = await getOrt();
  return new ort.Tensor("float32", data, dims);
}
