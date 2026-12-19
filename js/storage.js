const STORAGE_KEY = 'ngsl2000_state_v1';

function todayKey() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function createEmptyDeckState() {
  return {
    completedLoops: [], // e.g. [1, 2, 3]
    completedAt: null,  // ISO date string when all 3 loops done
    session: null,      // active study session snapshot
  };
}

export function createDefaultState() {
  return {
    version: 1,
    settings: {
      theme: 'system', // 'system' | 'light' | 'dark'
      shuffle: false,
    },
    decks: {}, // { "1": { completedLoops: [], completedAt: null, session: null } }
    studyDates: [], // ["2026-12-19", ...]
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultState();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return createDefaultState();
    return {
      version: 1,
      settings: {
        theme: ['system', 'light', 'dark'].includes(parsed.settings?.theme)
          ? parsed.settings.theme
          : 'system',
        shuffle: Boolean(parsed.settings?.shuffle),
      },
      decks: parsed.decks && typeof parsed.decks === 'object' ? parsed.decks : {},
      studyDates: Array.isArray(parsed.studyDates) ? parsed.studyDates : [],
    };
  } catch {
    return createDefaultState();
  }
}

export function saveState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (err) {
    console.warn('Progress could not be saved:', err);
  }
}

export function getDeckState(state, deckNumber) {
  const key = String(deckNumber);
  if (!state.decks[key]) {
    state.decks[key] = createEmptyDeckState();
  }
  const d = state.decks[key];
  if (!Array.isArray(d.completedLoops)) d.completedLoops = [];
  return d;
}

export function recordStudyToday(state) {
  const key = todayKey();
  if (!state.studyDates.includes(key)) {
    state.studyDates.push(key);
    if (state.studyDates.length > 400) {
      state.studyDates = state.studyDates.slice(-400);
    }
  }
}

export function calculateStreak(state) {
  const dates = new Set(state.studyDates || []);
  if (dates.size === 0) return 0;

  let streak = 0;
  const cursor = new Date();
  cursor.setHours(12, 0, 0, 0);

  const fmt = (dt) => {
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  };

  // If user hasn't studied yet today, count streak ending yesterday
  if (!dates.has(fmt(cursor))) {
    cursor.setDate(cursor.getDate() - 1);
  }

  while (dates.has(fmt(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

export function getSuggestedDeckNumber(state, totalDecks = 20) {
  for (let i = 1; i <= totalDecks; i++) {
    const d = state.decks[String(i)];
    if (d?.session && !isDeckCompleted(d)) return i;
  }
  for (let i = 1; i <= totalDecks; i++) {
    const d = state.decks[String(i)];
    if (!isDeckCompleted(d)) return i;
  }
  return 1;
}

export function isDeckCompleted(deckState) {
  if (!deckState || !Array.isArray(deckState.completedLoops)) return false;
  return (
    deckState.completedLoops.includes(1) &&
    deckState.completedLoops.includes(2) &&
    deckState.completedLoops.includes(3)
  );
}

export function exportStateJson(state) {
  return JSON.stringify(
    {
      app: 'NGSL 2000 Flashcards',
      exportedAt: new Date().toISOString(),
      data: state,
    },
    null,
    2
  );
}

export function parseImportedState(rawText) {
  const parsed = JSON.parse(rawText);
  const data = parsed?.data && typeof parsed.data === 'object' ? parsed.data : parsed;
  if (!data || typeof data !== 'object' || typeof data.decks !== 'object') {
    throw new Error('Geçersiz yedek dosyası formatı.');
  }
  return {
    version: 1,
    settings: {
      theme: ['system', 'light', 'dark'].includes(data.settings?.theme)
        ? data.settings.theme
        : 'system',
      shuffle: Boolean(data.settings?.shuffle),
    },
    decks: data.decks,
    studyDates: Array.isArray(data.studyDates) ? data.studyDates : [],
  };
}

export function resetAllState() {
  const fresh = createDefaultState();
  saveState(fresh);
  return fresh;
}
