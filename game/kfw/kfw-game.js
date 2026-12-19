(function (global) {
  const HANGUL_ONLY = /^[가-힣]{2,}$/;

  // 초성 'ㄹ' 두음법칙 매핑
  const DUEUM_MAP = {
    라: '나', 락: '낙', 란: '난', 랄: '날', 람: '남', 랍: '납', 랑: '낭',
    래: '내', 랭: '냉', 려: '여', 력: '역', 련: '연', 렬: '열', 렴: '염',
    렵: '엽', 령: '영', 례: '예', 로: '노', 록: '녹', 론: '논', 롱: '농',
    뢰: '뇌', 료: '요', 룡: '용', 루: '누', 룩: '눅', 룬: '눈', 룰: '눌',
    륭: '융', 르: '느', 른: '는', 름: '늠', 릉: '능', 리: '이', 린: '인',
    림: '임', 립: '입', 랑2: '낭'
  };

  class KfwController {
    constructor(state, ui) {
      this.state = state;
      this.ui = ui;
      this.socket = typeof global.io === 'function' ? global.io() : null;
      this.params = new URLSearchParams(global.location.search);
      this.serverId = this.params.get('server') || '1';
      this.roomId = this.params.get('room') || 'default';
      this.loopTimer = null;
      this.lastTickAt = Date.now();
    }

    getAllowedFirstChars(requiredChar) {
      const set = new Set([requiredChar]);
      if (DUEUM_MAP[requiredChar]) {
        set.add(DUEUM_MAP[requiredChar]);
      }
      return set;
    }

    /**
     * 입력값이 끝말잇기 단어인지 채팅인지 판별
     * - 제시글자로 시작하는 2글자 이상 순수 한글이면 단어 시도로 처리
     * - 그 외에는 일반 채팅으로 처리
     */
    classifyInput(rawText) {
      const text = String(rawText || '').trim();
      if (!text) return { kind: 'empty', text: '' };

      const allowed = this.getAllowedFirstChars(this.state.requiredChar);
      const startsWithValidChar = allowed.has(text[0]);

      if (HANGUL_ONLY.test(text) && startsWithValidChar) {
        return { kind: 'word', text };
      }

      return { kind: 'chat', text };
    }

    async validateWord(word) {
      if (this.state.usedWords.has(word)) {
        return { ok: false, reason: '이미 사용한 단어입니다.' };
      }

      // 서버 사전 검증 API가 있으면 호출, 없으면 기본 한글 규칙 통과
      try {
        const res = await fetch(`/api/dict/check?word=${encodeURIComponent(word)}`, {
          cache: 'no-store'
        });
        if (res.ok) {
          const data = await res.json();
          if (typeof data.valid === 'boolean' && !data.valid) {
            return { ok: false, reason: data.reason || '사전에 없는 단어입니다.' };
          }
        }
      } catch {
        // 오프라인/로컬 테스트 시 폴백 허용
      }

      return { ok: true };
    }

    async handleSubmit(rawInput) {
      const parsed = this.classifyInput(rawInput);
      if (parsed.kind === 'empty') return;

      const me = this.state.players.find((p) => p.id === this.state.myId) || this.state.players[0];
      const senderName = me ? me.name : '나';

      if (parsed.kind === 'chat') {
        this.ui.appendFeed({ type: 'chat', sender: senderName, text: parsed.text });
        if (this.socket) {
          this.socket.emit('kfw:chat', {
            serverId: this.serverId,
            roomId: this.roomId,
            sender: senderName,
            text: parsed.text
          });
        }
        return;
      }

      // 단어 시도 처리
      const active = this.state.getActivePlayer();
      if (active && this.state.myId && active.id !== this.state.myId) {
        // 내 턴이 아닐 때 제시글자 단어를 치면 채팅으로 안내
        this.ui.appendFeed({ type: 'chat', sender: senderName, text: parsed.text });
        return;
      }

      const check = await this.validateWord(parsed.text);
      if (!check.ok) {
        this.ui.appendFeed({
          type: 'system',
          text: `"${parsed.text}" 단어 불가: ${check.reason}`
        });
        return;
      }

      const actorId = active ? active.id : this.state.myId || 'me';
      const gained = this.state.applyAcceptedWord(actorId, parsed.text);
      this.ui.appendFeed({
        type: 'word',
        text: `${senderName} → "${parsed.text}" (+${gained}점, ${this.state.chainCount}체인)`
      });
      this.ui.pulseWord();
      this.ui.renderAll();

      if (this.socket) {
        this.socket.emit('kfw:word', {
          serverId: this.serverId,
          roomId: this.roomId,
          word: parsed.text,
          scoreGain: gained
        });
      }
    }

    startLoop() {
      if (this.loopTimer) clearInterval(this.loopTimer);
      this.lastTickAt = Date.now();

      this.loopTimer = setInterval(() => {
        const now = Date.now();
        const dt = (now - this.lastTickAt) / 1000;
        this.lastTickAt = now;

        const { roundEnded, chainTimedOut } = this.state.tick(dt);
        if (chainTimedOut) {
          this.ui.appendFeed({
            type: 'system',
            text: 'chain시간이 종료되어 턴이 넘어갔습니다.'
          });
        }
        if (roundEnded) {
          this.ui.appendFeed({
            type: 'system',
            text: `라운드 ${this.state.round} 종료! 최종 순위를 확인하세요.`
          });
          clearInterval(this.loopTimer);
        }
        this.ui.renderTimersOnly();
        if (chainTimedOut) {
          this.ui.renderPlayersAndRanking();
        }
      }, 100);
    }

    bindSocketEvents() {
      if (!this.socket) return;

      this.socket.emit('kfw:join', {
        serverId: this.serverId,
        roomId: this.roomId
      });

      this.socket.on('kfw:sync', (payload) => {
        if (!payload) return;
        if (payload.myId) this.state.myId = String(payload.myId);
        if (Array.isArray(payload.players)) this.state.setPlayers(payload.players);
        if (payload.currentWord) {
          this.state.currentWord = payload.currentWord;
          this.state.requiredChar = payload.currentWord[payload.currentWord.length - 1];
        }
        if (typeof payload.round === 'number') this.state.round = payload.round;
        if (typeof payload.roundRemaining === 'number') this.state.roundRemaining = payload.roundRemaining;
        if (typeof payload.chainRemaining === 'number') this.state.chainRemaining = payload.chainRemaining;
        if (typeof payload.chainCount === 'number') this.state.chainCount = payload.chainCount;
        this.ui.renderAll();
      });

      this.socket.on('kfw:chat', (msg) => {
        if (!msg || !msg.text) return;
        this.ui.appendFeed({
          type: msg.isSystem ? 'system' : 'chat',
          sender: msg.sender || '유저',
          text: msg.text
        });
      });
    }

    exitToLobby() {
      if (this.loopTimer) clearInterval(this.loopTimer);
      if (this.socket) {
        this.socket.emit('kfw:leave', { serverId: this.serverId, roomId: this.roomId });
      }
      global.location.href = `/?server=${encodeURIComponent(this.serverId)}`;
    }
  }

  global.KfwController = KfwController;
})(window);