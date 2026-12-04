// The short, falling sweeps distinguish a pass from the rising major arpeggio.
const cues = {
  ready: [{ hz: 523, to: 659, duration: 0.15, level: 0.18 }],
  three: [{ hz: 330, duration: 0.16 }],
  two: [{ hz: 415, duration: 0.16 }],
  one: [{ hz: 523, duration: 0.16 }],
  go: [{ hz: 784, to: 1175, duration: 0.25 }],
  correct: [
    { hz: 659, duration: 0.13 },
    { hz: 831, at: 0.075, duration: 0.15 },
    { hz: 988, at: 0.15, duration: 0.22 },
  ],
  pass: [
    { hz: 247, to: 175, duration: 0.13, wave: 'sawtooth' },
    { hz: 196, to: 139, at: 0.155, duration: 0.19, wave: 'sawtooth' },
  ],
  tick: [{ hz: 990, to: 560, duration: 0.065, level: 0.16 }],
  urgent: [
    { hz: 1250, to: 740, duration: 0.07, level: 0.18 },
    { hz: 1250, to: 740, at: 0.13, duration: 0.07, level: 0.18 },
  ],
  finish: [
    { hz: 784, duration: 0.14 },
    { hz: 659, at: 0.12, duration: 0.14 },
    { hz: 523, at: 0.24, duration: 0.35 },
  ],
};

let context;
let finishing = false;
const playing = new Map();

const voiceNames = ['three', 'two', 'one', 'go'];
const voices = new Map();
let loadingVoices;

function prepareVoices() {
  if (loadingVoices) return loadingVoices;
  const missing = voiceNames.filter((name) => !voices.has(name));
  if (!missing.length) return Promise.resolve();
  let decoder = context;
  try {
    const Offline = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
    if (Offline) decoder = new Offline(1, 1, 22050);
  } catch {}
  if (!decoder) return Promise.resolve();

  loadingVoices = Promise.all(
    missing.map(async (name) => {
      try {
        const url = new URL(`../public/audio/${name}.wav`, import.meta.url);
        const response = await fetch(url);
        if (response.ok) voices.set(name, await decoder.decodeAudioData(await response.arrayBuffer()));
      } catch {
        // A missing or undecodable recording uses its own synthesized pitch.
      }
    }),
  ).finally(() => {
    loadingVoices = undefined;
  });
  return loadingVoices;
}

prepareVoices();

export function beginRoundAudio() {
  releaseRoundAudio();
  const Audio = window.AudioContext || window.webkitAudioContext;
  if (!Audio) return;
  try {
    context = new Audio();
    context.onstatechange = () => {
      if (context.state === 'running') return;
      if (finishing) releaseRoundAudio();
      else silenceCues();
    };
    // Both resuming and starting a source occur inside the original Start tap.
    // A suspended context queues the blip and plays it once its clock starts.
    if (context.state !== 'running') context.resume().catch(() => {});
    scheduleCue('ready');
    // A very slow first connection must not hold the game at Start indefinitely.
    let timeout;
    return Promise.race([
      prepareVoices(),
      new Promise((resolve) => {
        timeout = setTimeout(resolve, 800);
      }),
    ]).finally(() => clearTimeout(timeout));
  } catch {
    releaseRoundAudio();
  }
}

export function releaseRoundAudio() {
  silenceCues();
  finishing = false;
  if (context) {
    context.onstatechange = null;
    if (context.state !== 'closed') context.close().catch(() => {});
    context = undefined;
  }
}

function stopChannel(channel) {
  const sources = playing.get(channel);
  if (!sources) return;
  for (const source of sources) {
    source.disconnect();
    source.stop();
  }
  playing.delete(channel);
}

export function silenceCues() {
  for (const channel of playing.keys()) stopChannel(channel);
}

export function playCue(name) {
  if (!context || !cues[name]) return;
  if (context.state !== 'running') {
    if (name === 'finish') releaseRoundAudio();
    else {
      context.resume().catch(() => {});
      // Schedule a current count even if the Start tap is still resuming audio.
      // The next count, a pause, or a cancellation always stops the prior source.
      if (voiceNames.includes(name)) scheduleCue(name);
    }
    return;
  }
  scheduleCue(name);
}

function scheduleCue(name) {
  const notes = cues[name];
  finishing = name === 'finish';
  // Clock pulses can sound alongside an answer. Each channel replaces its own
  // previous cue so rapid taps cannot stack dozens of notes.
  const channel = name === 'ready' ? 'tap' : name === 'tick' || name === 'urgent' ? 'clock' : 'game';
  stopChannel(channel);
  const sources = new Set();
  playing.set(channel, sources);
  const now = context.currentTime;
  function track(source, nodes) {
    sources.add(source);
    source.onended = () => {
      source.disconnect();
      for (const node of nodes) node.disconnect();
      sources.delete(source);
      if (sources.size === 0 && playing.get(channel) === sources) {
        playing.delete(channel);
        if (name === 'finish') releaseRoundAudio();
      }
    };
  }

  const clip = voices.get(name);
  if (clip) {
    const source = context.createBufferSource();
    source.buffer = clip;
    const gain = context.createGain();
    gain.gain.value = 0.8;
    source.connect(gain).connect(context.destination);
    track(source, [gain]);
    source.start(now);
    return;
  }
  for (const { hz, to = hz, wave = 'triangle', at = 0, duration, level = 0.22 } of notes) {
    const start = now + at;
    const end = start + duration;
    const source = context.createOscillator();
    const envelope = context.createGain();
    source.type = wave;
    source.frequency.setValueAtTime(hz, start);
    source.frequency.exponentialRampToValueAtTime(to, end);
    envelope.gain.setValueAtTime(0, start);
    envelope.gain.linearRampToValueAtTime(level, start + 0.008);
    envelope.gain.exponentialRampToValueAtTime(level * 0.65, start + duration * 0.55);
    envelope.gain.exponentialRampToValueAtTime(0.001, end);
    source.connect(envelope);
    let filter;
    if (wave === 'sawtooth') {
      filter = context.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 1350;
      filter.Q.value = 0.7;
      envelope.connect(filter).connect(context.destination);
    } else {
      envelope.connect(context.destination);
    }
    track(source, filter ? [envelope, filter] : [envelope]);
    source.start(start);
    source.stop(end);
  }
}
