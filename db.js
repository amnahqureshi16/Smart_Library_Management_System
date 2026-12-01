// Database layer (libSQL / SQLite).
//   - On Netlify (or anywhere TURSO_DATABASE_URL is set) it talks to Turso over HTTP.
//   - Locally it falls back to a plain SQLite file (DB_PATH, default database.sqlite).
// Everything is async, so the same code works as a long-running server and as a serverless function.

const MAX_BOOKS = 50;
const BORROW_LIMIT = 3;
const LOAN_DAYS = 7;
const FINE_PER_DAY = 10;

let client = null;
function getClient() {
  if (client) return client;
  const url = process.env.TURSO_DATABASE_URL;
  if (url) {
    // Pure-JS HTTP client: no native binaries, safe for serverless
    const { createClient } = require('@libsql/client/web');
    client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
  } else {
    const { createClient } = require('@libsql/client');
    client = createClient({ url: 'file:' + (process.env.DB_PATH || 'database.sqlite') });
  }
  return client;
}

// libSQL rows -> plain objects ({ column: value })
function toObjects(rs) {
  return rs.rows.map(row => {
    const obj = {};
    rs.columns.forEach((col, i) => { obj[col] = row[i]; });
    return obj;
  });
}

async function all(sql, args = [], exec = getClient()) {
  return toObjects(await exec.execute({ sql, args }));
}
async function get(sql, args = [], exec = getClient()) {
  return (await all(sql, args, exec))[0];
}
async function run(sql, args = [], exec = getClient()) {
  const rs = await exec.execute({ sql, args });
  return { changes: rs.rowsAffected, lastInsertRowid: rs.lastInsertRowid };
}

// Run several statements atomically; `fn` receives { all, get, run } bound to the transaction.
async function tx(fn) {
  const t = await getClient().transaction('write');
  try {
    const result = await fn({
      all: (sql, args) => all(sql, args, t),
      get: (sql, args) => get(sql, args, t),
      run: (sql, args) => run(sql, args, t)
    });
    await t.commit();
    return result;
  } catch (err) {
    try { await t.rollback(); } catch (_) {}
    throw err;
  } finally {
    t.close();
  }
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS books (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    author TEXT NOT NULL,
    category TEXT NOT NULL,
    totalQuantity INTEGER NOT NULL,
    availableQuantity INTEGER NOT NULL,
    borrowCount INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    studentID INTEGER NOT NULL,
    studentName TEXT NOT NULL,
    bookID INTEGER NOT NULL,
    issueDate INTEGER NOT NULL,
    dueDate INTEGER NOT NULL,
    returnDate INTEGER DEFAULT 0,
    returned INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS reservations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    studentID INTEGER NOT NULL,
    studentName TEXT NOT NULL,
    bookID INTEGER NOT NULL,
    UNIQUE(studentID, bookID)
  )`,
  `CREATE TABLE IF NOT EXISTS students (
    studentID INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    lastLogin INTEGER
  )`
];

let initPromise = null;
function init() {
  if (!initPromise) {
    initPromise = getClient().batch(SCHEMA, 'write').catch(err => { initPromise = null; throw err; });
  }
  return initPromise;
}

module.exports = { init, all, get, run, tx, getClient, MAX_BOOKS, BORROW_LIMIT, LOAN_DAYS, FINE_PER_DAY };
