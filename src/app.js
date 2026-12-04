import { decks } from './decks.js';
import { RoundSession, listenForTilts, requestMotion } from './round.js';
import { beginRoundAudio, playCue, releaseRoundAudio, silenceCues } from './sound.js';
import { initUpdates } from './updates.js';

const $ = (selector) => document.querySelector(selector);
const paths = {
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.3a2.55 2.55 0 0 1 5 .7c0 1.8-2.6 2.1-2.6 4"/><path d="M12 17h.01"/>',
  install: '<path d="M12 3v11m-4-4 4 4 4-4M4.5 14v4.5a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V14"/>',
  share:
    '<path d="M12 15V3m-4 4 4-4 4 4M8 10H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2h-2"/>',
  sparkle: '<path d="m12 2 2.8 6.7 7.2.6-5.5 4.8 1.7 7.1-6.2-3.8-6.2 3.8 1.7-7.1L2 9.3l7.2-.6z"/>',
  play: '<path fill="currentColor" stroke="none" d="M6 4.5c0-1.3 1.4-2 2.5-1.3l12 7.5c1 .6 1 2 0 2.6l-12 7.5c-1.1.7-2.5 0-2.5-1.3z"/>',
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
const deckGrid = $('#deck-grid');
const landscape = matchMedia('(orientation: landscape)');
const themeColor = $('meta[name="theme-color"]');
const updateNotice = $('#update-notice');
let deck = decks[0];
let phase = 'library';
let seconds = 60;
try {
  const saved = Number(localStorage.getItem('headsdown:seconds'));
  if ([30, 60, 90].includes(saved)) seconds = saved;
} catch {}
let session, stopTilts, countdownTimer, feedbackTimer, wakeLock;
const countdownWords = { 3: 'three', 2: 'two', 1: 'one' };
let countdownMs, countdownDeadline, lastCountdownDigit;
let requestInProgress = false;
let applyUpdate = () => {};
let standingBy = null;
let lastLauncher = null;
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

const updateMessages = {
  downloading: ['Downloading update…', 'You can keep playing while it downloads.', 'install'],
  ready: ['Update ready', 'Applies automatically when all games return to the deck library.', 'cards'],
  applying: ['Applying update…', 'The deck library will reopen automatically.', 'install'],
  updated: ['Game updated', 'The latest version is ready to play offline.', 'check'],
  failed: ['Update interrupted', 'You can keep playing the current version.', 'offline'],
};

function placeUpdateNotice() {
  const parent = sheet.open ? sheet : roundPage.hidden ? document.body : $('.game-bar') || $('.summary');
  if (parent && updateNotice.parentNode !== parent) parent.append(updateNotice);
}

function showUpdateNotice(state) {
  const [title, detail, symbol] = updateMessages[state];
  placeUpdateNotice();
  updateNotice.dataset.state = state;
  updateNotice.hidden = false;
  updateNotice.querySelector('.update-symbol').innerHTML = icon(symbol);
  updateNotice.querySelector('.update-title').textContent = title;
  updateNotice.querySelector('.update-detail').textContent = detail;
  updateNotice.querySelector('.update-retry').hidden = state !== 'failed';
  updateNotice.querySelector('.update-dismiss').hidden = state !== 'failed' && state !== 'updated';
  if (state === 'failed') syncUpdateConnection();
}

function syncUpdateConnection() {
  if (updateNotice.dataset.state !== 'failed') return;
  updateNotice.querySelector('.update-retry').disabled = !navigator.onLine;
  updateNotice.querySelector('.update-detail').textContent = navigator.onLine
    ? updateMessages.failed[1]
    : 'Keep playing offline. The download will retry when you reconnect.';
}
window.addEventListener('online', syncUpdateConnection);
window.addEventListener('offline', syncUpdateConnection);
updateNotice.querySelector('.update-dismiss').onclick = () => {
  updateNotice.hidden = true;
};
updateNotice.querySelector('.update-retry').onclick = async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  button.textContent = 'Retrying…';
  try {
    await applyUpdate.retry();
  } finally {
    button.textContent = 'Retry';
    syncUpdateConnection();
  }
};

function deckMeta(item, id) {
  return `<span class="deck-meta" id="${id}">
    <span class="difficulty" data-level="${item.difficulty}">${item.difficulty}</span>
    <span class="card-meta">${icon('cards')}${item.words.length} cards</span>
  </span>`;
}

function renderLibrary() {
  deckGrid.replaceChildren(
    ...decks.map((item) => {
      const button = document.createElement('button');
      button.className = 'deck';
      button.type = 'button';
      button.dataset.deck = item.id;
      button.setAttribute('aria-label', 'Play ' + item.name);
      const metaId = 'deck-meta-' + item.id;
      button.setAttribute('aria-describedby', metaId);
      button.innerHTML =
        '<span class="deck-art"><img alt="" src="' +
        art(item) +
        '"></span>' +
        '<span class="deck-body"><span><span class="deck-name"></span>' +
        deckMeta(item, metaId) +
        '</span><span class="card-forward">' +
        icon('chevron') +
        '</span></span>';
      button.querySelector('.deck-name').textContent = item.name;
      button.addEventListener('click', () => setup(item, button));
      return button;
    }),
  );
  $('#deck-count').textContent = decks.length;
  $('#deck-count').setAttribute('aria-label', decks.length + ' decks');
}
let sheetDismissal;
const sheetInner = $('#sheet-inner');
function showSheet(markup) {
  sheetDismissal = null;
  sheetInner.inert = false;
  sheetInner.innerHTML =
    '<button type="button" class="sheet-close" aria-label="Close">' + icon('close') + '</button>' + markup;
  $('.sheet-close').onclick = dismissSheet;
  if (!sheet.open) {
    sheet.showModal();
    // Give the dialog and native backdrop a starting position before they enter.
    sheet.getBoundingClientRect();
  }
  sheet.classList.add('presented');
  placeUpdateNotice();
}
function dismissSheet() {
  if (!sheet.open || sheetDismissal) return sheetDismissal;
  sheetInner.inert = true;
  sheet.classList.remove('presented');
  const transitions = sheet.getAnimations();
  if (!transitions.length) {
    sheet.close();
    return;
  }
  // Keep the native modal active through its exit. Reopening cancels this dismissal.
  const dismissal = Promise.allSettled(transitions.map((animation) => animation.finished)).then(() => {
    if (sheetDismissal !== dismissal) return;
    sheetDismissal = null;
    sheet.close();
  });
  sheetDismissal = dismissal;
  return dismissal;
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
      '<h2 class="sheet-title" id="sheet-title"></h2>' +
      deckMeta(deck, 'setup-meta') +
      '<p class="sheet-desc"></p>' +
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
      'Start round</button><p class="gesture-note"><span>Tilt down for correct · Tilt up to pass</span><span id="motion-issue" role="status" hidden></span></p>',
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
    '<div class="help-heading"><img src="./public/icons/mark.svg" alt=""><h2 id="sheet-title" class="sheet-title">How to play</h2></div><ol class="help-steps">' +
      step(
        'phone',
        'Face your friends',
        'Pick a deck and timer. Hold your phone sideways against your forehead, screen facing your friends.',
      ) +
      step(
        'chat',
        'Guess the card',
        'Your friends give clues without saying the answer. Guess out loud.',
      ) +
      step(
        'down',
        'Tilt to score',
        'Point the screen down for a correct guess or up to pass.',
      ) +
      '</ol><button class="dark-btn sheet-done">Got it</button>',
  );
  $('.sheet-done').onclick = dismissSheet;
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
      `<p class="sheet-desc">Keep all ${decks.length} decks on hand for offline play.</p><ol class="help-steps">` +
      instructions +
      '</ol><button class="dark-btn sheet-done">Got it</button>',
  );
  $('.sheet-done').onclick = dismissSheet;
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
sheet.addEventListener('click', (event) => {
  if (event.target === sheet) dismissSheet();
});
sheet.addEventListener('cancel', (event) => {
  event.preventDefault();
  dismissSheet();
});
sheet.addEventListener('close', () => {
  if (requestInProgress && !sheet.open) releaseRoundAudio();
  placeUpdateNotice();
  if (phase === 'library') applyUpdate();
});

function setGameTheme(deckId) {
  const root = document.documentElement;
  if (deckId) root.dataset.deck = deckId;
  else delete root.dataset.deck;
  themeColor.content = getComputedStyle(root).backgroundColor;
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
  clearTimeout(countdownTimer);
  countdownDeadline = null;
  clearTimeout(feedbackTimer);
  feedbackTimer = null;
  silenceCues();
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
  releaseRoundAudio();
  phase = 'library';
  setGameTheme(null);
  roundPage.hidden = true;
  roundPage.replaceChildren();
  libraryPage.hidden = false;
  placeUpdateNotice();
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
    '<div class="game-tools"><span class="timer" role="timer">' +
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
    '<h2 id="sheet-title" class="sheet-title confirm-title">End this round?</h2><p class="sheet-desc">Your guesses so far will be counted.</p><div class="summary-actions"><button class="light-btn" id="continue">Keep playing</button><button class="dark-btn" id="end">End round</button></div>',
  );
  $('#continue').onclick = dismissSheet;
  $('#end').onclick = () => session?.finish();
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
  cleanRound();
  const [, permission] = await Promise.all([beginRoundAudio(), requestMotion()]);
  requestInProgress = false;
  if (!sheet.open || sheetDismissal || !start.isConnected) {
    releaseRoundAudio();
    return;
  }
  if (permission !== 'granted' && matchMedia('(pointer: coarse)').matches) {
    releaseRoundAudio();
    const issue = $('#motion-issue');
    issue.previousElementSibling.hidden = true;
    issue.hidden = false;
    issue.textContent =
      permission === 'denied'
        ? 'Allow motion access in your browser, then tap Start round again.'
        : 'This browser cannot read device motion. Open Heads Down in a browser with motion support.';
    start.disabled = false;
    return;
  }
  await dismissSheet();
  if (sheet.open) {
    releaseRoundAudio();
    return;
  }
  phase = 'countdown';
  libraryPage.hidden = true;
  roundPage.hidden = false;
  setGameTheme(deck.id);
  countdownMs = 3000;
  lastCountdownDigit = null;
  roundPage.innerHTML = `<div class="game-shell">
    ${gameBar()}
    <section class="turn-screen" hidden>
      <div class="turn-illustration" aria-hidden="true">
        <span class="phone-outline"></span>
        <span class="turn-phone"><img src="./public/icons/mark.svg" alt=""></span>
        <svg class="turn-arrow" viewBox="0 0 60 44"><path d="M8 37C7 15 24 7 47 9m-9-7 11 8-12 8"/></svg>
      </div>
      <h1 tabindex="-1">Turn your phone</h1>
      <p>Hold it sideways to start the countdown.</p>
    </section>
    <div id="round-content">
      <section class="word-panel get-ready">
        <h1 tabindex="-1">Get ready!</h1>
        <div class="countdown" aria-live="polite">3</div>
        <p>Hold the phone to your forehead with the screen facing your friends.</p>
      </section>
    </div>
  </div>`;
  if (updateNotice.dataset.state === 'updated') updateNotice.hidden = true;
  placeUpdateNotice();
  $('.quit').onclick = confirmEnd;
  keepAwake();
  syncOrientation();
}

function advanceCountdown() {
  if (!landscape.matches) return syncOrientation();
  const msLeft = countdownDeadline - Date.now();
  if (msLeft <= 0) {
    countdownDeadline = null;
    beginRound();
    return;
  }
  const digit = Math.ceil(msLeft / 1000);
  if (digit !== lastCountdownDigit) {
    lastCountdownDigit = digit;
    $('.countdown').textContent = digit;
    playCue(countdownWords[digit]);
  }
  countdownTimer = setTimeout(advanceCountdown, msLeft - (digit - 1) * 1000);
}

function clearFeedback() {
  clearTimeout(feedbackTimer);
  feedbackTimer = null;
  const label = $('.game-feedback');
  if (!label) return;
  delete label.dataset.value;
  label.replaceChildren();
}

function syncOrientation() {
  if (phase !== 'countdown' && phase !== 'play') return;
  const sideways = landscape.matches;
  if (!sideways) {
    if (countdownDeadline !== null) {
      countdownMs = Math.max(0, countdownDeadline - Date.now());
      countdownDeadline = null;
      clearTimeout(countdownTimer);
      silenceCues();
    }
    if (session) {
      session.pause();
      if (phase === 'results') return;
      silenceCues();
    }
    stopTilts?.();
    stopTilts = null;
    clearFeedback();
  }

  const turnScreen = $('.turn-screen');
  turnScreen.hidden = sideways;
  $('#round-content').hidden = !sideways;
  $('.game-shell').classList.toggle('on-hold', !sideways);
  if (!sideways) {
    const paused = phase === 'play';
    const heading = turnScreen.querySelector('h1');
    heading.textContent = paused ? 'Round paused' : 'Turn your phone';
    turnScreen.querySelector('p').textContent = paused
      ? 'Turn sideways to continue with the same card.'
      : 'Hold it sideways to start the countdown.';
    if (!sheet.open) heading.focus({ preventScroll: true });
    return;
  }

  stopTilts ??= listenForTilts(markCard);
  if (phase === 'play') {
    session.resume();
    if (!sheet.open) $('#word').focus({ preventScroll: true });
  } else if (countdownDeadline === null) {
    $('.get-ready h1').focus({ preventScroll: true });
    countdownDeadline = Date.now() + countdownMs;
    advanceCountdown();
  }
}
landscape.addEventListener('change', syncOrientation);

function markCard(outcome) {
  if (phase === 'play' && landscape.matches && !sheet.open && !feedbackTimer) session.mark(outcome);
}

function showFeedback({ outcome, word }) {
  const label = $('.game-feedback');
  const correct = outcome === 'correct';
  label.dataset.value = outcome;
  label.innerHTML = `<span class="feedback-title">${icon(correct ? 'check' : 'up')}${correct ? 'Correct!' : 'Passed'}</span><span class="feedback-word"></span>`;
  label.querySelector('.feedback-word').textContent = word;
  playCue(outcome);
  $('#word').classList.remove('card-arrives');
  feedbackTimer = setTimeout(() => {
    clearFeedback();
    $('#word').classList.add('card-arrives');
  }, 500);
}

function beginRound() {
  phase = 'play';
  $('.game-shell').classList.add('playing');
  $('#round-content').innerHTML = `
    <div class="word-panel">
      <div class="game-feedback" role="status"></div>
      <h1 class="word" id="word" aria-live="polite" tabindex="-1"></h1>
    </div>`;
  session = new RoundSession({
    words: deck.words,
    seconds,
    onCard(word) {
      $('#word').textContent = word;
    },
    onTick(left) {
      $('#time-left').textContent = left;
      const urgent = left > 0 && left <= 10;
      $('.timer').toggleAttribute('data-urgent', urgent);
      if (urgent && landscape.matches && !document.hidden) playCue(left <= 3 ? 'urgent' : 'tick');
    },
    onResult: showFeedback,
    onEnd: results,
  });
  playCue('go');
  session.start();
  $('#word').focus({ preventScroll: true });
}
async function results(records) {
  phase = 'results';
  cleanRound();
  playCue('finish');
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
  placeUpdateNotice();
  $('#replay').onclick = () => setup(deck);
  if (sheet.open) await dismissSheet();
  if (phase === 'results' && !sheet.open) $('.summary h1').focus({ preventScroll: true });
}
window.addEventListener('keydown', (event) => {
  if (sheet.open || event.repeat || phase !== 'play') return;
  const keys = { ArrowDown: 'correct', ArrowUp: 'pass' };
  if (!keys[event.key]) return;
  event.preventDefault();
  markCard(keys[event.key]);
});
renderLibrary();
applyUpdate = initUpdates({
  canReload: () => phase === 'library' && !sheet.open && !requestInProgress,
  onStatus: showUpdateNotice,
  onReady() {
    $('#offline-status').innerHTML = icon('offline') + 'Ready for offline play';
  },
});
