// Sherpaw wraps Sherpa-ONNX in WASM. These paths can only be served from the local asset cache.
const modules = './parakeet-runtime/index.js';
const models = './parakeet-model/';
const paths = ['encoder.int8.onnx', 'decoder.int8.onnx', 'joiner.int8.onnx', 'tokens.txt'];
let recognizer;

async function prepare() {
  const {OfflineRecognizer, initASRModule} = await import(modules);
  const module = await initASRModule();
  const written = [];
  try {
    for (const name of paths) {
      const response = await fetch(models + name);
      if (!response.ok) throw new Error(`Missing cached Parakeet file: ${name}`);
      module.FS_createDataFile('/', name, new Uint8Array(await response.arrayBuffer()), true, false, true);
      written.push(name);
    }
    const [encoder, decoder, joiner, tokens] = paths.map(name => '/' + name);
    recognizer = new OfflineRecognizer({
      featConfig: {sampleRate: 16000, featureDim: 80},
      modelConfig: {transducer: {encoder,decoder,joiner}, tokens, provider: 'cpu', numThreads: 1, debug: 0},
      decodingMethod: 'greedy_search',
    }, module);
    if (!recognizer.handle) throw new Error('Parakeet could not load on this device.');
  } finally {
    // These models are self-contained. ONNX Runtime has loaded them before returning.
    for (const name of written) module.FS_unlink('/' + name);
  }
}

self.onmessage = async ({data: {id, action, audio}}) => {
  try {
    if (action === 'prepare') {
      if (!recognizer) await prepare();
      self.postMessage({id, ok: true});
    } else if (action === 'transcribe' && recognizer) {
      const started = performance.now();
      const stream = recognizer.createStream();
      try {
        stream.acceptWaveform(16000, audio);
        recognizer.decode(stream);
        const text = recognizer.getResult(stream).text?.trim() ?? '';
        self.postMessage({id, ok: true, text, duration: (performance.now() - started) / 1000});
      } finally { stream.free(); }
    } else {
      throw new Error('Parakeet is not ready.');
    }
  } catch (error) {
    self.postMessage({id, ok: false, message: error?.message || String(error)});
  }
};
