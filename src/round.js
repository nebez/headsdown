const radians = Math.PI / 180;

export async function requestMotion() {
  const orientation = window.DeviceOrientationEvent;
  if (!orientation) return 'unavailable';
  if (typeof orientation.requestPermission !== 'function') return 'granted';
  try {
    return await orientation.requestPermission();
  } catch {
    return 'denied';
  }
}

export function listenForTilts(callback) {
  let neutral = null;
  let armed = false;

  function reset() {
    neutral = null;
    armed = false;
  }

  function onOrientation({ beta, gamma }) {
    if (document.hidden || !Number.isFinite(beta) || !Number.isFinite(gamma)) return;
    // The screen normal's vertical component is independent of compass heading
    // and which edge of the phone is up. Positive elevation means screen face up.
    const vertical = Math.cos(beta * radians) * Math.cos(gamma * radians);
    const elevation = Math.asin(vertical) / radians;
    if (neutral === null) {
      // A phone on a table or in a lap should never score the opening card.
      if (Math.abs(elevation) > 25) return;
      neutral = Math.max(-12, Math.min(12, elevation));
      armed = true;
      return;
    }

    const tilt = elevation - neutral;
    if (Math.abs(tilt) <= 18) armed = true;
    if (armed && Math.abs(tilt) >= 37) {
      armed = false;
      callback(tilt < 0 ? 'correct' : 'pass');
    }
  }

  window.addEventListener('deviceorientation', onOrientation);
  document.addEventListener('visibilitychange', reset);
  return () => {
    window.removeEventListener('deviceorientation', onOrientation);
    document.removeEventListener('visibilitychange', reset);
  };
}

export class RoundSession {
  constructor({ words, seconds, onTick, onCard, onResult, onEnd }) {
    this.words = [...words];
    this.seconds = seconds;
    this.onTick = onTick;
    this.onCard = onCard;
    this.onResult = onResult;
    this.onEnd = onEnd;
    this.results = [];
    this.state = 'ready';
    this.lastTick = null;
    this.updateClock = this.updateClock.bind(this);
  }

  start() {
    if (this.state !== 'ready') return;
    for (let i = this.words.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [this.words[i], this.words[j]] = [this.words[j], this.words[i]];
    }
    this.state = 'playing';
    this.deadline = Date.now() + this.seconds * 1000;
    if (!this.words.length) {
      this.finish();
      return;
    }
    document.addEventListener('visibilitychange', this.updateClock);
    this.updateClock();
    if (this.state === 'playing') this.onCard(this.words[0]);
  }

  updateClock() {
    clearTimeout(this.timer);
    if (this.state !== 'playing') return;
    const msLeft = Math.max(0, this.deadline - Date.now());
    const secondsLeft = Math.ceil(msLeft / 1000);
    if (secondsLeft !== this.lastTick) {
      this.lastTick = secondsLeft;
      this.onTick(secondsLeft);
    }
    if (msLeft === 0) {
      this.finish();
    } else if (this.state === 'playing') {
      this.timer = setTimeout(this.updateClock, msLeft - (secondsLeft - 1) * 1000);
    }
  }

  pause() {
    if (this.state !== 'playing') return false;
    this.remainingMs = this.deadline - Date.now();
    if (this.remainingMs <= 0) {
      this.updateClock();
      return false;
    }
    this.state = 'paused';
    clearTimeout(this.timer);
    return true;
  }

  resume() {
    if (this.state !== 'paused') return false;
    this.deadline = Date.now() + this.remainingMs;
    this.state = 'playing';
    this.updateClock();
    return true;
  }

  mark(outcome) {
    if (this.state !== 'playing' || (outcome !== 'correct' && outcome !== 'pass')) return false;
    if (Date.now() >= this.deadline) {
      this.updateClock();
      return false;
    }
    const result = { word: this.words[this.results.length], outcome };
    this.results.push(result);
    this.onResult(result);
    if (this.state !== 'playing') return true;
    if (this.results.length === this.words.length) {
      this.finish();
    } else {
      this.onCard(this.words[this.results.length]);
    }
    return true;
  }

  finish() {
    if (this.state !== 'playing' && this.state !== 'paused') return;
    this.stop();
    this.onEnd([...this.results]);
  }

  stop() {
    clearTimeout(this.timer);
    document.removeEventListener('visibilitychange', this.updateClock);
    this.state = 'finished';
  }
}
