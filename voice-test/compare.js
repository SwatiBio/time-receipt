import {ASSET_CACHE, assets, parakeetAssets} from './manifest.js?v=3';
import {playbackBlob, recordMicrophone} from './capture.js';

const get = (id) => document.getElementById(id);
const local = (path) => new URL(path, import.meta.url).href;
const models = [
  {id:'whisper', title:'Whisper Tiny', short:'Whisper', files:assets, worker:'./voice-worker.js'},
  {id:'parakeet', title:'Parakeet 110M', short:'Parakeet', files:parakeetAssets, worker:'./parakeet-worker.js'},
];
const record = get('record'), player = get('playback'), progress = get('progress'), timer = get('timer');
const installed = new Set();
let phase = 'opening', closed = false;
let session, recordingAt, timerId, playbackURL, worker, interruptWorker;

function message(text) { get('status').textContent = text; }
function describe(error) { return error?.message || String(error); }
const selection = () => models.filter(({id}) => installed.has(id) && get('use-' + id).checked);
const sizeOf = ({files}) => files.reduce((sum, file) => sum + file.size, 0);

function updateControls() {
  const ready = phase === 'ready';
  for (const model of models) {
    const {id, short} = model;
    const available = installed.has(id);
    const download = get('download-' + id);
    download.hidden = available;
    download.disabled = !ready;
    download.textContent = `Download ${short} (about ${Math.ceil(sizeOf(model)/1e6)} MB)`;
    get('installed-' + id).hidden = !available;
    get('use-' + id).disabled = !ready || !available;
  }
  record.disabled = phase !== 'recording' && (!ready || !selection().length);
  get('clear').disabled = !ready;
}

async function readyController() {
  await navigator.serviceWorker.register('./sw.js', {type:'module', updateViaCache:'none'});
  await new Promise((resolve, reject) => {
    let channel;
    function done() {
      navigator.serviceWorker.removeEventListener('controllerchange', check);
      clearTimeout(timeout);
      channel?.port1.close();
    }
    function check() {
      const controller = navigator.serviceWorker.controller;
      if (!controller) return;
      channel?.port1.close();
      channel = new MessageChannel();
      channel.port1.onmessage = (event) => {
        if (event.data >= 3) { done(); resolve(); }
      };
      controller.postMessage('time-receipt-voice-version', [channel.port2]);
    }
    const timeout = setTimeout(() => { done(); reject(new Error('The offline page did not finish setting up. Reload while connected and try again.')); }, 20000);
    navigator.serviceWorker.addEventListener('controllerchange', check);
    check();
  });
}

async function download(model) {
  if (phase !== 'ready') return;
  phase = 'downloading';
  updateControls();
  const total = sizeOf(model);
  progress.max = total;
  progress.value = 0;
  progress.hidden = false;
  try {
    const cache = await caches.open(ASSET_CACHE);
    const stored = new Set((await cache.keys()).map(request => request.url));
    let completed = 0;
    for (const {path,url,size,type} of model.files) {
      const key = local(path);
      if (!stored.has(key)) {
        message(`Downloading ${model.short} · ${Math.floor(completed / total * 100)}% saved`);
        const response = await fetch(url, {credentials:'omit', referrerPolicy:'no-referrer'});
        if (!response.ok || !response.body) throw new Error(`Could not download ${path.split('/').at(-1)} (HTTP ${response.status}).`);
        await cache.put(key, new Response(response.body, {headers:{'Content-Type':type}}));
      }
      completed += size;
      progress.value = completed;
    }
    installed.add(model.id);
    get('use-' + model.id).checked = true;
    message(`${model.title} is downloaded. Tap Record when ready.`);
  } catch (error) {
    message(`Download stopped. Tap Download to resume. ${describe(error)}`);
  } finally {
    progress.hidden = true;
    phase = 'ready';
    updateControls();
    if (installed.has(model.id)) record.focus();
  }
}

function resetResult() {
  if (playbackURL) {
    player.pause();
    player.removeAttribute('src');
    player.load();
    URL.revokeObjectURL(playbackURL);
    playbackURL = undefined;
  }
  get('result').hidden = true;
  get('timing').textContent = '';
  for (const {id} of models) {
    get('result-' + id).hidden = true;
    get('text-' + id).textContent = '';
    get('timing-' + id).textContent = '';
  }
}

function tick() {
  const seconds = Math.floor((performance.now() - recordingAt) / 1000);
  timer.textContent = `${Math.floor(seconds/60)}:${String(seconds % 60).padStart(2,'0')}`;
}

async function startRecording() {
  phase = 'permission';
  updateControls();
  resetResult();
  message('Waiting for microphone access…');
  try {
    session = await recordMicrophone();
    if (closed) { session.cancel(); return; }
    phase = 'recording';
    record.textContent = 'Stop recording';
    record.setAttribute('data-recording','');
    recordingAt = performance.now();
    tick();
    timer.hidden = false;
    timerId = setInterval(tick, 250);
    message('Recording locally. Tap Stop recording when finished.');
  } catch (error) {
    phase = 'ready';
    message(error.name === 'NotAllowedError' ? 'Microphone access was not allowed. Check the site permissions in Chrome and try again.' : `Could not record. ${describe(error)}`);
  }
  updateControls();
}

function request(action, audio) {
  const current = worker;
  return new Promise((resolve, reject) => {
    const id = action === 'prepare' ? 1 : 2;
    function complete(error, data) {
      clearTimeout(timeout);
      current.onmessage = current.onerror = current.onmessageerror = null;
      interruptWorker = undefined;
      if (error) reject(error); else resolve(data);
    }
    const timeout = setTimeout(() => complete(new Error('This model took too long on this device.')), 120000);
    current.onmessage = ({data}) => {
      if (data.id === id) complete(data.ok ? null : new Error(data.message), data);
    };
    current.onerror = ({message: detail}) => complete(new Error(detail || 'The speech worker stopped on this device.'));
    current.onmessageerror = () => complete(new Error('The speech worker could not read the audio.'));
    interruptWorker = () => complete(new Error('Test closed.'));
    current.postMessage({id, action, audio}, audio ? [audio.buffer] : []);
  });
}

async function runModel(model, pcm) {
  const id = model.id;
  const output = get('text-' + id);
  const timing = get('timing-' + id);
  get('result-' + id).hidden = false;
  output.textContent = 'Loading the model…';
  const started = performance.now();
  try {
    worker = new Worker(model.worker, {type:'module'});
    await request('prepare');
    const loadTime = (performance.now() - started) / 1000;
    output.textContent = 'Listening to the recording…';
    const result = await request('transcribe', pcm.slice());
    output.textContent = result.text || 'No speech recognized.';
    timing.textContent = `${result.duration.toFixed(1)} s to transcribe · ${loadTime.toFixed(1)} s to load`;
    return true;
  } catch (error) {
    output.textContent = `Could not run this model. ${describe(error)}`;
    return false;
  } finally {
    // Never keep both heavy models in memory at the same time on a phone.
    worker?.terminate();
    worker = undefined;
  }
}

async function compare() {
  const picked = selection();
  phase = 'comparing';
  clearInterval(timerId);
  timer.hidden = true;
  record.textContent = 'Record';
  record.removeAttribute('data-recording');
  updateControls();
  message('Preparing the audio on this device…');
  try {
    const pcm = await session.stop();
    session = undefined;
    if (closed) return;
    if (pcm.length < 6400) throw new Error('That clip was too short. Try speaking a full task.');
    playbackURL = URL.createObjectURL(playbackBlob(pcm));
    player.src = playbackURL;
    get('result').hidden = false;
    get('timing').textContent = `${(pcm.length/16000).toFixed(1)} s of audio`;
    let completed = 0;
    for (const model of picked) {
      if (closed) return;
      message(`Running ${model.title} on this device…`);
      if (await runModel(model, pcm)) completed += 1;
    }
    message(completed === picked.length ? 'Test complete.' : 'Test finished. See the model results below.');
  } catch (error) { message(describe(error)); }
  finally {
    phase = 'ready';
    updateControls();
  }
}

async function start() {
  try {
    if (!isSecureContext || !navigator.mediaDevices?.getUserMedia || !window.MediaRecorder || !window.AudioContext || !window.OfflineAudioContext || !('serviceWorker' in navigator) || !('caches' in window)) {
      throw new Error('Open this HTTPS page in an up-to-date Chrome tab to record.');
    }
    await readyController();
    const cache = await caches.open(ASSET_CACHE);
    const stored = new Set((await cache.keys()).map(request => request.url));
    for (const model of models) {
      if (!model.files.every(({path}) => stored.has(local(path)))) continue;
      installed.add(model.id);
      get('use-' + model.id).checked = true;
    }
    phase = 'ready';
    updateControls();
    message(installed.size ? 'Select the models you want to test, then tap Record.' : 'Download a model to get started. The microphone stays off until you tap Record.');
  } catch (error) { message(describe(error)); }
}

for (const model of models) {
  get('download-' + model.id).addEventListener('click', () => void download(model));
  get('use-' + model.id).addEventListener('change', updateControls);
}
record.addEventListener('click', () => {
  if (phase === 'ready' && selection().length) void startRecording();
  else if (phase === 'recording') void compare();
});
get('clear').addEventListener('click', () => { resetResult(); record.focus(); });
window.addEventListener('pagehide', () => {
  closed = true;
  session?.cancel();
  clearInterval(timerId);
  interruptWorker?.();
  worker?.terminate();
  resetResult();
});
window.addEventListener('pageshow', (event) => { if (event.persisted) location.reload(); });
updateControls();
void start();
