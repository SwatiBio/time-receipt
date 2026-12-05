import {ASSET_CACHE, assets, sizeMB} from './manifest.js';

const get = (id) => document.getElementById(id);
const setup = get('setup');
const record = get('record');
const status = get('status');
const progress = get('progress');
const timer = get('timer');
const player = get('playback');
const local = (path) => new URL(path, import.meta.url).href;
const totalSize = assets.reduce((sum, {size}) => sum + size, 0);
let worker, pending, requestId = 0;
let stream, recorder, audioContext, clip, recordedAt, timerId, playbackURL;
let phase = 'starting';

function describe(message) { status.textContent = message; }
function details(error) { return error?.message || String(error); }
function recordingUI(on) {
  record.textContent = on ? 'Stop recording' : 'Record';
  record.toggleAttribute('data-recording', on);
  timer.hidden = !on;
  if (!on) clearInterval(timerId);
}
function clearResult() {
  if (playbackURL) {
    player.pause();
    player.removeAttribute('src');
    player.load();
    URL.revokeObjectURL(playbackURL);
    playbackURL = undefined;
  }
  get('transcript').textContent = '';
  get('timing').textContent = '';
  get('result').hidden = true;
}

function preparePlayback(pcm) {
  const dataSize = pcm.length * 2;
  const wav = new DataView(new ArrayBuffer(44 + dataSize));
  const fourCC = (offset, name) => {
    for (let i = 0; i < 4; i += 1) wav.setUint8(offset + i, name.charCodeAt(i));
  };
  fourCC(0, 'RIFF'); wav.setUint32(4, 36 + dataSize, true); fourCC(8, 'WAVE');
  fourCC(12, 'fmt '); wav.setUint32(16, 16, true); wav.setUint16(20, 1, true);
  wav.setUint16(22, 1, true); wav.setUint32(24, 16000, true); wav.setUint32(28, 32000, true);
  wav.setUint16(32, 2, true); wav.setUint16(34, 16, true);
  fourCC(36, 'data'); wav.setUint32(40, dataSize, true);
  for (let i = 0; i < pcm.length; i += 1) {
    const sample = Math.max(-1, Math.min(1, pcm[i]));
    wav.setInt16(44 + i * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
  }
  playbackURL = URL.createObjectURL(new Blob([wav.buffer], {type: 'audio/wav'}));
  player.src = playbackURL;
}

async function waitForOfflineController() {
  if (!isSecureContext || !('serviceWorker' in navigator) || !('caches' in window)) {
    throw new Error('Open this page in a regular Chrome tab over HTTPS.');
  }
  await navigator.serviceWorker.register('./sw.js', {type: 'module', updateViaCache: 'none'});
  if (navigator.serviceWorker.controller) return;
  await new Promise((resolve, reject) => {
    const done = () => {
      clearTimeout(timeout);
      navigator.serviceWorker.removeEventListener('controllerchange', check);
    };
    const check = () => {
      if (navigator.serviceWorker.controller) { done(); resolve(); }
    };
    const timeout = setTimeout(() => { done(); reject(new Error('Offline setup did not start. Reload this page and try again.')); }, 12000);
    navigator.serviceWorker.addEventListener('controllerchange', check);
    check();
  });
}

function getWorker() {
  if (worker) return worker;
  worker = new Worker('./voice-worker.js', {type: 'module'});
  worker.onmessage = ({data}) => {
    if (!pending || data.id !== pending.id) return;
    const task = pending;
    pending = undefined;
    clearTimeout(task.timeout);
    if (data.ok) task.resolve(data);
    else task.reject(new Error(data.message));
  };
  worker.onerror = ({message}) => {
    const task = pending;
    pending = undefined;
    clearTimeout(task?.timeout);
    task?.reject(new Error(message || 'The on-device speech worker stopped.'));
    worker?.terminate();
    worker = undefined;
  };
  return worker;
}

function askWorker(action, audio) {
  const w = getWorker();
  const id = ++requestId;
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      pending = undefined;
      w.terminate();
      worker = undefined;
      reject(new Error('The speech model took too long on this device.'));
    }, 120000);
    pending = {id, timeout, resolve, reject};
    w.postMessage({id, action, audio}, audio ? [audio.buffer] : []);
  });
}

async function warmUp() {
  phase = 'loading';
  setup.disabled = true;
  describe('Loading the speech model on this device…');
  await askWorker('prepare');
  phase = 'ready';
  setup.hidden = true;
  record.disabled = false;
  record.setAttribute('data-primary', '');
  describe('Ready to record. Speech stays on this device.');
}

async function download() {
  if (phase !== 'needs-setup') return;
  phase = 'downloading';
  setup.disabled = true;
  progress.hidden = false;
  progress.max = totalSize;
  progress.value = 0;
  try {
    const cache = await caches.open(ASSET_CACHE);
    let completed = 0;
    for (const {path, url, size, type} of assets) {
      const stored = local(path);
      if (!await cache.match(stored)) {
        describe(`Downloading voice files · ${Math.round(completed / totalSize * 100)}% saved`);
        const response = await fetch(url, {credentials: 'omit', referrerPolicy: 'no-referrer'});
        if (!response.ok || !response.body) throw new Error(`Could not download ${path.split('/').at(-1)} (HTTP ${response.status}).`);
        await cache.put(stored, new Response(response.body, {headers: {'Content-Type': type}}));
      }
      completed += size;
      progress.value = completed;
    }
    progress.hidden = true;
    await warmUp();
  } catch (error) {
    progress.hidden = true;
    phase = 'needs-setup';
    setup.disabled = false;
    describe(`Setup could not finish. ${details(error)}`);
  }
}

function stopMic() {
  stream?.getTracks().forEach((track) => track.stop());
  stream = undefined;
}
async function releaseAudio() {
  const context = audioContext;
  audioContext = undefined;
  if (context && context.state !== 'closed') await context.close().catch(() => {});
}
function startTimer() {
  recordedAt = performance.now();
  const update = () => {
    const seconds = Math.floor((performance.now() - recordedAt) / 1000);
    timer.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  };
  update();
  timerId = setInterval(update, 250);
}
async function pcm16k(blob) {
  const decoded = await audioContext.decodeAudioData(await blob.arrayBuffer());
  const frames = Math.max(1, Math.ceil(decoded.duration * 16000));
  const offline = new OfflineAudioContext(1, frames, 16000);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start();
  const resampled = await offline.startRendering();
  return Float32Array.from(resampled.getChannelData(0));
}

async function startRecording() {
  phase = 'permission';
  record.disabled = true;
  clearResult();
  try {
    audioContext = new AudioContext();
    await audioContext.resume();
    describe('Waiting for microphone access…');
    stream = await navigator.mediaDevices.getUserMedia({audio: {channelCount: 1}, video: false});
    const chunks = [];
    recorder = new MediaRecorder(stream);
    clip = new Promise((resolve) => {
      recorder.ondataavailable = ({data}) => { if (data.size) chunks.push(data); };
      recorder.onstop = () => resolve(new Blob(chunks, {type: recorder?.mimeType || chunks[0]?.type}));
      recorder.onerror = () => resolve(null);
    });
    recorder.start();
    phase = 'recording';
    record.disabled = false;
    recordingUI(true);
    startTimer();
    describe('Recording locally. Tap Stop recording when finished.');
  } catch (error) {
    stopMic();
    await releaseAudio();
    phase = 'ready';
    record.disabled = false;
    describe(error.name === 'NotAllowedError' ? 'Microphone access was not allowed. Check the site permissions in Chrome and try again.' : `Could not open the microphone. ${details(error)}`);
  }
}

async function stopAndTranscribe() {
  phase = 'transcribing';
  record.disabled = true;
  recordingUI(false);
  describe('Transcribing on this device…');
  try {
    if (recorder.state !== 'inactive') recorder.stop();
    stopMic();
    const blob = await clip;
    if (!blob?.size) throw new Error('No audio was captured. Try recording again.');
    const pcm = await pcm16k(blob);
    const clipTime = pcm.length / 16000;
    preparePlayback(pcm);
    get('timing').textContent = `${clipTime.toFixed(1)} s of audio`;
    await releaseAudio();
    if (clipTime < 0.4) throw new Error('That clip was too short. Try speaking a full task.');
    const result = await askWorker('transcribe', pcm);
    get('transcript').textContent = result.text || 'No words recognized.';
    get('timing').textContent = `${clipTime.toFixed(1)} s of audio · ${result.duration.toFixed(1)} s to transcribe`;
    get('result').hidden = false;
    describe(result.text ? 'Transcript ready.' : 'No speech recognized. You can try again.');
  } catch (error) {
    describe(details(error));
    if (playbackURL) {
      get('transcript').textContent = 'No transcript available.';
      get('result').hidden = false;
    }
  } finally {
    stopMic();
    await releaseAudio();
    clip = undefined;
    recorder = undefined;
    if (worker) {
      phase = 'ready';
      record.disabled = false;
    } else {
      phase = 'needs-setup';
      setup.hidden = false;
      setup.disabled = false;
      setup.textContent = 'Reload voice model';
    }
  }
}

async function start() {
  try {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder || !window.AudioContext || !window.OfflineAudioContext) {
      throw new Error('Open this HTTPS page in an up-to-date Chrome browser to record.');
    }
    await waitForOfflineController();
    const cache = await caches.open(ASSET_CACHE);
    const found = await Promise.all(assets.map(({path}) => cache.match(local(path))));
    if (found.every(Boolean)) { await warmUp(); return; }
    phase = 'needs-setup';
    setup.textContent = `Download voice files (about ${sizeMB} MB)`;
    setup.setAttribute('data-primary', '');
    setup.disabled = false;
    describe('The microphone stays off until you tap Record. Use Wi-Fi for setup if your data plan is limited.');
  } catch (error) {
    describe(details(error));
    if (phase === 'loading') {
      phase = 'needs-setup';
      setup.disabled = false;
      setup.textContent = 'Retry loading voice';
    }
  }
}

setup.addEventListener('click', download);
record.addEventListener('click', () => {
  if (phase === 'ready') void startRecording();
  else if (phase === 'recording') void stopAndTranscribe();
});
get('clear').addEventListener('click', () => { clearResult(); (record.disabled ? setup : record).focus(); });
window.addEventListener('pagehide', () => {
  if (recorder?.state === 'recording') recorder.stop();
  stopMic();
  void releaseAudio();
  clearInterval(timerId);
  clearTimeout(pending?.timeout);
  worker?.terminate();
  clearResult();
});
window.addEventListener('pageshow', (event) => { if (event.persisted) location.reload(); });
void start();
