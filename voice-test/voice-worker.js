import {MODEL} from './manifest.js';

let model;
async function initialize() {
  if (model) return;
  const {env, pipeline} = await import('./voice-runtime/transformers.min.js');
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = new URL('./voice-models/', self.location.href).href;
  env.useBrowserCache = false;
  env.backends.onnx.wasm.numThreads = 1;
  env.backends.onnx.wasm.proxy = false;
  env.backends.onnx.wasm.wasmPaths = new URL('./voice-runtime/', self.location.href).href;
  model = await pipeline('automatic-speech-recognition', MODEL, {device: 'wasm', dtype: 'q8'});
}

self.onmessage = async ({data}) => {
  const {id, action, audio} = data;
  try {
    if (action === 'prepare') {
      await initialize();
      self.postMessage({id, ok: true});
    } else if (action === 'transcribe' && model) {
      const started = performance.now();
      const result = await model(audio, {
        chunk_length_s: 25,
        stride_length_s: 4,
        return_timestamps: false,
        do_sample: false,
        max_new_tokens: 128,
      });
      self.postMessage({id, ok: true, text: result.text.trim(), duration: (performance.now() - started) / 1000});
    } else {
      throw new Error('Voice is not ready.');
    }
  } catch (error) {
    self.postMessage({id, ok: false, message: error?.message || String(error)});
  }
};
