export async function recordMicrophone() {
  const context = new AudioContext();
  let stream, recorder, chunks = [];
  const close = async () => {
    stream?.getTracks().forEach(track => track.stop());
    if (context.state !== 'closed') await context.close().catch(() => {});
  };
  try {
    await context.resume();
    stream = await navigator.mediaDevices.getUserMedia({audio: {channelCount: 1}, video: false});
    recorder = new MediaRecorder(stream);
    const ended = new Promise((resolve) => {
      recorder.ondataavailable = ({data}) => { if (data.size) chunks.push(data); };
      recorder.onstop = () => resolve(new Blob(chunks, {type: recorder.mimeType || chunks[0]?.type}));
      recorder.onerror = () => resolve(null);
    });
    recorder.start();
    return {
      async stop() {
        try {
          if (recorder.state !== 'inactive') recorder.stop();
          stream.getTracks().forEach(track => track.stop());
          const blob = await ended;
          if (!blob?.size) throw new Error('No audio was captured. Try recording again.');
          const decoded = await context.decodeAudioData(await blob.arrayBuffer());
          const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * 16000)), 16000);
          const source = offline.createBufferSource();
          source.buffer = decoded;
          source.connect(offline.destination);
          source.start();
          return Float32Array.from((await offline.startRendering()).getChannelData(0));
        } finally { chunks = []; await close(); }
      },
      cancel() {
        recorder.ondataavailable = null;
        if (recorder.state !== 'inactive') recorder.stop();
        chunks = [];
        void close();
      },
    };
  } catch (error) { await close(); throw error; }
}

export function playbackBlob(pcm) {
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
  return new Blob([wav.buffer], {type: 'audio/wav'});
}
