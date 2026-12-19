(function () {
  const state = new window.KfwState();

  const els = {
    roundBadge: document.getElementById('kfw-round-badge'),
    chainBadge: document.getElementById('kfw-chain-badge'),
    nextCharHint: document.getElementById('kfw-next-char-hint'),
    currentWord: document.getElementById('kfw-current-word'),
    roundBar: document.getElementById('kfw-round-bar'),
    roundSec: document.getElementById('kfw-round-sec'),
    chainBar: document.getElementById('kfw-chain-bar'),
    chainSec: document.getElementById('kfw-chain-sec'),
    playersGrid: document.getElementById('kfw-players-grid'),
    rankingList: document.getElementById('kfw-ranking-list'),
    aliveCount: document.getElementById('kfw-alive-count'),
    feedLog: document.getElementById('kfw-feed-log'),
    form: document.getElementById('kfw-input-form'),
    input: document.getElementById('kfw-unified-input'),
    helpBtn: document.getElementById('kfw-help-btn'),
    exitBtn: document.getElementById('kfw-exit-btn'),
    helpModal: document.getElementById('kfw-help-modal'),
    helpClose: document.getElementById('kfw-help-close'),
    helpOk: document.getElementById('kfw-help-ok')
  };

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  const ui = {
    pulseWord() {
      if (!els.currentWord) return;
      els.currentWord.classList.remove('is-pop');
      void els.currentWord.offsetWidth;
      els.currentWord.classList.add('is-pop');
    },

    appendFeed({ type = 'chat', sender = '', text = '' }) {
      if (!els.feedLog) return;
      const div = document.createElement('div');
      div.className = `feed-line ${type === 'system' ? 'is-system' : type === 'word' ? 'is-word' : ''}`;
      if (type === 'chat') {
        div.innerHTML = `<span class="feed-sender">${escapeHtml(sender)}:</span><span>${escapeHtml(text)}</span>`;
      } else {
        div.textContent = text;
      }
      els.feedLog.appendChild(div);
      els.feedLog.scrollTop = els.feedLog.scrollHeight;
    },

    renderTimersOnly() {
      const roundPct = Math.max(0, Math.min(100, (state.roundRemaining / state.roundDuration) * 100));
      const chainPct = Math.max(0, Math.min(100, (state.chainRemaining / state.chainDuration) * 100));

      if (els.roundBar) els.roundBar.style.width = `${roundPct}%`;
      if (els.roundSec) els.roundSec.textContent = `${Math.ceil(state.roundRemaining)}s`;

      if (els.chainBar) {
        els.chainBar.style.width = `${chainPct}%`;
        els.chainBar.classList.toggle('is-danger', chainPct <= 30);
      }
      if (els.chainSec) els.chainSec.textContent = `${state.chainRemaining.toFixed(1)}s`;
    },

    renderPlayersAndRanking() {
      const active = state.getActivePlayer();
      const activeId = active ? active.id : null;

      if (els.playersGrid) {
        const slots = [];
        for (let i = 0; i < window.KFW_MAX_SLOTS; i++) {
          const p = state.players[i];
          if (!p) {
            slots.push(`
              <div class="player-slot is-empty" aria-hidden="true">
                <div class="player-avatar">-</div>
                <div class="player-name">빈 슬롯</div>
                <div class="player-score">0</div>
              </div>
            `);
          } else {
            const isTurn = p.id === activeId;
            const initial = escapeHtml(p.name.slice(0, 1).toUpperCase());
            const avatarHtml = p.avatarUrl
              ? `<img src="${escapeHtml(p.avatarUrl)}" alt="${escapeHtml(p.name)}" />`
              : initial;
            slots.push(`
              <div class="player-slot ${isTurn ? 'is-turn' : ''}">
                <div class="player-avatar">${avatarHtml}</div>
                <div class="player-name" title="${escapeHtml(p.name)}">${escapeHtml(p.name)}</div>
                <div class="player-score">${p.score}</div>
              </div>
            `);
          }
        }
        els.playersGrid.innerHTML = slots.join('');
      }

      const ranked = state.getSortedRanking();
      if (els.aliveCount) els.aliveCount.textContent = `${ranked.length}명`;
      if (els.rankingList) {
        els.rankingList.innerHTML = ranked
          .map(
            (p, idx) => `
              <li class="rank-item ${idx === 0 ? 'is-top1' : ''}">
                <span class="rank-pos">${idx + 1}등</span>
                <span class="rank-name">${escapeHtml(p.name)}</span>
                <span class="rank-score">${p.score}점</span>
              </li>
            `
          )
          .join('');
      }
    },

    renderAll() {
      if (els.roundBadge) els.roundBadge.textContent = `ROUND ${state.round}`;
      if (els.chainBadge) els.chainBadge.textContent = `CHAIN ${state.chainCount}`;
      if (els.currentWord) els.currentWord.textContent = state.currentWord;
      if (els.nextCharHint) {
        els.nextCharHint.textContent = `다음 글자: "${state.requiredChar}"`;
      }
      this.renderTimersOnly();
      this.renderPlayersAndRanking();
    }
  };

  const controller = new window.KfwController(state, ui);

  // 초기 내 프로필 불러오기 (실패 시 테스트용 기본 플레이어 1명 배치)
  (async function initMe() {
    let me = { id: 'me_1', name: '나', avatarUrl: '', score: 0 };
    try {
      const res = await fetch('/api/auth/me', { cache: 'no-store' });
      const data = await res.json();
      if (data.loggedIn && data.user) {
        me = {
          id: String(data.user.id),
          name: data.user.nickname || '플레이어',
          avatarUrl: data.user.avatarUrl || '',
          score: 0
        };
      }
    } catch {
      // 기본값 유지
    }
    state.myId = me.id;
    state.setPlayers([me]);
    ui.renderAll();
    controller.bindSocketEvents();
    controller.startLoop();
  })();

  // Enter 또는 보내기 버튼으로 제출
  els.form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const val = els.input?.value || '';
    if (!val.trim()) return;
    if (els.input) els.input.value = '';
    await controller.handleSubmit(val);
    els.input?.focus();
  });

  // 도움말 모달
  const openHelp = () => els.helpModal?.classList.add('is-open');
  const closeHelp = () => els.helpModal?.classList.remove('is-open');
  els.helpBtn?.addEventListener('click', openHelp);
  els.helpClose?.addEventListener('click', closeHelp);
  els.helpOk?.addEventListener('click', closeHelp);
  els.helpModal?.addEventListener('click', (e) => {
    if (e.target === els.helpModal) closeHelp();
  });

  // 나가기 버튼
  els.exitBtn?.addEventListener('click', () => {
    controller.exitToLobby();
  });
})();