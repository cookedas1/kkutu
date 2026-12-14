(function () {
  const VOLUME_KEY = 'moremi_bgm_volume';
  const TIME_KEY = 'moremi_bgm_time';
  const SAVED_AT_KEY = 'moremi_bgm_saved_at';

  const bgmAudio = new Audio('/assets/bgm/lobby.mp3');
  bgmAudio.preload = 'auto';
  bgmAudio.loop = true;

  function getSavedVolumePct() {
    const raw = Number(localStorage.getItem(VOLUME_KEY));
    return Number.isFinite(raw) ? Math.min(100, Math.max(0, raw)) : 50;
  }

  function applyVolumePct(pct) {
    const clamped = Math.min(100, Math.max(0, Number(pct) || 0));
    bgmAudio.volume = clamped / 100;
    localStorage.setItem(VOLUME_KEY, String(clamped));
    return clamped;
  }

  function persistPlaybackPosition() {
    if (!Number.isFinite(bgmAudio.currentTime)) return;
    localStorage.setItem(TIME_KEY, String(bgmAudio.currentTime));
    localStorage.setItem(SAVED_AT_KEY, String(Date.now()));
  }

  let restoredOnce = false;
  function restorePlaybackPosition() {
    if (restoredOnce) return;
    const savedTime = Number(localStorage.getItem(TIME_KEY));
    const savedAt = Number(localStorage.getItem(SAVED_AT_KEY));
    if (!Number.isFinite(savedTime) || savedTime < 0) {
      restoredOnce = true;
      return;
    }

    let targetTime = savedTime;
    if (!bgmAudio.paused && Number.isFinite(savedAt) && savedAt > 0) {
      targetTime += Math.max(0, (Date.now() - savedAt) / 1000);
    }

    if (Number.isFinite(bgmAudio.duration) && bgmAudio.duration > 0) {
      targetTime = targetTime % bgmAudio.duration;
    }

    try {
      bgmAudio.currentTime = targetTime;
      restoredOnce = true;
    } catch {
      // loadedmetadata / canplay에서 재시도
    }
  }

  function tryPlay() {
    restorePlaybackPosition();
    if (!bgmAudio.paused) return;
    bgmAudio.play().catch(() => { });
  }

  applyVolumePct(getSavedVolumePct());

  bgmAudio.addEventListener('loadedmetadata', restorePlaybackPosition, { once: true });
  bgmAudio.addEventListener('canplay', restorePlaybackPosition, { once: true });

  window.addEventListener('pagehide', persistPlaybackPosition);
  window.addEventListener('beforeunload', persistPlaybackPosition);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      persistPlaybackPosition();
    } else {
      tryPlay();
    }
  });

  setInterval(() => {
    if (!bgmAudio.paused) {
      persistPlaybackPosition();
    }
  }, 500);

  document.addEventListener('pointerdown', tryPlay, { once: true });
  document.addEventListener('keydown', tryPlay, { once: true });
  tryPlay();

  window.MoremiBgm = {
    audio: bgmAudio,
    getVolumePct: getSavedVolumePct,
    setVolumePct(pct) {
      const applied = applyVolumePct(pct);
      tryPlay();
      return applied;
    },
    play: tryPlay,
    savePosition: persistPlaybackPosition
  };
  function clearSavedTime() {
    try {
      localStorage.removeItem('moremi_bgm_time');
    } catch (err) {
      console.warn('BGM 저장 시간 삭제 실패:', err);
    }
    if (audio) {
      try {
        audio.currentTime = 0;
      } catch { }
    }
  }

  function resetAndRestart() {
    clearSavedTime();
    if (audio) {
      audio.currentTime = 0;
      audio.play().catch(() => { });
    }
  }
})();