export type OrtModule = typeof import("onnxruntime-web");
export type OrtInferenceSession = import("onnxruntime-web").InferenceSession;
export type OrtTensor = import("onnxruntime-web").Tensor;

let ortPromise: Promise<OrtModule> | null = null;
const sessionCache = new Map<string, Promise<OrtInferenceSession>>();

/**
 * Lazily loads onnxruntime-web only when the user invokes an ML feature.
 */
export async function getOrt(): Promise<OrtModule> {
  if (!ortPromise) {
    ortPromise = import("onnxruntime-web").then((ort) => {
      // Single-threaded WASM avoids requiring Cross-Origin-Isolation headers on Vercel.
      ort.env.wasm.numThreads = 1;
      return ort;
    });
  }
  return ortPromise;
}

/**
 * Loads and caches an ONNX InferenceSession from a static /models/*.onnx URL.
 */
export async function loadSession(modelUrl: string): Promise<OrtInferenceSession> {
  const cached = sessionCache.get(modelUrl);
  if (cached) {
    return cached;
  }

  const pending = getOrt().then((ort) =>
    ort.InferenceSession.create(modelUrl, {
      executionProviders: ["wasm"],
      graphOptimizationLevel: "all",
    }),
  );

  sessionCache.set(modelUrl, pending);
  try {
    return await pending;
  } catch (err) {
    sessionCache.delete(modelUrl);
    throw err;
  }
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
