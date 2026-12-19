(async function () {
  const params = new URLSearchParams(window.location.search);
  const serverId = params.get('server') || '1';
  const roomId = params.get('room') || '';

  const socket = io();
  const initialVolumePct = window.MoremiBgm ? window.MoremiBgm.getVolumePct() : 50;

  let currentUser = {
    id: null,
    nickname: '게스트',
    level: 1,
    exp: 0,
    avatarUrl: null
  };
  let roomPlayers = [];

  const headingEl = document.getElementById('room-heading');
  const subInfoEl = document.getElementById('room-sub-info');
  const slotsGridEl = document.getElementById('player-slots-grid');
  const exitLink = document.getElementById('room-exit-link');
  const startGameBtn = document.getElementById('room-start-game-btn');
  startGameBtn?.addEventListener('click', () => {
    const params = new URLSearchParams(window.location.search);
    const serverId = params.get('server') || '1';
    const roomId = params.get('room') || '';
    if (window.MoremiBgm) window.MoremiBgm.savePosition();

    window.location.href = `/game/kfw/index.html?server=${encodeURIComponent(serverId)}&room=${encodeURIComponent(roomId)}`;
  });

  const chatMessagesEl = document.getElementById('chat-messages');
  const chatForm = document.getElementById('chat-form');
  const chatInput = document.getElementById('chat-input');

  const settingsModal = document.getElementById('settings-modal');
  const closeSettingsBtn = document.getElementById('close-settings-modal-btn');
  const okSettingsBtn = document.getElementById('ok-settings-modal-btn');
  const volumeSlider = document.getElementById('bgm-volume-slider');
  const volumeValueEl = document.getElementById('bgm-volume-value');

  const infoModal = document.getElementById('info-modal');
  const infoTitleEl = document.getElementById('info-modal-title');
  const infoDescEl = document.getElementById('info-modal-desc');
  const closeInfoBtn = document.getElementById('close-info-modal-btn');
  const okInfoBtn = document.getElementById('ok-info-modal-btn');

  if (volumeSlider) volumeSlider.value = String(initialVolumePct);
  if (volumeValueEl) volumeValueEl.textContent = `${initialVolumePct}%`;

  exitLink.href = `/?server=${encodeURIComponent(serverId)}`;
  headingEl.textContent = roomId ? `방 #${roomId}` : '방 대기 중';
  subInfoEl.textContent = `${serverId}번 서버 · 방 ID ${roomId || '-'}`;

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderPlayerSlots(maxSlots = 4) {
    const count = Math.max(maxSlots, roomPlayers.length || 4);
    const cards = [];

    for (let i = 0; i < count; i++) {
      const p = roomPlayers[i];
      if (p) {
        const initial = escapeHtml((p.nickname || '게스트').slice(0, 1).toUpperCase());
        const avatarHtml = p.avatarUrl
          ? `<img src="${escapeHtml(p.avatarUrl)}" alt="${escapeHtml(p.nickname)}" class="slot-avatar" />`
          : `<div class="slot-avatar">${initial}</div>`;

        cards.push(`
          <article class="player-slot-card">
            ${avatarHtml}
            <div class="slot-nick">${escapeHtml(p.nickname || '게스트')}</div>
            <div class="slot-meta">LV.${Number(p.level) || 1} · EXP ${Number(p.exp) || 0}</div>
          </article>
        `);
      } else {
        cards.push(`
          <article class="player-slot-card is-empty">
            <div class="slot-avatar">+</div>
            <div class="slot-nick">빈 자리</div>
            <div class="slot-meta">대기 중</div>
          </article>
        `);
      }
    }

    slotsGridEl.innerHTML = cards.join('');
  }

  function appendChat(sender, text, isSystem = false) {
    const line = document.createElement('div');
    line.className = `chat-line ${isSystem ? 'system-line' : ''}`;
    if (isSystem) {
      line.innerHTML = `<span class="chat-msg">${escapeHtml(text)}</span>`;
    } else {
      line.innerHTML = `<strong class="chat-sender">${escapeHtml(sender)}:</strong> <span class="chat-msg">${escapeHtml(text)}</span>`;
    }
    chatMessagesEl.appendChild(line);
    chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
  }

  function openSettingsModal() {
    const pct = window.MoremiBgm ? window.MoremiBgm.getVolumePct() : initialVolumePct;
    if (volumeSlider) volumeSlider.value = String(pct);
    if (volumeValueEl) volumeValueEl.textContent = `${pct}%`;
    settingsModal.classList.add('is-open');
  }

  function closeSettingsModal() {
    settingsModal.classList.remove('is-open');
  }

  function openInfoModal(title, desc) {
    infoTitleEl.textContent = title;
    infoDescEl.textContent = desc;
    infoModal.classList.add('is-open');
  }

  function closeInfoModal() {
    infoModal.classList.remove('is-open');
  }

  volumeSlider?.addEventListener('input', () => {
    const pct = window.MoremiBgm
      ? window.MoremiBgm.setVolumePct(volumeSlider.value)
      : Math.min(100, Math.max(0, Number(volumeSlider.value) || 0));
    if (volumeValueEl) volumeValueEl.textContent = `${pct}%`;
  });

  closeSettingsBtn?.addEventListener('click', closeSettingsModal);
  okSettingsBtn?.addEventListener('click', closeSettingsModal);
  settingsModal?.addEventListener('click', (e) => {
    if (e.target === settingsModal) closeSettingsModal();
  });

  closeInfoBtn?.addEventListener('click', closeInfoModal);
  okInfoBtn?.addEventListener('click', closeInfoModal);
  infoModal?.addEventListener('click', (e) => {
    if (e.target === infoModal) closeInfoModal();
  });

  document.querySelectorAll('.rail-btn[data-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const action = btn.getAttribute('data-action');
      if (action === 'settings') {
        openSettingsModal();
      } else if (action === 'help') {
        openInfoModal('도움말', '현재 대기방 화면입니다. 설정에서 브금 음량을 조절하고, 방 나가기로 로비로 돌아갈 수 있습니다.');
      }
    });
  });

  exitLink?.addEventListener('click', (e) => {
    e.preventDefault();
    if (window.MoremiBgm) window.MoremiBgm.savePosition();
    socket.emit('lobby:leave');
    socket.disconnect();
    window.location.href = `/?server=${encodeURIComponent(serverId)}`;
  });

  chatForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = chatInput.value.trim();
    if (!text) return;
    socket.emit('lobby:chat', { sender: currentUser.nickname, text });
    chatInput.value = '';
  });

  socket.on('lobby:chat', (msg) => {
    if (!msg || !msg.text) return;
    appendChat(msg.sender, msg.text, Boolean(msg.isSystem));
  });

  socket.on('lobby:state', (snapshot) => {
    if (!snapshot || !Array.isArray(snapshot.rooms)) return;
    const matched = snapshot.rooms.find((r) => String(r.id) === String(roomId));
    if (matched) {
      headingEl.textContent = matched.title || `방 #${roomId}`;
      const maxP = Number(matched.maxPlayers) || 4;
      const curP = Array.isArray(matched.memberSocketIds)
        ? matched.memberSocketIds.length
        : (Number(matched.players) || 1);
      subInfoEl.textContent = `${serverId}번 서버 · 한국어 끝말잇기 · ${curP}/${maxP}명`;

      if (Array.isArray(snapshot.members) && Array.isArray(matched.memberSocketIds)) {
        roomPlayers = matched.memberSocketIds.map((sockId) => {
          const found = snapshot.members.find((m) => m.socketId === sockId);
          if (found) {
            return {
              nickname: found.name,
              level: found.level,
              exp: found.exp ?? 0,
              avatarUrl: found.avatarUrl ?? null
            };
          }
          return {
            nickname: currentUser.nickname,
            level: currentUser.level,
            exp: currentUser.exp,
            avatarUrl: currentUser.avatarUrl
          };
        });
      }
      renderPlayerSlots(maxP);
    }
  });

  try {
    const res = await fetch('/api/auth/me', { cache: 'no-store' });
    const data = await res.json();
    if (data.loggedIn && data.user) {
      currentUser = {
        id: data.user.id,
        nickname: data.user.nickname || '게스트',
        level: data.user.level ?? 1,
        exp: data.user.exp ?? 0,
        avatarUrl: data.user.avatarUrl || null
      };
    }
  } catch (err) {
    console.error('방 유저 정보 조회 실패:', err);
  }

  roomPlayers = [currentUser];
  renderPlayerSlots(4);

  socket.emit('lobby:hello', {
    userId: currentUser.id,
    name: currentUser.nickname,
    level: currentUser.level
  });
})();