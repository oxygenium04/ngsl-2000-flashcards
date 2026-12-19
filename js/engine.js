function shuffleArray(list) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Normalizes user text for fair Loop 3 spelling matching.
 */
export function normalizeText(str) {
  return String(str || '')
    .trim()
    .toLowerCase()
    .replace(/[\u2018\u2019`]/g, "'")
    .replace(/[.,!?;:"()]+/g, '')
    .replace(/\s+/g, ' ');
}

/**
 * Creates a fresh study session for a deck and loop (1, 2, or 3).
 */
export function createSession(deckWords, loopNumber, shuffle = false) {
  const ids = deckWords.map((w) => w.id);
  return {
    loop: loopNumber,
    queue: shuffle ? shuffleArray(ids) : ids,
    wrongPile: [],
    masteredIds: [],
    totalCount: ids.length,
    roundNumber: 1,
    totalAttempts: 0,
    startedAt: new Date().toISOString(),
  };
}

/**
 * Advances a recall (Loop 1 / Loop 2) or typing (Loop 3) session after an answer.
 * Automatically starts the next repeat round with ONLY wrongPile words — zero confirmation prompt.
 */
function advanceSession(session, isCorrect, shuffleOnRepeat = false) {
  if (!session || session.queue.length === 0) {
    return { session, event: 'loop_complete' };
  }

  const [currentId, ...restQueue] = session.queue;
  const nextMastered = [...session.masteredIds];
  const nextWrong = [...session.wrongPile];

  if (isCorrect) {
    if (!nextMastered.includes(currentId)) {
      nextMastered.push(currentId);
    }
  } else {
    if (!nextWrong.includes(currentId)) {
      nextWrong.push(currentId);
    }
  }

  const base = {
    ...session,
    masteredIds: nextMastered,
    totalAttempts: (session.totalAttempts || 0) + 1,
  };

  if (restQueue.length > 0) {
    return {
      session: {
        ...base,
        queue: restQueue,
        wrongPile: nextWrong,
      },
      event: 'next',
    };
  }

  // Current pass finished — immediately auto-repeat wrong words if any remain
  if (nextWrong.length > 0) {
    const repeatQueue = shuffleOnRepeat ? shuffleArray(nextWrong) : nextWrong;
    return {
      session: {
        ...base,
        queue: repeatQueue,
        wrongPile: [],
        roundNumber: (session.roundNumber || 1) + 1,
      },
      event: 'auto_repeat',
      repeatCount: nextWrong.length,
    };
  }

  // All words mastered!
  return {
    session: {
      ...base,
      queue: [],
      wrongPile: [],
    },
    event: 'loop_complete',
  };
}

export function answerRecall(session, isCorrect, shuffleOnRepeat = false) {
  return advanceSession(session, isCorrect, shuffleOnRepeat);
}

export function checkSpelling(wordObj, userInput) {
  const cleaned = normalizeText(userInput);
  if (!cleaned) return false;

  const candidates = [wordObj.en];
  if (Array.isArray(wordObj.alt)) {
    for (const a of wordObj.alt) {
      if (a) candidates.push(a);
    }
  }

  for (const cand of candidates) {
    if (cleaned === normalizeText(cand)) {
      return true;
    }
  }
  return false;
}

export function submitTypingResult(session, isCorrect, shuffleOnRepeat = false) {
  return advanceSession(session, isCorrect, shuffleOnRepeat);
}
