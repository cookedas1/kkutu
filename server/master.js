require('dotenv').config();
const cluster = require('cluster');
const os = require('os');
const { initDb } = require('./db');

if (cluster.isPrimary) {
  const numWorkers = Math.min(2, os.cpus().length);
  console.log(`[MASTER ${process.pid}] DB 초기화 후 워커 ${numWorkers}개 시작`);

  let rooms = []; // { id, title, mode, status, maxPlayers, time, memberSocketIds: [] }
  const liveClients = new Map(); // socketId -> { socketId, userId, name, level, status, workerId }

  function removeSocketFromAllRooms(socketId) {
    let changed = false;
    rooms = rooms.filter((room) => {
      if (!Array.isArray(room.memberSocketIds)) return false;
      const before = room.memberSocketIds.length;
      room.memberSocketIds = room.memberSocketIds.filter((id) => id !== socketId);
      if (room.memberSocketIds.length !== before) {
        changed = true;
      }
      if (room.memberSocketIds.length === 0) {
        changed = true;
        return false;
      }
      if (room.status === 'playing' && room.memberSocketIds.length < room.maxPlayers) {
        room.status = 'waiting';
      }
      return true;
    });
    return changed;
  }

  function getSnapshot() {
    const members = Array.from(liveClients.values()).map((m) => ({
      socketId: m.socketId,
      userId: m.userId,
      name: m.name,
      level: m.level,
      status: m.status
    }));

    const roomList = rooms.map((r) => ({
      id: r.id,
      title: r.title,
      mode: r.mode,
      status: r.status,
      players: r.memberSocketIds.length,
      memberSocketIds: r.memberSocketIds,
      maxPlayers: r.maxPlayers,
      time: r.time
    }));

    return { rooms: roomList, members };
  }

  function broadcastToWorkers(payload) {
    for (const id in cluster.workers) {
      const w = cluster.workers[id];
      if (w && !w.isDead()) {
        w.send(payload);
      }
    }
  }

  function attachWorkerListeners(worker) {
    worker.on('message', (msg) => {
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'lobby:join') {
        const incomingUserId = msg.userId != null ? String(msg.userId) : null;

        if (incomingUserId) {
          for (const [existingSockId, client] of liveClients.entries()) {
            if (client.userId === incomingUserId && existingSockId !== msg.socketId) {
              liveClients.delete(existingSockId);
              removeSocketFromAllRooms(existingSockId);
              if (cluster.workers[client.workerId] && !cluster.workers[client.workerId].isDead()) {
                cluster.workers[client.workerId].send({
                  type: 'auth:duplicate-session',
                  targetSocketId: existingSockId,
                  message: '다른 세션에서 접속하여 기존 연결이 정리되었습니다.'
                });
              }
            }
          }
        }

        liveClients.set(msg.socketId, {
          socketId: msg.socketId,
          userId: incomingUserId,
          name: msg.name || '게스트',
          level: Number(msg.level) || 1,
          status: '로비',
          workerId: worker.id
        });
        broadcastToWorkers({ type: 'lobby:state', data: getSnapshot() });
      } else if (msg.type === 'lobby:leave' || msg.type === 'lobby:disconnect') {
        const existed = liveClients.delete(msg.socketId);
        const roomChanged = removeSocketFromAllRooms(msg.socketId);
        if (existed || roomChanged) {
          broadcastToWorkers({ type: 'lobby:state', data: getSnapshot() });
        }
      } else if (msg.type === 'lobby:chat') {
        broadcastToWorkers({
          type: 'lobby:chat',
          data: {
            sender: msg.sender || '게스트',
            text: msg.text,
            isSystem: Boolean(msg.isSystem)
          }
        });
      } else if (msg.type === 'room:create') {
        removeSocketFromAllRooms(msg.socketId);
        const newRoom = {
          id: Number(msg.id) || Date.now(),
          title: msg.title,
          gameType: msg.gameType || 'kor-chain',
          mode: msg.mode === 'ai' ? 'ai' : 'multi',
          status: 'waiting',
          maxPlayers: Number(msg.maxPlayers) || 4,
          time: Number(msg.time) || 7,
          memberSocketIds: [msg.socketId]
        };
        rooms.unshift(newRoom);

        const client = liveClients.get(msg.socketId);
        if (client) client.status = `방 #${newRoom.id}`;

        broadcastToWorkers({ type: 'lobby:state', data: getSnapshot() });
        broadcastToWorkers({
          type: 'lobby:chat',
          data: {
            sender: '시스템',
            text: `새 방 "${newRoom.title}"이(가) 생성되었습니다.`,
            isSystem: true
          }
        });
      } else if (msg.type === 'room:join') {
        const target = rooms.find((r) => r.id === Number(msg.roomId));
        if (!target || target.status !== 'waiting') return;
        if (target.memberSocketIds.includes(msg.socketId)) return;
        if (target.memberSocketIds.length >= target.maxPlayers) return;

        removeSocketFromAllRooms(msg.socketId);
        target.memberSocketIds.push(msg.socketId);
        if (target.memberSocketIds.length >= target.maxPlayers) {
          target.status = 'playing';
        }

        const client = liveClients.get(msg.socketId);
        if (client) client.status = `방 #${target.id}`;

        broadcastToWorkers({ type: 'lobby:state', data: getSnapshot() });
        broadcastToWorkers({
          type: 'lobby:chat',
          data: {
            sender: '시스템',
            text: `${msg.playerName || '게스트'}님이 "${target.title}" 방에 입장했습니다.`,
            isSystem: true
          }
        });
      }
    });
  }

  initDb()
    .then(() => {
      for (let i = 0; i < numWorkers; i++) {
        const worker = cluster.fork();
        attachWorkerListeners(worker);
      }

      cluster.on('exit', (worker, code) => {
        console.log(`[MASTER] 워커 ${worker.process.pid} 종료 (${code}). 재시작 중...`);
        for (const [sockId, client] of liveClients.entries()) {
          if (client.workerId === worker.id) {
            liveClients.delete(sockId);
            removeSocketFromAllRooms(sockId);
          }
        }
        const replacement = cluster.fork();
        attachWorkerListeners(replacement);
        broadcastToWorkers({ type: 'lobby:state', data: getSnapshot() });
      });
    })
    .catch((err) => {
      console.error(`[MASTER ${process.pid}] PostgreSQL 초기화 실패:`, err);
      process.exit(1);
    });
} else {
  require('./worker');
}