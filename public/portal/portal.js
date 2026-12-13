const loginBtn = document.getElementById('login-btn');
const startGameBtn = document.getElementById('start-game-btn');
const authStatus = document.getElementById('auth-status');

let currentUser = null;

loginBtn.addEventListener('click', async () => {
  const inputName = window.prompt('닉네임을 입력하세요', currentUser?.nickname || '');
  if (inputName === null) return;

  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nickname: inputName })
  });
  const data = await res.json();

  if (data.loggedIn) {
    currentUser = data.user;
    authStatus.textContent = `${currentUser.nickname}님으로 로그인됨 (워커 ${currentUser.workerPid})`;
  }
});

startGameBtn.addEventListener('click', async () => {
  startGameBtn.disabled = true;
  try {
    const res = await fetch('/api/portal/start-game', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user: currentUser })
    });
    const data = await res.json();

    if (data.ok && data.redirectTo) {
      window.location.href = data.redirectTo;
    }
  } finally {
    startGameBtn.disabled = false;
  }
});