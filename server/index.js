const crypto = require('crypto');
const express = require('express');
const path = require('path');
const { findOrCreateByDiscord, getUserById, setNickname } = require('./db');

const router = express.Router();
const portalHtmlPath = path.join(__dirname, '../public/portal/portal.html');
const lobbyHtmlPath = path.join(__dirname, '../public/lobby/lobby.html');

const DISCORD_CLIENT_ID = process.env.DISCORD_CLIENT_ID;
const DISCORD_CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET;
const DISCORD_REDIRECT_URI =
  process.env.DISCORD_REDIRECT_URI || 'http://localhost:3000/auth/discord/callback';
const SESSION_SECRET = process.env.SESSION_SECRET || 'dev-secret-change-me';

const SERVERS = [
  {
    id: 1,
    name: '1번 서버',
    status: 'online',
    url: '/?server=1'
  }
];

function signValue(payloadBase64) {
  return crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadBase64)
    .digest('base64url');
}

function createSignedToken(obj) {
  const payload = Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  const sig = signValue(payload);
  return `${payload}.${sig}`;
}

function verifySignedToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;

  const expectedSig = signValue(payload);
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  return header.split(';').reduce((acc, part) => {
    const idx = part.indexOf('=');
    if (idx === -1) return acc;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    acc[key] = val;
    return acc;
  }, {});
}

function buildAvatarUrl(userId, avatarHash) {
  if (!userId || !avatarHash) return null;
  const ext = avatarHash.startsWith('a_') ? 'gif' : 'png';
  return `https://cdn.discordapp.com/avatars/${userId}/${avatarHash}.${ext}?size=128`;
}

function getSessionPayload(req) {
  const cookies = parseCookies(req);
  const session = verifySignedToken(cookies.moremi_session);
  if (!session || Date.now() > session.exp) return null;
  return session;
}

function servePortalOrLobby(req, res) {
  const hasServer = typeof req.query.server === 'string' && req.query.server.trim() !== '';
  const hasRoom = typeof req.query.room === 'string' && req.query.room.trim() !== '';

  if (hasServer || hasRoom) {
    return res.sendFile(lobbyHtmlPath);
  }
  return res.sendFile(portalHtmlPath);
}

router.get('/', servePortalOrLobby);
router.get('/portal', servePortalOrLobby);

router.get('/api/servers', (req, res) => {
  res.json({ servers: SERVERS });
});

router.get('/auth/discord', (req, res) => {
  if (!DISCORD_CLIENT_ID) {
    return res.status(500).send('DISCORD_CLIENT_ID 환경 변수가 설정되지 않았습니다.');
  }

  const state = crypto.randomBytes(16).toString('hex');
  res.cookie('discord_oauth_state', createSignedToken({ state, exp: Date.now() + 10 * 60 * 1000 }), {
    httpOnly: true,
    sameSite: 'lax',
    path: '/'
  });

  const params = new URLSearchParams({
    client_id: DISCORD_CLIENT_ID,
    redirect_uri: DISCORD_REDIRECT_URI,
    response_type: 'code',
    scope: 'identify',
    state
  });

  res.redirect(`https://discord.com/oauth2/authorize?${params.toString()}`);
});

router.get('/auth/discord/callback', async (req, res) => {
  try {
    const { code, state } = req.query;
    const cookies = parseCookies(req);
    const savedState = verifySignedToken(cookies.discord_oauth_state);

    if (!code || !savedState || savedState.state !== state || Date.now() > savedState.exp) {
      return res.status(400).send('인증 상태가 유효하지 않습니다. 다시 로그인해 주세요.');
    }

    const tokenRes = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: DISCORD_CLIENT_ID,
        client_secret: DISCORD_CLIENT_SECRET,
        grant_type: 'authorization_code',
        code: String(code),
        redirect_uri: DISCORD_REDIRECT_URI
      })
    });

    if (!tokenRes.ok) {
      return res.status(502).send('디스코드 토큰 발급에 실패했습니다.');
    }

    const tokenData = await tokenRes.json();

    const userRes = await fetch('https://discord.com/api/users/@me', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` }
    });

    if (!userRes.ok) {
      return res.status(502).send('디스코드 유저 정보를 불러오지 못했습니다.');
    }

    const discordUser = await userRes.json();
    const discordUsername = discordUser.global_name || discordUser.username || '디스코드유저';
    const avatarUrl = buildAvatarUrl(discordUser.id, discordUser.avatar);

    const { user } = await findOrCreateByDiscord({
      discordId: String(discordUser.id),
      discordUsername,
      avatarUrl
    });

    const sessionPayload = {
      userId: user.id,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000
    };

    res.clearCookie('discord_oauth_state', { path: '/' });
    res.cookie('moremi_session', createSignedToken(sessionPayload), {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000,
      path: '/'
    });

    res.redirect('/');
  } catch (err) {
    console.error('Discord OAuth callback error:', err);
    res.status(500).send('로그인 처리 중 오류가 발생했습니다.');
  }
});

router.get('/api/auth/me', async (req, res) => {
  try {
    const session = getSessionPayload(req);
    if (!session) {
      return res.json({ loggedIn: false, needsNickname: false, user: null });
    }

    const dbUser = await getUserById(session.userId);
    if (!dbUser) {
      return res.json({ loggedIn: false, needsNickname: false, user: null });
    }

    const needsNickname = !dbUser.nickname;
    res.json({
      loggedIn: true,
      needsNickname,
      user: {
        id: dbUser.id,
        discordId: dbUser.discord_id,
        nickname: dbUser.nickname,
        avatarUrl: dbUser.avatar_url,
        level: dbUser.level,
        exp: dbUser.exp
      }
    });
  } catch (err) {
    console.error('/api/auth/me error:', err);
    res.status(500).json({ loggedIn: false, error: '유저 조회 실패' });
  }
});


router.get('/api/servers/status', (req, res) => {
  const getState = req.app?.locals?.getLatestLobbyState;
  const latestState = typeof getState === 'function' ? getState() : null;
  const currentPlayers = Array.isArray(latestState?.members)
    ? latestState.members.length
    : 0;

  res.json({
    servers: [
      {
        id: 1,
        name: '1번 서버',
        currentPlayers,
        maxPlayers: 50
      }
    ]
  });
});

router.get('/api/health', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, ts: Date.now() });
});

router.post('/api/user/nickname', async (req, res) => {
  try {
    const session = getSessionPayload(req);
    if (!session) {
      return res.status(401).json({ ok: false, error: '로그인이 필요합니다.' });
    }

    const result = await setNickname(session.userId, req.body?.nickname);
    if (result.error) {
      return res.status(400).json({ ok: false, error: result.error });
    }

    res.json({
      ok: true,
      user: {
        id: result.user.id,
        discordId: result.user.discord_id,
        nickname: result.user.nickname,
        avatarUrl: result.user.avatar_url,
        level: result.user.level,
        exp: result.user.exp
      }
    });
  } catch (err) {
    console.error('/api/user/nickname error:', err);
    res.status(500).json({ ok: false, error: '닉네임 저장 중 오류가 발생했습니다.' });
  }
});

router.post('/api/auth/logout', (req, res) => {
  res.clearCookie('moremi_session', { path: '/' });
  res.json({ ok: true });
});

router.get('/lobby', (req, res) => {
  res.redirect('/?server=1');
});

module.exports = router;