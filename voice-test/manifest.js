// Only public code and model weights are downloaded. Recorded audio is never fetched or uploaded.
const hf = 'https://huggingface.co/onnx-community/whisper-tiny.en/resolve/794207fec2761281fe63a23a94b7e9f53a4efbc1/';
const cdn = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/';
export const SHELL_CACHE = 'time-receipt-voice-shell-v3';
export const ASSET_CACHE = 'time-receipt-voice-assets-v1';
export const MODEL = 'whisper-tiny.en';
export const assets = [
  ['voice-runtime/transformers.min.js', cdn + 'transformers.min.js', 888173, 'text/javascript'],
  ['voice-runtime/ort-wasm-simd-threaded.jsep.mjs', cdn + 'ort-wasm-simd-threaded.jsep.mjs', 44484, 'text/javascript'],
  ['voice-runtime/ort-wasm-simd-threaded.jsep.wasm', cdn + 'ort-wasm-simd-threaded.jsep.wasm', 21596019, 'application/wasm'],
  ...[
    ['config.json', 2197],
    ['generation_config.json', 1646],
    ['preprocessor_config.json', 339],
    ['tokenizer.json', 2405679],
    ['tokenizer_config.json', 282662],
    ['onnx/encoder_model_quantized.onnx', 10124993],
    ['onnx/decoder_model_merged_quantized.onnx', 30718858],
  ].map(([path, size]) => ['voice-models/' + MODEL + '/' + path, hf + path, size, path.endsWith('.json') ? 'application/json' : 'application/octet-stream']),
].map(([path, url, size, type]) => ({path, url, size, type}));
export const sizeMB = Math.ceil(assets.reduce((sum, asset) => sum + asset.size, 0) / 1e6);

const parakeetHF = 'https://huggingface.co/punitd/sherpa-onnx-nemo-parakeet_tdt_transducer_110m-en-36000-int8/resolve/66a4fa70643dc7ce25c9b38b2f87e1b35ddad33d/';
const sherpaw = 'https://cdn.jsdelivr.net/npm/@sherpaw/asr@0.3.0/dist/';
export const parakeetAssets = [
  ['parakeet-runtime/index.js', sherpaw + 'index.js', 52833, 'text/javascript'],
  ['parakeet-runtime/asr-B3QtWJoU.js', sherpaw + 'asr-B3QtWJoU.js', 96808, 'text/javascript'],
  ['parakeet-runtime/tokens-wFJ0vjND.js', sherpaw + 'tokens-wFJ0vjND.js', 5114, 'text/javascript'],
  ['parakeet-runtime/prebuilt/asr.wasm', sherpaw + 'prebuilt/asr.wasm', 13788938, 'application/wasm'],
  ...[
    ['encoder.int8.onnx', 131113202],
    ['decoder.int8.onnx', 3955863],
    ['joiner.int8.onnx', 1411403],
    ['tokens.txt', 9953],
  ].map(([name, size]) => ['parakeet-model/' + name, parakeetHF + name, size, 'application/octet-stream']),
].map(([path, url, size, type]) => ({path, url, size, type}));
