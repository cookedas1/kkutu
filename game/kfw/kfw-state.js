(function (global) {
  const MAX_SLOTS = 8;

  class KfwState {
    constructor() {
      this.reset();
    }

    reset() {
      this.round = 1;
      this.roundDuration = 90; // 초
      this.roundRemaining = 90;

      this.chainDuration = 7.0; // 초
      this.chainRemaining = 7.0;
      this.chainCount = 0;

      this.currentWord = '기체크로마토질량분석법';
      this.requiredChar = '법';
      this.usedWords = new Set([this.currentWord]);

      this.players = []; // { id, name, avatarUrl, score, isAi }
      this.turnIndex = 0;
      this.myId = null;
    }

    setPlayers(list) {
      this.players = (Array.isArray(list) ? list : []).slice(0, MAX_SLOTS).map((p, idx) => ({
        id: String(p.id ?? `slot_${idx}`),
        name: String(p.name || `플레이어${idx + 1}`),
        avatarUrl: p.avatarUrl || '',
        score: Number(p.score) || 0,
        isAi: Boolean(p.isAi)
      }));
      if (this.turnIndex >= this.players.length) {
        this.turnIndex = 0;
      }
    }

    getActivePlayer() {
      if (!this.players.length) return null;
      return this.players[this.turnIndex] || this.players[0];
    }

    getSortedRanking() {
      return [...this.players].sort((a, b) => b.score - a.score);
    }

    calcWordScore(word) {
      const lenBonus = Math.max(1, word.length) * 10;
      const chainBonus = this.chainCount * 5;
      return lenBonus + chainBonus;
    }

    applyAcceptedWord(playerId, word) {
      const clean = String(word || '').trim();
      if (!clean) return 0;

      this.chainCount += 1;
      const gained = this.calcWordScore(clean);

      const target = this.players.find((p) => p.id === String(playerId));
      if (target) {
        target.score += gained;
      }

      this.currentWord = clean;
      this.requiredChar = clean[clean.length - 1];
      this.usedWords.add(clean);

      // 체인 시간 리셋 (콤보가 쌓일수록 살짝 줄어들되 최소 3.5초 보장)
      this.chainDuration = Math.max(3.5, 7.0 - Math.min(2.5, this.chainCount * 0.15));
      this.chainRemaining = this.chainDuration;

      if (this.players.length > 0) {
        this.turnIndex = (this.turnIndex + 1) % this.players.length;
      }

      return gained;
    }

    advanceTurnOnTimeout() {
      this.chainCount = 0;
      this.chainDuration = 7.0;
      this.chainRemaining = this.chainDuration;
      if (this.players.length > 0) {
        this.turnIndex = (this.turnIndex + 1) % this.players.length;
      }
    }

    tick(dtSec) {
      let roundEnded = false;
      let chainTimedOut = false;

      this.roundRemaining = Math.max(0, this.roundRemaining - dtSec);
      if (this.roundRemaining <= 0) {
        roundEnded = true;
      }

      this.chainRemaining = Math.max(0, this.chainRemaining - dtSec);
      if (this.chainRemaining <= 0 && !roundEnded) {
        chainTimedOut = true;
        this.advanceTurnOnTimeout();
      }

      return { roundEnded, chainTimedOut };
    }
  }

  global.KfwState = KfwState;
  global.KFW_MAX_SLOTS = MAX_SLOTS;
})(window);