(() => {
  const CHECK_INTERVAL_MS = 6000;
  const REQUEST_TIMEOUT_MS = 3500;
  const MAX_CONSECUTIVE_FAILS = 2;

  let failCount = 0;
  let timerId = null;
  let isDisconnectedShown = false;
  let isReloading = false;

  function stopAudioCleanlyBeforeReload() {
    try {
      const bgm = window.MoremiBgm;
      if (bgm) {
        if (typeof bgm.pause === 'function') {
          bgm.pause();
        }
        if (typeof bgm.setVolume === 'function') {
          bgm.setVolume(0);
        }
      }
    } catch {}

    try {
      document.querySelectorAll('audio').forEach((el) => {
        try {
          el.muted = true;
          el.volume = 0;
          el.pause();
          el.src = '';
          el.load();
        } catch {}
      });
    } catch {}
  }

  function ensureDisconnectModal() {
    let overlay = document.getElementById('server-disconnect-overlay');
    if (overlay) return overlay;

    overlay = document.createElement('div');
    overlay.id = 'server-disconnect-overlay';
    overlay.setAttribute('role', 'alertdialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'server-disconnect-title');
    overlay.style.cssText = [
      'position:fixed',
      'inset:0',
      'z-index:2147483646',
      'display:none',
      'align-items:center',
      'justify-content:center',
      'padding:20px',
      'background:rgba(0,0,0,0.75)',
      'backdrop-filter:blur(3px)',
      "font-family:'Malgun Gothic','Apple SD Gothic Neo',sans-serif"
    ].join(';');

    overlay.innerHTML = `
      <div style="
        width:min(380px, 92vw);
        background:#16181f;
        color:#f3f5fa;
        border:1px solid rgba(255,255,255,0.14);
        border-radius:14px;
        padding:24px 22px 20px;
        text-align:center;
        box-shadow:0 20px 50px rgba(0,0,0,0.65);
      ">
        <div style="
          width:44px;
          height:44px;
          margin:0 auto 12px;
          border-radius:50%;
          background:rgba(239,68,68,0.16);
          color:#f87171;
          display:flex;
          align-items:center;
          justify-content:center;
          font-size:20px;
          font-weight:700;
        ">!</div>
        <h2 id="server-disconnect-title" style="
          margin:0 0 8px;
          font-size:16.5px;
          font-weight:700;
          color:#ffffff;
        ">서버와의 연결이 끊겼습니다.</h2>
        <p style="
          margin:0 0 18px;
          font-size:13.5px;
          line-height:1.5;
          color:#c4cbd9;
        ">다시 시도해주세요.</p>
        <button id="server-disconnect-reload-btn" type="button" style="
          width:100%;
          height:40px;
          border:0;
          border-radius:9px;
          background:#4f7cff;
          color:#ffffff;
          font-size:14px;
          font-weight:700;
          cursor:pointer;
        ">새로고침</button>
      </div>
    `;

    document.body.appendChild(overlay);

    const reloadBtn = document.getElementById('server-disconnect-reload-btn');
    if (reloadBtn && !reloadBtn.dataset.bound) {
      reloadBtn.dataset.bound = 'true';
      reloadBtn.addEventListener('click', () => {
        if (isReloading) return;
        isReloading = true;
        reloadBtn.disabled = true;
        stopAudioCleanlyBeforeReload();
        setTimeout(() => {
          window.location.reload();
        }, 30);
      });
    }

    return overlay;
  }

  function showDisconnectPopup() {
    if (isDisconnectedShown || isReloading) return;
    isDisconnectedShown = true;

    if (timerId) {
      clearInterval(timerId);
      timerId = null;
    }

    const overlay = ensureDisconnectModal();
    overlay.style.display = 'flex';
  }

  function hideDisconnectPopup() {
    isDisconnectedShown = false;
    failCount = 0;
    const overlay = document.getElementById('server-disconnect-overlay');
    if (overlay) {
      overlay.style.display = 'none';
    }
    if (!timerId && !isReloading) {
      timerId = setInterval(checkServerHealth, CHECK_INTERVAL_MS);
    }
  }

  async function checkServerHealth() {
    if (isDisconnectedShown || isReloading) return;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const res = await fetch('/api/health', {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }

      failCount = 0;
    } catch {
      clearTimeout(timeoutId);
      if (isReloading) return;
      failCount += 1;
      if (failCount >= MAX_CONSECUTIVE_FAILS) {
        showDisconnectPopup();
      }
    }
  }

  function startMonitoring() {
    if (!document.body) return;
    ensureDisconnectModal();
    checkServerHealth();
    if (!timerId) {
      timerId = setInterval(checkServerHealth, CHECK_INTERVAL_MS);
    }

    window.addEventListener('offline', () => {
      if (isReloading) return;
      failCount += 1;
      if (failCount >= MAX_CONSECUTIVE_FAILS) {
        showDisconnectPopup();
      }
    });

    window.addEventListener('online', () => {
      if (!isReloading) {
        hideDisconnectPopup();
        checkServerHealth();
      }
    });
  }

  if (document.body) {
    startMonitoring();
  } else {
    document.addEventListener('DOMContentLoaded', startMonitoring, { once: true });
  }
})();