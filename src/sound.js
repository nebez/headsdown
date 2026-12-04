// The short, falling sweeps distinguish a pass from the rising major arpeggio.
const cues = {
  start: [
    { hz: 440, duration: 0.09 },
    { hz: 660, at: 0.1, duration: 0.17 },
  ],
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
const playing = new Map();

export function unlockAudio() {
  try {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context || context.state === 'closed') {
      context = new Audio();
      context.onstatechange = () => {
        if (context.state !== 'running') silenceCues();
      };
    }
    if (context.state !== 'running') context.resume().catch(() => {});
  } catch {
    // The game can still display each cue when the device denies audio.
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
  const notes = cues[name];
  if (!context || !notes) return;
  if (context.state !== 'running') {
    unlockAudio();
    return;
  }

  // Clock pulses can sound alongside an answer. Each channel replaces its own
  // previous cue so rapid taps cannot stack dozens of notes.
  const channel = name === 'tick' || name === 'urgent' ? 'clock' : 'game';
  stopChannel(channel);
  const sources = new Set();
  playing.set(channel, sources);
  const now = context.currentTime;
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
    sources.add(source);
    source.onended = () => {
      source.disconnect();
      envelope.disconnect();
      filter?.disconnect();
      sources.delete(source);
      if (sources.size === 0 && playing.get(channel) === sources) playing.delete(channel);
    };
    source.start(start);
    source.stop(end);
  }
}
