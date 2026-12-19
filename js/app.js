import {
  loadState,
  saveState,
  getDeckState,
  recordStudyToday,
  calculateStreak,
  getSuggestedDeckNumber,
  isDeckCompleted,
  exportStateJson,
  parseImportedState,
  resetAllState,
} from './storage.js';
import {
  createSession,
  answerRecall,
  checkSpelling,
  submitTypingResult,
} from './engine.js';
import { playWordAudio, stopAudio } from './audio.js';

const TOTAL_DECKS = 20;
const LOOP_LABELS = {
  1: '1. Tur • TR → EN',
  2: '2. Tur • EN → TR',
  3: '3. Tur • Yazım Testi',
};

let allWords = [];
let wordsById = new Map();
let wordsByDeck = new Map();
let state = loadState();

// Active UI state
let currentDeck = 1;
let currentWord = null;
let isFlipped = false;
let typingLocked = false;
let typingAwaitingNext = false;
let autoAdvanceTimer = null;
let toastTimer = null;
let previewDeckNumber = 1;
let cachedAudioCount = 0;
let swRegistration = null;

// DOM refs
const $ = (id) => document.getElementById(id);

const loadingView = $('loadingView');
const homeView = $('homeView');
const studyView = $('studyView');
const toastEl = $('toast');

const recallStage = $('recallStage');
const typingStage = $('typingStage');
const completeStage = $('completeStage');

const flashcardEl = $('flashcard');
const flipBtn = $('flipBtn');
const gradeRow = $('gradeRow');

const typingForm = $('typingForm');
const typingInput = $('typingInput');
const checkBtn = $('checkBtn');
const typingFeedback = $('typingFeedback');
const nextAfterWrongBtn = $('nextAfterWrongBtn');

function applyTheme(theme) {
  const root = document.documentElement;
  if (theme === 'light' || theme === 'dark') {
    root.setAttribute('data-theme', theme);
  } else {
    root.removeAttribute('data-theme');
  }
  const meta = $('metaThemeColor');
  if (meta) {
    const isDark =
      theme === 'dark' ||
      (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    meta.setAttribute('content', isDark ? '#0b1120' : '#4f46e5');
  }
  document.querySelectorAll('.seg-btn[data-theme-choice]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.themeChoice === theme);
  });
}

function showToast(message, duration = 2600) {
  if (toastTimer) clearTimeout(toastTimer);
  toastEl.textContent = message;
  toastEl.hidden = false;
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
  }, duration);
}

function clearPendingTimers() {
  if (autoAdvanceTimer) {
    clearTimeout(autoAdvanceTimer);
    autoAdvanceTimer = null;
  }
}

function attachAudioState(btn, wordObj) {
  if (!wordObj) return;
  playWordAudio(wordObj.audio, wordObj.en, (playing) => {
    btn.classList.toggle('is-playing', playing);
  });
}

function showView(name) {
  loadingView.hidden = name !== 'loading';
  homeView.hidden = name !== 'home';
  studyView.hidden = name !== 'study';
  if (name === 'home') {
    clearPendingTimers();
    stopAudio();
    renderHome();
  }
}

function getNextLoopToStudy(deckState) {
  if (deckState.session && deckState.session.queue && deckState.session.queue.length > 0) {
    return deckState.session.loop;
  }
  for (const loop of [1, 2, 3]) {
    if (!deckState.completedLoops.includes(loop)) return loop;
  }
  return 1;
}

function renderHome() {
  let doneDecks = 0;
  let totalWordsDone = 0;

  for (let i = 1; i <= TOTAL_DECKS; i++) {
    const ds = getDeckState(state, i);
    if (isDeckCompleted(ds)) {
      doneDecks += 1;
      totalWordsDone += 100;
    } else {
      const doneLoops = ds.completedLoops.length;
      const activePct = ds.session ? ds.session.masteredIds.length / 100 : 0;
      totalWordsDone += Math.round(((doneLoops + activePct) / 3) * 100);
    }
  }

  $('statDecksDone').textContent = `${doneDecks}/${TOTAL_DECKS}`;
  $('statWordsDone').textContent = `${totalWordsDone}/2000`;
  const streak = calculateStreak(state);
  $('statStreak').textContent = `${streak} gün`;
  $('heroProgressFill').style.width = `${Math.min(100, (totalWordsDone / 2000) * 100)}%`;

  const suggested = getSuggestedDeckNumber(state, TOTAL_DECKS);
  const sState = getDeckState(state, suggested);
  const hasActive = Boolean(sState.session && sState.session.queue?.length > 0);
  const nextLoop = getNextLoopToStudy(sState);
  $('todayDeckMeta').textContent = hasActive
    ? `Devam Et • ${nextLoop}. Tur (${sState.session.masteredIds.length}/100)`
    : isDeckCompleted(sState)
      ? 'Tüm Desteler Tamamlandı!'
      : 'Bugünün Destesi';
  $('todayDeckLabel').textContent = hasActive
    ? `Deste ${suggested} — Kaldığın Yerden Devam Et`
    : `Deste ${suggested} — Başla`;
  $('todayDeckBtn').onclick = () => openDeck(suggested);

  // Render 20 deck cards
  const grid = $('deckGrid');
  grid.innerHTML = '';

  for (let i = 1; i <= TOTAL_DECKS; i++) {
    const ds = getDeckState(state, i);
    const done = isDeckCompleted(ds);
    const activeSession = ds.session && ds.session.queue?.length > 0 ? ds.session : null;
    const isSuggested = i === suggested && !done;
    const startId = (i - 1) * 100 + 1;
    const endId = i * 100;

    const card = document.createElement('div');
    card.className = 'deck-card';
    if (done) card.classList.add('is-done');
    if (isSuggested) card.classList.add('is-suggested');
    card.setAttribute('role', 'button');
    card.tabIndex = 0;

    const openHandler = () => openDeck(i);
    card.addEventListener('click', openHandler);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openHandler();
      }
    });

    const top = document.createElement('div');
    top.className = 'deck-card-top';

    const titleWrap = document.createElement('div');
    const title = document.createElement('h3');
    title.className = 'deck-name';
    title.textContent = `Deste ${i}`;
    const range = document.createElement('p');
    range.className = 'deck-range';
    range.textContent = `${startId}–${endId}`;
    titleWrap.append(title, range);

    const previewBtn = document.createElement('button');
    previewBtn.type = 'button';
    previewBtn.className = 'deck-preview-btn';
    previewBtn.setAttribute('aria-label', `Deste ${i} kelimelerini gör`);
    previewBtn.title = 'Kelimeleri gör';
    previewBtn.innerHTML =
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>';
    previewBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openWordsModal(i);
    });

    top.append(titleWrap, previewBtn);

    const pills = document.createElement('div');
    pills.className = 'loop-pills';
    for (const lp of [1, 2, 3]) {
      const pill = document.createElement('span');
      pill.className = 'loop-pill';
      pill.textContent = lp === 3 ? 'Yaz' : `T${lp}`;
      if (ds.completedLoops.includes(lp)) {
        pill.classList.add('is-done');
      } else if (activeSession && activeSession.loop === lp) {
        pill.classList.add('is-active');
      }
      pills.appendChild(pill);
    }

    const status = document.createElement('div');
    status.className = 'deck-status';
    if (done) {
      status.classList.add('is-done');
      status.textContent = 'Tamamlandı ✓';
    } else if (activeSession) {
      status.classList.add('is-active');
      status.textContent = `${activeSession.loop}. Tur • ${activeSession.masteredIds.length}/100`;
    } else if (ds.completedLoops.length > 0) {
      const nxt = getNextLoopToStudy(ds);
      status.classList.add('is-active');
      status.textContent = `${nxt}. Tura hazır`;
    } else {
      status.textContent = 'Başlanmadı';
    }

    card.append(top, pills, status);
    grid.appendChild(card);
  }
}

function openDeck(deckNumber, forcedLoop = null, forceRestart = false) {
  currentDeck = deckNumber;
  const ds = getDeckState(state, deckNumber);
  const deckWords = wordsByDeck.get(deckNumber) || [];

  if (forcedLoop !== null) {
    if (forceRestart || !ds.session || ds.session.loop !== forcedLoop || ds.session.queue.length === 0) {
      ds.session = createSession(deckWords, forcedLoop, state.settings.shuffle);
    }
  } else if (!ds.session || !ds.session.queue || ds.session.queue.length === 0) {
    const loopToStart = getNextLoopToStudy(ds);
    ds.session = createSession(deckWords, loopToStart, state.settings.shuffle);
  }

  saveState(state);
  showView('study');
  renderStudyCard();
}

function renderStudyHeader(session) {
  $('studyDeckTitle').textContent = `Deste ${currentDeck}`;
  $('studyLoopLabel').textContent = LOOP_LABELS[session.loop] || '';

  const repeatBadge = $('repeatBadge');
  if ((session.roundNumber || 1) > 1) {
    repeatBadge.textContent = `Tekrar #${session.roundNumber}`;
    repeatBadge.hidden = false;
  } else {
    repeatBadge.hidden = true;
  }

  const mastered = session.masteredIds.length;
  const total = session.totalCount || 100;
  const remaining = session.queue.length;
  $('masteredCountText').textContent = `Doğru: ${mastered}/${total}`;
  $('remainingCountText').textContent = `Bu turda kalan: ${remaining}`;
  $('studyProgressFill').style.width = `${Math.min(100, (mastered / total) * 100)}%`;
}

function renderStudyCard() {
  clearPendingTimers();
  stopAudio();

  const ds = getDeckState(state, currentDeck);
  const session = ds.session;
  if (!session || session.queue.length === 0) {
    renderLoopComplete(session?.loop || 1, session);
    return;
  }

  currentWord = wordsById.get(session.queue[0]);
  if (!currentWord) return;

  renderStudyHeader(session);
  completeStage.hidden = true;

  if (session.loop === 1 || session.loop === 2) {
    typingStage.hidden = true;
    recallStage.hidden = false;
    renderRecallCard(session.loop, currentWord);
  } else {
    recallStage.hidden = true;
    typingStage.hidden = false;
    renderTypingCard(currentWord);
  }
}

function renderRecallCard(loop, word) {
  isFlipped = false;
  flashcardEl.classList.remove('is-flipped');
  flipBtn.hidden = false;
  gradeRow.hidden = true;

  const frontAudioBtn = $('frontAudioBtn');
  const backAudioBtn = $('backAudioBtn');
  frontAudioBtn.classList.remove('is-playing');
  backAudioBtn.classList.remove('is-playing');

  $('frontPos').textContent = word.pos || 'kelime';
  $('backPos').textContent = word.pos || 'kelime';
  $('frontNum').textContent = `#${word.id}`;
  $('backNum').textContent = `#${word.id}`;

  if (loop === 1) {
    // TR -> EN
    $('frontWord').textContent = word.tr;
    frontAudioBtn.hidden = true;
    $('frontHint').textContent = 'İngilizcesini içinden söyle, sonra döndür';

    $('backWord').textContent = word.en;
    backAudioBtn.hidden = false;
    $('backRef').textContent = word.tr;
  } else {
    // EN -> TR
    $('frontWord').textContent = word.en;
    frontAudioBtn.hidden = false;
    $('frontHint').textContent = 'Türkçesini tahmin et, sonra döndür';

    $('backWord').textContent = word.tr;
    backAudioBtn.hidden = false;
    $('backRef').textContent = word.en;
  }
}

function flipCard() {
  if (recallStage.hidden || isFlipped) return;
  isFlipped = true;
  flashcardEl.classList.add('is-flipped');
  flipBtn.hidden = true;
  gradeRow.hidden = false;
  // STRICT: NO auto-play audio when flipping!
}

function handleRecallAnswer(isCorrect) {
  if (recallStage.hidden || !isFlipped) return;
  stopAudio();

  const ds = getDeckState(state, currentDeck);
  recordStudyToday(state);

  const result = answerRecall(ds.session, isCorrect, state.settings.shuffle);
  ds.session = result.session;

  if (result.event === 'auto_repeat') {
    saveState(state);
    showToast(
      `Yanlış yapılan ${result.repeatCount} kelime tekrar başlıyor (Tekrar #${result.session.roundNumber})`,
      2800
    );
    renderStudyCard();
    return;
  }

  if (result.event === 'loop_complete') {
    finishLoop(ds, result.session.loop, result.session);
    return;
  }

  saveState(state);
  renderStudyCard();
}

function renderTypingCard(word) {
  typingLocked = false;
  typingAwaitingNext = false;

  $('typingPos').textContent = word.pos || 'kelime';
  $('typingNum').textContent = `#${word.id}`;
  $('typingWordTr').textContent = word.tr;

  typingInput.value = '';
  typingInput.disabled = false;
  checkBtn.disabled = false;
  checkBtn.hidden = false;

  typingFeedback.hidden = true;
  typingFeedback.classList.remove('is-correct', 'is-wrong');
  nextAfterWrongBtn.hidden = true;
  $('feedbackWrongLine').hidden = true;
  $('feedbackAudioBtn').classList.remove('is-playing');

  // Focus gently on desktop; on mobile let user tap smoothly without layout jump
  if (window.matchMedia('(pointer: fine)').matches) {
    setTimeout(() => typingInput.focus(), 60);
  }
}

function handleTypingSubmit(e) {
  e.preventDefault();
  if (typingStage.hidden || !currentWord) return;

  if (typingAwaitingNext) {
    advanceAfterTyping(false);
    return;
  }
  if (typingLocked) return;

  const raw = typingInput.value;
  if (!raw.trim()) {
    typingInput.focus();
    return;
  }

  typingLocked = true;
  typingInput.disabled = true;
  checkBtn.hidden = true;

  const isCorrect = checkSpelling(currentWord, raw);
  typingFeedback.hidden = false;
  $('feedbackCorrectWord').textContent = currentWord.en;

  if (isCorrect) {
    typingFeedback.classList.remove('is-wrong');
    typingFeedback.classList.add('is-correct');
    $('feedbackTitle').textContent = 'Doğru!';
    $('feedbackWrongLine').hidden = true;
    $('feedbackAnswerLabel').textContent = 'Kelime:';
    nextAfterWrongBtn.hidden = true;

    // Brief green confirmation, then advance automatically (strictly NO audio auto-play)
    autoAdvanceTimer = setTimeout(() => {
      advanceAfterTyping(true);
    }, 780);
  } else {
    typingFeedback.classList.remove('is-correct');
    typingFeedback.classList.add('is-wrong');
    $('feedbackTitle').textContent = 'Yanlış';
    $('feedbackUserText').textContent = raw.trim();
    $('feedbackWrongLine').hidden = false;
    $('feedbackAnswerLabel').textContent = 'Doğru Yazım:';
    nextAfterWrongBtn.hidden = false;
    typingAwaitingNext = true;
    nextAfterWrongBtn.focus();
  }
}

function advanceAfterTyping(isCorrect) {
  clearPendingTimers();
  stopAudio();
  typingLocked = false;
  typingAwaitingNext = false;

  const ds = getDeckState(state, currentDeck);
  recordStudyToday(state);

  const result = submitTypingResult(ds.session, isCorrect, state.settings.shuffle);
  ds.session = result.session;

  if (result.event === 'auto_repeat') {
    saveState(state);
    showToast(
      `Yanlış yazılan ${result.repeatCount} kelime tekrar başlıyor (Tekrar #${result.session.roundNumber})`,
      2800
    );
    renderStudyCard();
    return;
  }

  if (result.event === 'loop_complete') {
    finishLoop(ds, 3, result.session);
    return;
  }

  saveState(state);
  renderStudyCard();
}

function finishLoop(ds, loopNumber, completedSession) {
  if (!ds.completedLoops.includes(loopNumber)) {
    ds.completedLoops.push(loopNumber);
    ds.completedLoops.sort((a, b) => a - b);
  }
  if (isDeckCompleted(ds) && !ds.completedAt) {
    ds.completedAt = new Date().toISOString();
  }
  ds.session = null;
  saveState(state);
  renderLoopComplete(loopNumber, completedSession);
}

function renderLoopComplete(loopNumber, completedSession) {
  recallStage.hidden = true;
  typingStage.hidden = true;
  completeStage.hidden = false;

  const rounds = completedSession?.roundNumber || 1;
  const attempts = completedSession?.totalAttempts || 100;

  $('studyDeckTitle').textContent = `Deste ${currentDeck}`;
  $('studyLoopLabel').textContent = `${loopNumber}. Tur Tamamlandı`;
  $('repeatBadge').hidden = true;
  $('masteredCountText').textContent = 'Doğru: 100/100';
  $('remainingCountText').textContent = 'Kalan: 0';
  $('studyProgressFill').style.width = '100%';

  $('completeStats').innerHTML = `
    <div class="complete-chip"><strong>100/100</strong><span>Doğru</span></div>
    <div class="complete-chip"><strong>${rounds}</strong><span>Tur Sayısı</span></div>
    <div class="complete-chip"><strong>${attempts}</strong><span>Toplam Deneme</span></div>
  `;

  const primaryBtn = $('completePrimaryBtn');
  const secondaryBtn = $('completeSecondaryBtn');

  if (loopNumber === 1) {
    $('completeTitle').textContent = '1. Tur Tamamlandı!';
    $('completeSubtitle').textContent = 'Harika! Şimdi aynı destede İngilizce → Türkçe turuna geçebilirsin.';
    primaryBtn.textContent = '2. Tura Geç (EN → TR)';
    primaryBtn.onclick = () => openDeck(currentDeck, 2, true);
    secondaryBtn.textContent = 'Ana Sayfaya Dön';
    secondaryBtn.onclick = () => showView('home');
  } else if (loopNumber === 2) {
    $('completeTitle').textContent = '2. Tur Tamamlandı!';
    $('completeSubtitle').textContent = 'Mükemmel! Son aşama: Türkçe kelimelerin İngilizcesini yazma testi.';
    primaryBtn.textContent = '3. Tura Geç (Yazım Testi)';
    primaryBtn.onclick = () => openDeck(currentDeck, 3, true);
    secondaryBtn.textContent = 'Ana Sayfaya Dön';
    secondaryBtn.onclick = () => showView('home');
  } else {
    $('completeTitle').textContent = `Tebrikler! Deste ${currentDeck} Bitti!`;
    $('completeSubtitle').textContent = 'Bu destedeki 3 turu da eksiksiz tamamladın. Yarın bir sonraki desteye geçebilirsin!';
    if (currentDeck < TOTAL_DECKS) {
      primaryBtn.textContent = `Deste ${currentDeck + 1}'e Geç`;
      primaryBtn.onclick = () => openDeck(currentDeck + 1, 1, true);
    } else {
      primaryBtn.textContent = 'Ana Sayfaya Dön';
      primaryBtn.onclick = () => showView('home');
    }
    secondaryBtn.textContent = 'Ana Sayfaya Dön';
    secondaryBtn.onclick = () => showView('home');
  }
}

/* Modals */
function openDialog(id) {
  const dlg = $(id);
  if (dlg && typeof dlg.showModal === 'function') {
    dlg.showModal();
  }
}

function closeDialog(id) {
  const dlg = $(id);
  if (dlg && dlg.open) {
    dlg.close();
  }
}

function openStudyMenu() {
  const ds = getDeckState(state, currentDeck);
  $('studyMenuTitle').textContent = `Deste ${currentDeck} Seçenekleri`;
  for (const lp of [1, 2, 3]) {
    $(`menuTagLoop${lp}`).textContent = ds.completedLoops.includes(lp) ? 'Tamamlandı ✓' : '';
  }
  openDialog('studyMenuDialog');
}

function openWordsModal(deckNumber) {
  previewDeckNumber = deckNumber;
  $('wordsModalTitle').textContent = `Deste ${deckNumber} Kelimeleri`;
  $('wordsSearchInput').value = '';
  renderWordsList('');
  openDialog('wordsDialog');
}

function renderWordsList(query) {
  const container = $('wordsListContainer');
  const words = wordsByDeck.get(previewDeckNumber) || [];
  const q = query.trim().toLowerCase();
  const filtered = q
    ? words.filter((w) => w.en.toLowerCase().includes(q) || w.tr.toLowerCase().includes(q))
    : words;

  container.innerHTML = '';
  if (filtered.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'settings-desc';
    empty.style.textAlign = 'center';
    empty.style.padding = '24px 0';
    empty.textContent = 'Eşleşen kelime bulunamadı.';
    container.appendChild(empty);
    return;
  }

  for (const w of filtered) {
    const row = document.createElement('div');
    row.className = 'word-row';

    const left = document.createElement('div');
    left.className = 'word-row-left';

    const idSpan = document.createElement('span');
    idSpan.className = 'word-row-id';
    idSpan.textContent = `#${w.id}`;

    const textWrap = document.createElement('div');
    textWrap.className = 'word-row-text';

    const enDiv = document.createElement('div');
    enDiv.className = 'word-row-en';
    enDiv.textContent = w.en;

    const trDiv = document.createElement('div');
    trDiv.className = 'word-row-tr';
    trDiv.textContent = w.tr;

    textWrap.append(enDiv, trDiv);
    left.append(idSpan, textWrap);

    const audioBtn = document.createElement('button');
    audioBtn.type = 'button';
    audioBtn.className = 'word-row-audio';
    audioBtn.setAttribute('aria-label', `${w.en} okunuşunu dinle`);
    audioBtn.innerHTML =
      '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>';
    audioBtn.addEventListener('click', () => attachAudioState(audioBtn, w));

    row.append(left, audioBtn);
    container.appendChild(row);
  }
}

/* Service Worker & Offline Audio Caching */
function updateCachedAudioUi(count) {
  cachedAudioCount = count;
  $('cachedAudioCountText').textContent = `${count} / 2000 ses çevrimdışı hazır`;
  const badge = $('offlineBadge');
  if (count >= 2000) {
    badge.textContent = 'Tüm sesler çevrimdışı ✓';
  } else if (count > 0) {
    badge.textContent = `${count}/2000 ses hazır`;
  } else {
    badge.textContent = 'US Sesli Telaffuz';
  }
}

function requestAudioCache(urls, label) {
  if (!navigator.serviceWorker || !navigator.serviceWorker.controller) {
    showToast('Çevrimdışı indirme için sayfayı bir kez yenileyin veya HTTPS üzerinden açın.');
    return;
  }
  $('audioDownloadProgressWrap').hidden = false;
  $('audioDownloadFill').style.width = '0%';
  $('audioDownloadLabel').textContent = `${label} hazırlanıyor…`;
  navigator.serviceWorker.controller.postMessage({
    type: 'CACHE_AUDIO_URLS',
    urls,
    label,
  });
}

function requestCachedAudioCount() {
  if (navigator.serviceWorker && navigator.serviceWorker.controller) {
    navigator.serviceWorker.controller.postMessage({ type: 'COUNT_CACHED_AUDIO' });
  } else if ('caches' in window) {
    caches
      .open('ngsl-audio-v1')
      .then((c) => c.keys())
      .then((keys) => {
        const count = keys.filter((k) => k.url.endsWith('.mp3')).length;
        updateCachedAudioUi(count);
      })
      .catch(() => updateCachedAudioUi(0));
  } else {
    updateCachedAudioUi(0);
  }
}

async function initServiceWorker() {
  if (!('serviceWorker' in navigator)) {
    updateCachedAudioUi(0);
    return;
  }
  try {
    swRegistration = await navigator.serviceWorker.register('./sw.js');
    navigator.serviceWorker.addEventListener('message', (event) => {
      const msg = event.data;
      if (!msg) return;
      if (msg.type === 'AUDIO_CACHE_COUNT') {
        updateCachedAudioUi(msg.count);
      } else if (msg.type === 'AUDIO_CACHE_BUSY') {
        showToast('Bir indirme zaten devam ediyor.');
      } else if (msg.type === 'AUDIO_CACHE_PROGRESS') {
        const pct = Math.round((msg.done / Math.max(msg.total, 1)) * 100);
        $('audioDownloadProgressWrap').hidden = false;
        $('audioDownloadFill').style.width = `${pct}%`;
        $('audioDownloadLabel').textContent = msg.finished
          ? msg.failed > 0
            ? `${msg.label} bitti (${msg.failed} hata)`
            : `${msg.label} tamamlandı ✓`
          : `${msg.label}: ${msg.done}/${msg.total} (%${pct})`;
        if (msg.finished) {
          showToast(
            msg.failed > 0
              ? `İndirme tamamlandı (${msg.failed} dosya alınamadı).`
              : `${msg.label} çevrimdışı kullanıma hazır!`
          );
        }
      }
    });
    requestCachedAudioCount();
    navigator.serviceWorker.ready.then(() => requestCachedAudioCount());
  } catch (err) {
    console.warn('SW registration failed:', err);
    updateCachedAudioUi(0);
  }
}

/* Bind UI Events */
function bindEvents() {
  // Light-dismiss for native <dialog>
  document.querySelectorAll('dialog.modal').forEach((dlg) => {
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg) dlg.close();
    });
  });

  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => closeDialog(btn.dataset.close));
  });

  // Theme toggle on header cycles Light <-> Dark
  $('themeToggleBtn').addEventListener('click', () => {
    const isDark =
      state.settings.theme === 'dark' ||
      (state.settings.theme === 'system' &&
        window.matchMedia('(prefers-color-scheme: dark)').matches);
    state.settings.theme = isDark ? 'light' : 'dark';
    saveState(state);
    applyTheme(state.settings.theme);
  });

  document.querySelectorAll('.seg-btn[data-theme-choice]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.settings.theme = btn.dataset.themeChoice;
      saveState(state);
      applyTheme(state.settings.theme);
    });
  });

  $('openSettingsBtn').addEventListener('click', () => {
    const targetDeck = getSuggestedDeckNumber(state, TOTAL_DECKS);
    $('downloadSuggestedDeckBtn').textContent = `Deste ${targetDeck} Seslerini İndir (100)`;
    $('shuffleToggle').checked = Boolean(state.settings.shuffle);
    requestCachedAudioCount();
    openDialog('settingsDialog');
  });

  $('shuffleToggle').addEventListener('change', (e) => {
    state.settings.shuffle = e.target.checked;
    saveState(state);
  });

  $('downloadSuggestedDeckBtn').addEventListener('click', () => {
    const d = getSuggestedDeckNumber(state, TOTAL_DECKS);
    const urls = (wordsByDeck.get(d) || []).map((w) => `./${w.audio}`);
    requestAudioCache(urls, `Deste ${d}`);
  });

  $('downloadAllAudioBtn').addEventListener('click', () => {
    const urls = allWords.map((w) => `./${w.audio}`);
    requestAudioCache(urls, 'Tüm 2000 ses');
  });

  $('exportBackupBtn').addEventListener('click', () => {
    const blob = new Blob([exportStateJson(state)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ngsl2000-yedek-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('İlerleme yedeği indirildi.');
  });

  $('importBackupInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      state = parseImportedState(text);
      saveState(state);
      applyTheme(state.settings.theme);
      renderHome();
      closeDialog('settingsDialog');
      showToast('Yedek başarıyla yüklendi!');
    } catch (err) {
      showToast(err.message || 'Yedek dosyası okunamadı.');
    } finally {
      e.target.value = '';
    }
  });

  $('resetAllBtn').addEventListener('click', () => {
    if (confirm('Tüm deste ve tur ilerlemeniz silinecek. Emin misiniz?')) {
      state = resetAllState();
      applyTheme(state.settings.theme);
      renderHome();
      closeDialog('settingsDialog');
      showToast('Tüm ilerleme sıfırlandı.');
    }
  });

  // Study controls
  $('backHomeBtn').addEventListener('click', () => showView('home'));
  $('studyMenuBtn').addEventListener('click', openStudyMenu);

  flashcardEl.addEventListener('click', (e) => {
    if (e.target.closest('.js-audio-btn')) return;
    flipCard();
  });
  flashcardEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      if (e.target.closest('.js-audio-btn')) return;
      e.preventDefault();
      flipCard();
    }
  });

  flipBtn.addEventListener('click', flipCard);
  $('wrongBtn').addEventListener('click', () => handleRecallAnswer(false));
  $('correctBtn').addEventListener('click', () => handleRecallAnswer(true));

  // Audio buttons (STRICTLY manual click only, stopPropagation prevents flipping)
  $('frontAudioBtn').addEventListener('click', (e) => {
    e.stopPropagation();
    attachAudioState($('frontAudioBtn'), currentWord);
  });
  $('backAudioBtn').addEventListener('click', (e) => {
    e.stopPropagation();
    attachAudioState($('backAudioBtn'), currentWord);
  });
  $('feedbackAudioBtn').addEventListener('click', () => {
    attachAudioState($('feedbackAudioBtn'), currentWord);
  });

  // Loop 3 typing controls
  typingForm.addEventListener('submit', handleTypingSubmit);
  nextAfterWrongBtn.addEventListener('click', () => advanceAfterTyping(false));
  typingFeedback.addEventListener('click', (e) => {
    if (e.target.closest('.js-audio-btn')) return;
    if (typingFeedback.classList.contains('is-correct') && typingLocked) {
      advanceAfterTyping(true);
    }
  });

  // Study menu modal buttons
  $('switchLoop1Btn').addEventListener('click', () => {
    closeDialog('studyMenuDialog');
    openDeck(currentDeck, 1, false);
  });
  $('switchLoop2Btn').addEventListener('click', () => {
    closeDialog('studyMenuDialog');
    openDeck(currentDeck, 2, false);
  });
  $('switchLoop3Btn').addEventListener('click', () => {
    closeDialog('studyMenuDialog');
    openDeck(currentDeck, 3, false);
  });
  $('viewCurrentWordsBtn').addEventListener('click', () => {
    closeDialog('studyMenuDialog');
    openWordsModal(currentDeck);
  });
  $('downloadCurrentDeckAudioBtn').addEventListener('click', () => {
    closeDialog('studyMenuDialog');
    const urls = (wordsByDeck.get(currentDeck) || []).map((w) => `./${w.audio}`);
    requestAudioCache(urls, `Deste ${currentDeck}`);
    openDialog('settingsDialog');
  });
  $('restartCurrentLoopBtn').addEventListener('click', () => {
    const ds = getDeckState(state, currentDeck);
    const loop = ds.session?.loop || getNextLoopToStudy(ds);
    closeDialog('studyMenuDialog');
    if (confirm(`Deste ${currentDeck} — ${loop}. tur baştan başlatılsın mı?`)) {
      openDeck(currentDeck, loop, true);
    }
  });

  // Words modal search
  $('wordsSearchInput').addEventListener('input', (e) => {
    renderWordsList(e.target.value);
  });

  // Desktop keyboard shortcuts (optional convenience)
  document.addEventListener('keydown', (e) => {
    if (studyView.hidden) return;
    if (document.querySelector('dialog[open]')) return;
    const ds = getDeckState(state, currentDeck);
    const loop = ds.session?.loop;
    if (loop === 1 || loop === 2) {
      if (e.code === 'Space' && !isFlipped) {
        e.preventDefault();
        flipCard();
      } else if (isFlipped && (e.key === 'ArrowRight' || e.key === '2')) {
        handleRecallAnswer(true);
      } else if (isFlipped && (e.key === 'ArrowLeft' || e.key === '1')) {
        handleRecallAnswer(false);
      }
    }
  });
}

async function init() {
  applyTheme(state.settings.theme);
  bindEvents();

  try {
    const resp = await fetch('./data/words.json');
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    allWords = await resp.json();

    wordsById = new Map();
    wordsByDeck = new Map();
    for (const w of allWords) {
      wordsById.set(w.id, w);
      if (!wordsByDeck.has(w.deck)) wordsByDeck.set(w.deck, []);
      wordsByDeck.get(w.deck).push(w);
    }

    showView('home');
    initServiceWorker();
  } catch (err) {
    loadingView.innerHTML = `
      <div style="padding:24px;text-align:center;">
        <p style="font-weight:700;margin-bottom:8px;">Kelime verisi yüklenemedi</p>
        <p style="color:var(--text-muted);font-size:0.9rem;">${err.message}</p>
      </div>
    `;
  }
}

init();
