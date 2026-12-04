import { decks } from './decks.js';
import { RoundSession, listenForTilts, requestMotion } from './round.js';
import { initUpdates } from './updates.js';

const $ = (selector) => document.querySelector(selector);
const paths = {
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.3a2.55 2.55 0 0 1 5 .7c0 1.8-2.6 2.1-2.6 4"/><path d="M12 17h.01"/>',
  install: '<path d="M12 3v11m-4-4 4 4 4-4M4.5 14v4.5a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V14"/>',
  share:
    '<path d="M12 15V3m-4 4 4-4 4 4M8 10H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2h-2"/>',
  sparkle: '<path d="m12 2 2.8 6.7 7.2.6-5.5 4.8 1.7 7.1-6.2-3.8-6.2 3.8 1.7-7.1L2 9.3l7.2-.6z"/>',
  play: '<path fill="currentColor" stroke="none" d="M6 4.5c0-1.3 1.4-2 2.5-1.3l12 7.5c1 .6 1 2 0 2.6l-12 7.5c-1.1.7-2.5 0-2.5-1.3z"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  cards:
    '<rect x="8" y="6" width="12" height="15" rx="2.5"/><path d="M5.5 17.5 3.7 5.9a2 2 0 0 1 1.7-2.4l9.5-1.3"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  check: '<path d="m4.5 12 5 5 10-11"/>',
  offline:
    '<path d="M7.5 18H7a4.5 4.5 0 0 1-1-8.9 6.3 6.3 0 0 1 12.1-.3A4.7 4.7 0 0 1 18 18"/><path d="m9 15 2.5 2.5L16 13"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l3.5 2"/>',
  phone: '<rect x="2" y="5" width="20" height="14" rx="3"/><path d="M5.5 11v2"/>',
  up: '<path d="M12 20V4m-6 6 6-6 6 6"/>',
  down: '<path d="M12 4v16m-6-6 6 6 6-6"/>',
  add: '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M7 12h10m-5-5v10"/>',
  chat: '<path d="M20 12a7.8 7.8 0 0 1-8.3 6.8H9l-5 2 1.2-4.4A7 7 0 0 1 3 11a8.4 8.4 0 0 1 8.6-7A8 8 0 0 1 20 12Z"/><path d="M8 10h7m-7 3h4"/>',
};
function icon(name) {
  return (
    '<svg class="icon" aria-hidden="true" focusable="false" viewBox="0 0 24 24">' + paths[name] + '</svg>'
  );
}
document
  .querySelectorAll('[data-icon]')
  .forEach((el) => el.replaceWith(document.createRange().createContextualFragment(icon(el.dataset.icon))));
const art = (deck) => './public/art/' + deck.id + '.png';
const sheet = $('#sheet');
const roundPage = $('#round-page');
const libraryPage = $('#library-page');
const search = $('#deck-search');
const deckGrid = $('#deck-grid');
let deck = decks[0];
let phase = 'library';
let seconds = 60;
try {
  const saved = Number(localStorage.getItem('headsdown:seconds'));
  if ([30, 60, 90].includes(saved)) seconds = saved;
} catch {}
let session, stopTilts, countdownTimer, feedbackTimer, audio, wakeLock;
let requestInProgress = false;
let applyUpdate = () => {};
let standingBy = null;
let lastLauncher = null;
let roundMotion;
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

function renderLibrary() {
  const query = search.value.trim().toLocaleLowerCase();
  const matches = decks.filter((item) => item.name.toLocaleLowerCase().includes(query));
  deckGrid.replaceChildren(
    ...matches.map((item) => {
      const button = document.createElement('button');
      button.className = 'deck';
      button.type = 'button';
      button.dataset.deck = item.id;
      button.setAttribute('aria-label', 'Play ' + item.name);
      button.innerHTML =
        '<span class="deck-art"><img alt="" src="' +
        art(item) +
        '"></span>' +
        '<span class="deck-body"><span><span class="deck-name"></span><span class="card-meta">' +
        icon('cards') +
        item.words.length +
        ' cards</span></span><span class="card-forward">' +
        icon('chevron') +
        '</span></span>';
      button.querySelector('.deck-name').textContent = item.name;
      button.addEventListener('click', () => setup(item, button));
      return button;
    }),
  );
  $('#deck-count').textContent = matches.length;
  $('#deck-count').setAttribute('aria-label', matches.length + ' decks');
  $('#empty-state').hidden = !!matches.length;
}
function showSheet(markup) {
  $('#sheet-inner').innerHTML =
    '<button type="button" class="sheet-close" aria-label="Close">' + icon('close') + '</button>' + markup;
  $('.sheet-close').onclick = () => sheet.close();
  if (!sheet.open) sheet.showModal();
}
function setup(item, launcher) {
  deck = item;
  if (launcher) lastLauncher = launcher;
  showSheet(
    '<div class="deck-art sheet-art" data-deck="' +
      deck.id +
      '"><img alt="" src="' +
      art(deck) +
      '"></div>' +
      '<h2 class="sheet-title" id="sheet-title"></h2><p class="sheet-desc"></p>' +
      '<fieldset><legend>Round length</legend><div class="segments">' +
      [30, 60, 90]
        .map(
          (value) =>
            '<label><input type="radio" name="seconds" value="' +
            value +
            '"' +
            (value === seconds ? ' checked' : '') +
            '><span>' +
            value +
            ' sec</span></label>',
        )
        .join('') +
      '</div></fieldset><button class="dark-btn" id="start">' +
      icon('play') +
      'Start round</button><p class="gesture-note">Tilt down for correct · Tilt up to pass</p>',
  );
  $('#sheet-title').textContent = deck.name;
  $('.sheet-desc').textContent = deck.description;
  $('#start').onclick = startGame;
}
function step(symbol, title, body) {
  return '<li>' + icon(symbol) + '<div><b>' + title + '</b><p>' + body + '</p></div></li>';
}
function help() {
  showSheet(
    '<img class="help-mark" src="./public/icons/mark.svg" alt=""><h2 id="sheet-title" class="sheet-title">How to play</h2><ol class="help-steps">' +
      step(
        'phone',
        'Face your friends',
        'Pick a deck and a timer. Hold the phone sideways to your forehead with the screen facing your friends.',
      ) +
      step(
        'chat',
        'Guess the card',
        'Your friends give clues without saying the answer. Say your guesses out loud.',
      ) +
      step(
        'down',
        'Tilt down for correct',
        'Point the screen at the floor when you get it. Tilt up toward the ceiling to pass. Return to upright for the next card.',
      ) +
      '</ol><p class="sheet-desc">You can also tap the controls or use the down and up arrow keys.</p><button class="dark-btn sheet-done">Got it</button>',
  );
  $('.sheet-done').onclick = () => sheet.close();
}
function installationHelp() {
  const apple =
    /iPhone|iPod|iPad/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const android = /Android/.test(navigator.userAgent);
  const instructions = apple
    ? step(
        'share',
        'Open the Share menu',
        'In Safari, tap Share. You may find it under the menu beside the address bar.',
      ) +
      step(
        'add',
        'Add to Home Screen',
        'Choose Add to Home Screen, enable Open as Web App if shown, then tap Add.',
      )
    : android
      ? step('install', 'Open the browser menu', 'In Chrome, tap the three-dot menu.') +
        step('add', 'Add to Home screen', 'Choose Install app or Add to Home screen, then confirm.')
      : step(
          'install',
          'Install on this computer',
          'In Chrome or Edge, choose the install icon in the address bar or the install option in the browser menu.',
        ) +
        step(
          'phone',
          'Install on a phone',
          'On iPhone, open Share in Safari and choose Add to Home Screen. On Android, open the browser menu and choose Install app or Add to Home screen.',
        );
  showSheet(
    '<img class="help-mark" src="./public/icons/mark.svg" alt=""><h2 class="sheet-title" id="sheet-title">Install Heads Down</h2>' +
      '<p class="sheet-desc">Keep all 15 decks on hand for offline play.</p><ol class="help-steps">' +
      instructions +
      '</ol><button class="dark-btn sheet-done">Got it</button>',
  );
  $('.sheet-done').onclick = () => sheet.close();
}
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  standingBy = event;
});
window.addEventListener('appinstalled', () => {
  $('#install').hidden = true;
  standingBy = null;
});
$('#install').hidden = standalone();
$('#install').onclick = async () => {
  if (!standingBy) return installationHelp();
  const prompt = standingBy;
  standingBy = null;
  try {
    await prompt.prompt();
    await prompt.userChoice;
  } catch {
    installationHelp();
  }
};
$('#help').onclick = help;
$('#featured').onclick = (event) => setup(decks[0], event.currentTarget);
search.addEventListener('input', renderLibrary);
$('#clear-search').onclick = () => {
  search.value = '';
  renderLibrary();
  search.focus();
};
sheet.addEventListener('click', (event) => {
  if (event.target === sheet) sheet.close();
});
sheet.addEventListener('close', () => {
  if (phase === 'library') applyUpdate();
});

function unlockAudio() {
  try {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    audio ??= new Audio();
    if (audio.state === 'suspended') audio.resume().catch(() => {});
  } catch {}
}
function chime(notes) {
  if (audio?.state !== 'running') return;
  notes.forEach((freq, index) => {
    const at = audio.currentTime + index * 0.09;
    const voice = audio.createOscillator();
    const gain = audio.createGain();
    voice.frequency.value = freq;
    gain.gain.setValueAtTime(0.001, at);
    gain.gain.exponentialRampToValueAtTime(0.08, at + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.14);
    voice.connect(gain).connect(audio.destination);
    voice.start(at);
    voice.stop(at + 0.15);
  });
}
async function keepAwake() {
  if (!navigator.wakeLock || document.hidden || wakeLock || !['countdown', 'play'].includes(phase)) return;
  try {
    const lock = await navigator.wakeLock.request('screen');
    if (!['countdown', 'play'].includes(phase)) {
      await lock.release();
      return;
    }
    wakeLock = lock;
    lock.addEventListener('release', () => {
      if (wakeLock === lock) wakeLock = null;
    });
  } catch {}
}
document.addEventListener('visibilitychange', keepAwake);
function cleanRound() {
  clearInterval(countdownTimer);
  clearTimeout(feedbackTimer);
  session?.stop();
  session = null;
  stopTilts?.();
  stopTilts = null;
  if (wakeLock) {
    wakeLock.release().catch(() => {});
    wakeLock = null;
  }
}
function library() {
  cleanRound();
  phase = 'library';
  roundPage.hidden = true;
  roundPage.replaceChildren();
  libraryPage.hidden = false;
  if (lastLauncher?.isConnected) lastLauncher.focus({ preventScroll: true });
  applyUpdate();
}
function gameBar() {
  return (
    '<div class="game-bar"><div class="game-deck"><img src="' +
    art(deck) +
    '" alt=""><span>' +
    deck.name +
    '</span></div>' +
    '<div class="game-tools"><span class="timer">' +
    icon('clock') +
    '<span><span id="time-left">' +
    seconds +
    '</span>s</span></span>' +
    '<button class="icon-btn quit" aria-label="End round">' +
    icon('close') +
    '</button></div></div>'
  );
}
function confirmEnd() {
  if (phase === 'countdown') return library();
  if (phase !== 'play') return;
  showSheet(
    '<h2 id="sheet-title" class="sheet-title confirm-title">End this round?</h2><p class="sheet-desc">Your guesses so far will be counted. The timer is still running.</p><div class="summary-actions"><button class="light-btn" id="continue">Keep playing</button><button class="dark-btn" id="end">End round</button></div>',
  );
  $('#continue').onclick = () => sheet.close();
  $('#end').onclick = () => {
    sheet.close();
    session?.finish();
  };
}
async function startGame(event) {
  if (requestInProgress) return;
  requestInProgress = true;
  const start = event.currentTarget;
  start.disabled = true;
  seconds = Number($('input[name=seconds]:checked').value);
  try {
    localStorage.setItem('headsdown:seconds', seconds);
  } catch {}
  unlockAudio();
  const permission = await requestMotion();
  requestInProgress = false;
  if (!sheet.open || !start.isConnected) return;
  roundMotion = permission;
  phase = 'countdown';
  sheet.close();
  cleanRound();
  libraryPage.hidden = true;
  roundPage.hidden = false;
  roundPage.dataset.deck = deck.id;
  roundPage.innerHTML =
    '<div class="game-shell">' +
    gameBar() +
    '<div class="word-panel get-ready"><img src="' +
    art(deck) +
    '" alt=""><h1 tabindex="-1">Get ready!</h1><p>Hold your phone to your forehead with the screen facing your friends.</p></div>' +
    '<div class="countdown" aria-live="polite">3</div></div>';
  $('.quit').onclick = confirmEnd;
  $('.get-ready h1').focus({ preventScroll: true });
  stopTilts = listenForTilts((outcome) => {
    if (phase === 'play' && !sheet.open) session.mark(outcome);
  });
  keepAwake();
  const startAt = Date.now() + 3000;
  countdownTimer = setInterval(() => {
    const remaining = Math.ceil((startAt - Date.now()) / 1000);
    if (remaining > 0) {
      $('.countdown').textContent = remaining;
      return;
    }
    clearInterval(countdownTimer);
    beginRound();
  }, 100);
}
function beginRound() {
  phase = 'play';
  roundPage.innerHTML =
    '<div class="game-shell playing">' +
    gameBar() +
    '<div class="word-panel"><div class="game-feedback" role="status"></div><h1 class="word" id="word" aria-live="polite" tabindex="-1"></h1></div>' +
    '<div><div class="game-controls"><button class="score-action" data-mark="pass" aria-label="Pass">' +
    icon('up') +
    'Pass</button>' +
    '<button class="score-action" data-mark="correct" aria-label="Correct">' +
    icon('down') +
    'Correct</button></div><p class="game-hint">' +
    (roundMotion === 'denied' || roundMotion === 'unavailable'
      ? 'Motion unavailable. Tap a button or use the arrow keys.'
      : 'Tilt up to pass · Tilt down for correct') +
    '</p></div></div>';
  $('.quit').onclick = confirmEnd;
  roundPage
    .querySelectorAll('[data-mark]')
    .forEach((button) => (button.onclick = () => session.mark(button.dataset.mark)));
  session = new RoundSession({
    words: deck.words,
    seconds,
    onCard(word) {
      $('#word').textContent = word;
    },
    onTick(left) {
      $('#time-left').textContent = left;
    },
    onResult({ outcome }) {
      const label = $('.game-feedback');
      label.dataset.value = outcome;
      label.textContent = outcome === 'correct' ? 'Correct!' : 'Passed';
      chime(outcome === 'correct' ? [523, 659] : [349]);
      clearTimeout(feedbackTimer);
      feedbackTimer = setTimeout(() => {
        label.textContent = '';
        delete label.dataset.value;
      }, 640);
    },
    onEnd: results,
  });
  chime([440, 554]);
  session.start();
  $('#word').focus({ preventScroll: true });
}
function results(records) {
  phase = 'results';
  if (sheet.open) sheet.close();
  cleanRound();
  chime([523, 659, 784]);
  const correct = records.filter((row) => row.outcome === 'correct').length;
  roundPage.innerHTML =
    '<section class="summary"><div class="summary-head"><img alt="" src="' +
    art(deck) +
    '">' +
    '<div class="game-label">' +
    deck.name +
    '</div><h1 tabindex="-1">Round complete</h1><div class="score-line">' +
    '<span class="result-chip">' +
    icon('check') +
    '<b id="correct-count">' +
    correct +
    '</b> correct</span>' +
    '<span class="result-chip passed">' +
    icon('up') +
    '<b id="passed-count">' +
    (records.length - correct) +
    '</b> passed</span></div></div>' +
    (records.length
      ? '<h2>Your cards</h2><ul class="results-list"></ul>'
      : '<p class="gesture-note">No cards scored this round.</p>') +
    '<div class="summary-actions"><button class="light-btn" id="return-home">Deck library</button><button class="dark-btn" id="replay">' +
    icon('play') +
    'Play again</button></div></section>';
  for (const row of records) {
    const li = document.createElement('li');
    li.append(document.createTextNode(row.word));
    const mark = document.createElement('span');
    mark.className = row.outcome;
    mark.setAttribute('aria-label', row.outcome === 'correct' ? 'Correct' : 'Passed');
    mark.innerHTML = icon(row.outcome === 'correct' ? 'check' : 'up');
    li.append(mark);
    $('.results-list').append(li);
  }
  $('#return-home').onclick = library;
  $('#replay').onclick = () => setup(deck);
  $('.summary h1').focus({ preventScroll: true });
}
window.addEventListener('keydown', (event) => {
  if (sheet.open || event.repeat || phase !== 'play') return;
  const keys = { ArrowDown: 'correct', ArrowUp: 'pass' };
  if (!keys[event.key]) return;
  event.preventDefault();
  session.mark(keys[event.key]);
});
renderLibrary();
applyUpdate = initUpdates({
  canReload: () => phase === 'library' && !sheet.open && !requestInProgress,
  onReady() {
    $('#offline-status').innerHTML = icon('offline') + 'Ready for offline play';
  },
});
