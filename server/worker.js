require('dotenv').config();
const http = require('http');
const express = require('express');
const path = require('path');
const { Server } = require('socket.io');
const portalRoutes = require('./index');
const { isValidWordInDb } = require('../dict');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, '../public')));
app.use('/assets', express.static(path.join(__dirname, '../assets')));
app.use('/', portalRoutes);
app.use('/game', express.static('/root/game'));

// 144k+ DB 사전 단어 검증 엔드포인트
app.get('/api/dict/check', async (req, res) => {
  const word = String(req.query.word || '').trim();
  if (!word) {
    return res.status(400).json({ valid: false, reason: '단어가 비어 있습니다.' });
  }

  try {
    const exists = await isValidWordInDb(word);
    if (!exists) {
      return res.json({ valid: false, reason: '144k 사전에 없는 단어입니다.' });
    }
    return res.json({ valid: true });
  } catch (err) {
    console.error('사전 조회 오류:', err);
    return res.status(500).json({ valid: false, reason: '사전 서버 오류' });
  }
});

let latestLobbyState = { rooms: [], members: [] };

process.on('message', (msg) => {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'lobby:state') {
    latestLobbyState = msg.data || { rooms: [], members: [] };
    io.emit('lobby:state', msg.data);
  } else if (msg.type === 'lobby:chat') {
    io.emit('lobby:chat', msg.data);
  } else if (msg.type === 'auth:duplicate-session') {
    const targetSocket = io.sockets.sockets.get(msg.targetSocketId);
    if (targetSocket) {
      targetSocket.emit('auth:duplicate-session', { message: msg.message });
      setTimeout(() => targetSocket.disconnect(true), 50);
    }
  }
});

app.locals.getLatestLobbyState = () => latestLobbyState;

io.on('connection', (socket) => {
  socket.on('lobby:hello', (profile) => {
    if (typeof process.send === 'function') {
      process.send({
        type: 'lobby:join',
        socketId: socket.id,
        userId: profile?.userId ?? null,
        name: profile?.name || '게스트',
        level: Number(profile?.level) || 1
      });
    }
  });

  socket.on('lobby:leave', () => {
    if (typeof process.send === 'function') {
      process.send({
        type: 'lobby:leave',
        socketId: socket.id
      });
    }
  });

  socket.on('lobby:chat', (payload) => {
    const cleanText = String(payload?.text || '').trim();
    if (!cleanText || typeof process.send !== 'function') return;
    process.send({
      type: 'lobby:chat',
      sender: String(payload?.sender || '게스트').slice(0, 24),
      text: cleanText.slice(0, 120),
      isSystem: false
    });
  });

  socket.on('room:create', (payload) => {
    const cleanTitle = String(payload?.title || '').trim();
    if (!cleanTitle || typeof process.send !== 'function') return;
    process.send({
      type: 'room:create',
      socketId: socket.id,
      title: cleanTitle.slice(0, 24),
      mode: payload?.mode === 'ai' ? 'ai' : 'multi',
      maxPlayers: Number(payload?.maxPlayers) || 4,
      time: Number(payload?.time) || 7
    });
  });

  socket.on('room:join', (payload) => {
    if (!payload?.roomId || typeof process.send !== 'function') return;
    process.send({
      type: 'room:join',
      socketId: socket.id,
      roomId: Number(payload.roomId),
      playerName: String(payload?.playerName || '게스트').slice(0, 24)
    });
  });

  socket.on('disconnect', () => {
    if (typeof process.send !== 'function') {
      return;
    }
    process.send({
      type: 'lobby:disconnect',
      socketId: socket.id
    });
  });
});

server.listen(PORT, () => {
  console.log(`[WORKER ${process.pid}] http://localhost:${PORT} 실행 중`);
});