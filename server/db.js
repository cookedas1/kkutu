const { Pool } = require('pg');

const pool = new Pool(
  process.env.DATABASE_URL
    ? { connectionString: process.env.DATABASE_URL }
    : {
        host: process.env.PGHOST || '127.0.0.1',
        port: Number(process.env.PGPORT || 5432),
        database: process.env.PGDATABASE || 'kkutu',
        user: process.env.PGUSER || 'postgres',
        password: process.env.PGPASSWORD || ''
      }
);

async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id BIGSERIAL PRIMARY KEY,
      discord_id VARCHAR(64) UNIQUE NOT NULL,
      discord_username VARCHAR(100),
      avatar_url TEXT,
      nickname VARCHAR(24) UNIQUE,
      level INTEGER NOT NULL DEFAULT 1,
      exp INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

async function findOrCreateByDiscord({ discordId, discordUsername, avatarUrl }) {
  const existing = await pool.query(
    `SELECT id, discord_id, discord_username, avatar_url, nickname, level, exp
     FROM users
     WHERE discord_id = $1`,
    [discordId]
  );

  if (existing.rows.length > 0) {
    const updated = await pool.query(
      `UPDATE users
       SET discord_username = $2,
           avatar_url = COALESCE($3, avatar_url),
           updated_at = NOW()
       WHERE discord_id = $1
       RETURNING id, discord_id, discord_username, avatar_url, nickname, level, exp`,
      [discordId, discordUsername, avatarUrl]
    );
    return { user: updated.rows[0], isNewUser: !updated.rows[0].nickname };
  }

  const inserted = await pool.query(
    `INSERT INTO users (discord_id, discord_username, avatar_url, nickname, level, exp)
     VALUES ($1, $2, $3, NULL, 1, 0)
     RETURNING id, discord_id, discord_username, avatar_url, nickname, level, exp`,
    [discordId, discordUsername, avatarUrl]
  );

  return { user: inserted.rows[0], isNewUser: true };
}

async function getUserById(userId) {
  const res = await pool.query(
    `SELECT id, discord_id, discord_username, avatar_url, nickname, level, exp
     FROM users
     WHERE id = $1`,
    [userId]
  );
  return res.rows[0] || null;
}

async function setNickname(userId, rawNickname) {
  const nickname = String(rawNickname || '').trim();
  if (!/^[가-힣a-zA-Z0-9_]{2,12}$/.test(nickname)) {
    return { error: '닉네임은 한글, 영문, 숫자, 밑줄(_) 2~12자로 입력해 주세요.' };
  }

  try {
    const res = await pool.query(
      `UPDATE users
       SET nickname = $2, updated_at = NOW()
       WHERE id = $1
       RETURNING id, discord_id, discord_username, avatar_url, nickname, level, exp`,
      [userId, nickname]
    );
    if (res.rows.length === 0) return { error: '유저를 찾을 수 없습니다.' };
    return { user: res.rows[0] };
  } catch (err) {
    if (err.code === '23505') {
      return { error: '이미 사용 중인 닉네임입니다.' };
    }
    throw err;
  }
}

module.exports = {
  pool,
  initDb,
  findOrCreateByDiscord,
  getUserById,
  setNickname
};