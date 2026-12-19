require('dotenv').config();
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { Pool } = require('pg');

const EXCLUDED_POS = new Set(['어미', '접사', '조사', '의존명사', '감탄사']);
const PURE_HANGUL_2PLUS = /^[가-힣]{2,}$/;

const pool = process.env.DATABASE_URL
  ? new Pool({ connectionString: process.env.DATABASE_URL })
  : new Pool({
      host: process.env.DB_HOST || process.env.PGHOST || '127.0.0.1',
      port: Number(process.env.DB_PORT || process.env.PGPORT || 5432),
      database: process.env.DB_NAME || process.env.PGDATABASE || 'kkutu',
      user: process.env.DB_USER || process.env.PGUSER || 'postgres',
      password: process.env.DB_PASSWORD || process.env.PGPASSWORD || ''
    });

function resolveRootCsvPath(customPath) {
  if (customPath && fs.existsSync(customPath)) {
    return customPath;
  }

  // dict.js가 server/ 안에 있든 루트에 있든 루트 폴더 기준 탐색
  const rootDir = path.basename(__dirname) === 'server'
    ? path.resolve(__dirname, '..')
    : __dirname;

  const preferred = path.join(rootDir, 'kr_korean.csv');
  if (fs.existsSync(preferred)) {
    return preferred;
  }

  const csvFiles = fs
    .readdirSync(rootDir)
    .filter((file) => file.toLowerCase().endsWith('.csv'))
    .sort();

  if (csvFiles.length > 0) {
    return path.join(rootDir, csvFiles[0]);
  }

  throw new Error(`루트 폴더(${rootDir})에서 .csv 파일을 찾을 수 없습니다.`);
}

async function ensureWordsTable(client = pool) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS words (
      id BIGSERIAL PRIMARY KEY,
      word TEXT NOT NULL UNIQUE,
      first_char VARCHAR(2) NOT NULL,
      last_char VARCHAR(2) NOT NULL,
      pos_list TEXT[] NOT NULL DEFAULT '{}',
      is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_words_first_char
    ON words (first_char)
    WHERE is_enabled = TRUE;
  `);
}

async function parseCsvToWordMap(csvPath) {
  const wordMap = new Map();

  const rl = readline.createInterface({
    input: fs.createReadStream(csvPath, { encoding: 'utf8' }),
    crlfDelay: Infinity
  });

  for await (const rawLine of rl) {
    if (!rawLine) continue;
    const line = rawLine.replace(/^\uFEFF/, '').trim();
    if (!line) continue;

    const commaIdx = line.indexOf(',');
    if (commaIdx === -1) continue;

    const rawWord = line.slice(0, commaIdx).trim();
    const pos = line.slice(commaIdx + 1).trim();

    if (!pos || EXCLUDED_POS.has(pos)) continue;

    // 1) 원래 단어 그대로 순수 한글 2글자 이상인 경우
    // 2) 띄어쓰기를 없앴을 때 순수 한글 2글자 이상인 경우 (예: '양화 대교' -> '양화대교')
    const normalizedWord = PURE_HANGUL_2PLUS.test(rawWord)
      ? rawWord
      : rawWord.replace(/\s+/g, '');

    if (!PURE_HANGUL_2PLUS.test(normalizedWord)) continue;

    let entry = wordMap.get(normalizedWord);
    if (!entry) {
      entry = {
        word: normalizedWord,
        firstChar: normalizedWord[0],
        lastChar: normalizedWord[normalizedWord.length - 1],
        posSet: new Set([pos])
      };
      wordMap.set(normalizedWord, entry);
    } else {
      entry.posSet.add(pos);
    }
  }

  return wordMap;
}

async function seedCsvToPostgres(customCsvPath) {
  const csvPath = resolveRootCsvPath(customCsvPath);
  const wordMap = await parseCsvToWordMap(csvPath);
  const rows = Array.from(wordMap.values());

  const client = await pool.connect();
  let insertedOrUpdated = 0;

  try {
    await client.query('BEGIN');
    await ensureWordsTable(client);

    const chunkSize = 1000;
    for (let i = 0; i < rows.length; i += chunkSize) {
      const batch = rows.slice(i, i + chunkSize);
      const values = [];
      const placeholders = [];

      batch.forEach((item, idx) => {
        const base = idx * 4;
        placeholders.push(`($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4})`);
        values.push(
          item.word,
          item.firstChar,
          item.lastChar,
          Array.from(item.posSet)
        );
      });

      const res = await client.query(
        `
        INSERT INTO words (word, first_char, last_char, pos_list)
        VALUES ${placeholders.join(', ')}
        ON CONFLICT (word) DO UPDATE
        SET pos_list = EXCLUDED.pos_list
        `,
        values
      );
      insertedOrUpdated += res.rowCount || 0;
    }

    await client.query('COMMIT');
    return { csvPath, totalUniqueWords: rows.length, affectedRows: insertedOrUpdated };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function loadDictionaryFromDb() {
  await ensureWordsTable(pool);
  const res = await pool.query(
    `SELECT word, first_char, last_char, pos_list
     FROM words
     WHERE is_enabled = TRUE`
  );

  const validWords = new Set();
  const byStartChar = new Map();
  const posByWord = new Map();

  for (const row of res.rows) {
    const word = row.word;
    const firstChar = row.first_char || word[0];
    validWords.add(word);
    posByWord.set(word, row.pos_list || []);

    if (!byStartChar.has(firstChar)) {
      byStartChar.set(firstChar, []);
    }
    byStartChar.get(firstChar).push(word);
  }

  return { validWords, byStartChar, posByWord };
}

async function addWordToDb(rawWord, posList = ['명사'], dictCache = null) {
  const word = String(rawWord || '').trim();
  if (!PURE_HANGUL_2PLUS.test(word)) {
    return { ok: false, error: '두 글자 이상의 순수 한글 단어만 추가할 수 있습니다.' };
  }

  const cleanPos = Array.isArray(posList) && posList.length > 0 ? posList : ['명사'];
  const firstChar = word[0];
  const lastChar = word[word.length - 1];

  await ensureWordsTable(pool);
  const res = await pool.query(
    `
    INSERT INTO words (word, first_char, last_char, pos_list, is_enabled)
    VALUES ($1, $2, $3, $4, TRUE)
    ON CONFLICT (word) DO UPDATE
    SET pos_list = EXCLUDED.pos_list, is_enabled = TRUE
    RETURNING word, first_char, last_char, pos_list
    `,
    [word, firstChar, lastChar, cleanPos]
  );

  const saved = res.rows[0];
  if (dictCache) {
    dictCache.validWords.add(saved.word);
    dictCache.posByWord.set(saved.word, saved.pos_list || cleanPos);
    if (!dictCache.byStartChar.has(saved.first_char)) {
      dictCache.byStartChar.set(saved.first_char, []);
    }
    const list = dictCache.byStartChar.get(saved.first_char);
    if (!list.includes(saved.word)) {
      list.push(saved.word);
    }
  }

  return { ok: true, word: saved };
}

function canChainWord({ prevWord, nextWord, usedWords, dict }) {
  const cleanWord = String(nextWord || '').trim();
  if (!PURE_HANGUL_2PLUS.test(cleanWord)) {
    return { ok: false, reason: '두 글자 이상의 한글 단어를 입력해 주세요.' };
  }
  if (usedWords && usedWords.has(cleanWord)) {
    return { ok: false, reason: '이미 사용한 단어입니다.' };
  }
  if (!dict || !dict.validWords.has(cleanWord)) {
    return { ok: false, reason: '사전에 없는 단어입니다.' };
  }
  if (prevWord) {
    const requiredStart = prevWord[prevWord.length - 1];
    if (cleanWord[0] !== requiredStart) {
      return { ok: false, reason: `'${requiredStart}'(으)로 시작하는 단어를 입력해 주세요.` };
    }
  }
  return { ok: true };
}

async function isValidWordInDb(word) {
  const clean = String(word || '').trim().replace(/\s+/g, '');
  if (!/^[가-힣]{2,}$/.test(clean)) return false;

  const { rows } = await pool.query(
    'SELECT 1 FROM words WHERE word = $1 LIMIT 1',
    [clean]
  );
  return rows.length > 0;
}

if (require.main === module) {
  (async () => {
    const startedAt = Date.now();
    try {
      const result = await seedCsvToPostgres();
      const dict = await loadDictionaryFromDb();
      const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(2);
      console.log(
        `[DICT] 완료 (${elapsedSec}s) | 파일: ${path.basename(result.csvPath)} | 정제 고유 단어: ${result.totalUniqueWords}개 | DB 활성 단어: ${dict.validWords.size}개`
      );
    } catch (err) {
      console.error('[DICT] 오류:', err);
      process.exitCode = 1;
    } finally {
      await pool.end();
    }
  })();
}

module.exports = {
  pool,
  resolveRootCsvPath,
  ensureWordsTable,
  seedCsvToPostgres,
  loadDictionaryFromDb,
  addWordToDb,
  canChainWord,
  isValidWordInDb
};