// Strictly manual audio playback — NEVER call playWordAudio automatically.
let sharedAudio = null;
let currentStateCallback = null;
let currentToken = 0;

function getAudioElement() {
  if (!sharedAudio) {
    sharedAudio = new Audio();
    sharedAudio.preload = 'auto';
    sharedAudio.setAttribute('playsinline', '');
  }
  return sharedAudio;
}

function setPlayingState(playing) {
  if (typeof currentStateCallback === 'function') {
    currentStateCallback(playing);
  }
}

export function stopAudio() {
  currentToken += 1;
  if (sharedAudio) {
    try {
      sharedAudio.pause();
      sharedAudio.currentTime = 0;
    } catch {
      // ignore
    }
  }
  if ('speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
  setPlayingState(false);
  currentStateCallback = null;
}

function fallbackSpeak(word, token) {
  if (!('speechSynthesis' in window)) {
    if (token === currentToken) setPlayingState(false);
    return;
  }
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(word);
    utter.lang = 'en-US';
    utter.rate = 0.92;
    utter.onend = () => {
      if (token === currentToken) setPlayingState(false);
    };
    utter.onerror = () => {
      if (token === currentToken) setPlayingState(false);
    };
    window.speechSynthesis.speak(utter);
  } catch {
    if (token === currentToken) setPlayingState(false);
  }
}

/**
 * Plays a pre-generated US English MP3 file on explicit user tap.
 * Falls back silently to Web Speech API (en-US) only if the MP3 fails to load/play.
 */
export function playWordAudio(audioPath, fallbackWord, onStateChange) {
  stopAudio();
  const token = currentToken;
  currentStateCallback = onStateChange || null;
  setPlayingState(true);

  const audio = getAudioElement();
  const clearHandlers = () => {
    audio.onended = null;
    audio.onerror = null;
  };

  audio.onended = () => {
    clearHandlers();
    if (token === currentToken) {
      setPlayingState(false);
      currentStateCallback = null;
    }
  };

  audio.onerror = () => {
    clearHandlers();
    if (token === currentToken) {
      fallbackSpeak(fallbackWord, token);
    }
  };

  try {
    audio.src = audioPath;
    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        clearHandlers();
        if (token === currentToken) {
          fallbackSpeak(fallbackWord, token);
        }
      });
    }
  } catch {
    clearHandlers();
    if (token === currentToken) {
      fallbackSpeak(fallbackWord, token);
    }
  }
}
