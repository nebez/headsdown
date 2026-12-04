import assert from 'node:assert/strict';
import test from 'node:test';
import { listenForTilts, requestMotion, RoundSession } from '../src/round.js';

function createBrowser(t) {
  globalThis.window = new EventTarget();
  globalThis.document = new EventTarget();
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
  });
}

function turn(beta, gamma) {
  const event = Object.assign(new Event('deviceorientation'), { beta, gamma });
  window.dispatchEvent(event);
}

for (const [position, upright, down, up] of [
  ['portrait', [90, 0], [145, 0], [35, 0]],
  ['landscape left', [0, -89], [180, -35], [0, -35]],
  ['landscape right', [0, 89], [180, 35], [0, 35]],
]) {
  test(`${position} arms at the forehead and scores once per tilt`, (t) => {
    createBrowser(t);
    const scores = [];
    const detach = listenForTilts((outcome) => scores.push(outcome));
    turn(null, null);
    turn(0, 0); // On a table, screen up.
    turn(...down);
    assert.deepEqual(scores, []);
    turn(...upright);
    turn(...down);
    turn(...down);
    turn(...up); // Going to the other extreme without rearming.
    assert.deepEqual(scores, ['correct']);
    turn(...upright);
    turn(...up);
    assert.deepEqual(scores, ['correct', 'pass']);
    document.dispatchEvent(new Event('visibilitychange'));
    turn(...down);
    assert.equal(scores.length, 2);
    detach();
    turn(...upright);
    turn(...down);
    assert.equal(scores.length, 2);
  });
}

test('handles permission prompts and devices without a prompt', async (t) => {
  createBrowser(t);
  assert.equal(await requestMotion(), 'unavailable');
  window.DeviceOrientationEvent = class {};
  assert.equal(await requestMotion(), 'granted');
  window.DeviceOrientationEvent.requestPermission = async () => 'denied';
  assert.equal(await requestMotion(), 'denied');
  window.DeviceOrientationEvent.requestPermission = () => { throw new Error('blocked'); };
  assert.equal(await requestMotion(), 'denied');
});

function setupRound(t) {
  let session;
  t.after(() => session.stop());
  createBrowser(t);
  const ticks = [];
  const cards = [];
  const scores = [];
  const finishes = [];
  session = new RoundSession({
    words: ['Dog', 'Cat', 'Bear'],
    seconds: 30,
    onTick: (seconds) => ticks.push(seconds),
    onCard: (word) => cards.push(word),
    onResult: (score) => scores.push(score),
    onEnd: (results) => finishes.push(results),
  });
  return { session, ticks, cards, scores, finishes };
}

test('scores the displayed word and ends after exhausting the deck', (t) => {
  const { session, ticks, cards, scores, finishes } = setupRound(t);
  session.start();
  session.start();
  assert.deepEqual(ticks, [30]);
  assert.equal(session.mark('other'), false);
  for (const outcome of ['pass', 'correct', 'correct']) assert.ok(session.mark(outcome));
  assert.equal(new Set(cards).size, 3);
  assert.deepEqual(scores.map(({word}) => word), cards);
  assert.deepEqual(scores.map(({outcome}) => outcome), ['pass', 'correct', 'correct']);
  assert.deepEqual(finishes, [scores]);
  assert.equal(session.mark('pass'), false);
});

test('rejects inputs after a suspended tab passes the deadline', (t) => {
  const { session, ticks, finishes } = setupRound(t);
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  session.start();
  now = 31_000;
  assert.equal(session.mark('correct'), false);
  assert.deepEqual(ticks, [30, 0]);
  assert.deepEqual(finishes, [[]]);
});

test('timeout completes without input', (t) => {
  const { session, finishes } = setupRound(t);
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  session.start();
  t.mock.timers.tick(30_000);
  assert.deepEqual(finishes, [[]]);
});

test('pausing between ticks preserves the card and exact time across repeated rotations', (t) => {
  const { session, ticks, cards, scores, finishes } = setupRound(t);
  const clock = t.mock.timers;
  clock.enable({ apis: ['Date', 'setTimeout'] });
  session.start();
  session.mark('pass');
  clock.tick(20_250);
  assert.deepEqual(ticks, [30, 10]);
  assert.equal(session.pause(), true);
  clock.tick(60_000);
  document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(session.mark('correct'), false);
  assert.equal(session.pause(), false);
  assert.equal(session.resume(), true);
  assert.equal(session.resume(), false);
  clock.tick(749);
  assert.deepEqual(ticks, [30, 10]);
  assert.equal(session.pause(), true);
  clock.tick(60_000);
  session.resume();
  clock.tick(1);
  assert.deepEqual(ticks, [30, 10, 9]);
  assert.equal(cards.length, 2);
  assert.deepEqual(scores, [{ word: cards[0], outcome: 'pass' }]);
  clock.tick(8_999);
  assert.deepEqual(finishes, []);
  clock.tick(1);
  assert.deepEqual(finishes, [scores]);
  assert.equal(session.resume(), false);
});

test('pausing a round at its deadline finishes it immediately', (t) => {
  const { session, ticks, finishes } = setupRound(t);
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  session.start();
  now = 30_000;
  assert.equal(session.pause(), false);
  assert.deepEqual(ticks, [30, 0]);
  assert.deepEqual(finishes, [[]]);
  assert.equal(session.resume(), false);
});

test('ending a paused round reports the score once and cannot be resumed', (t) => {
  const { session, cards, finishes } = setupRound(t);
  session.start();
  session.mark('correct');
  session.pause();
  session.finish();
  session.finish();
  assert.deepEqual(finishes, [[{ word: cards[0], outcome: 'correct' }]]);
  assert.equal(session.resume(), false);
});

for (const state of ['playing', 'paused']) {
  test(`stopping a ${state} round silently cancels its timer`, (t) => {
    const { session, ticks, finishes } = setupRound(t);
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
    session.start();
    if (state === 'paused') session.pause();
    session.stop();
    t.mock.timers.tick(30_000);
    document.dispatchEvent(new Event('visibilitychange'));
    assert.deepEqual(ticks, [30]);
    assert.deepEqual(finishes, []);
    assert.equal(session.resume(), false);
    assert.equal(session.mark('pass'), false);
  });
}
