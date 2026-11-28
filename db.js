const Database = require('better-sqlite3');
const db = new Database(process.env.DB_PATH || 'database.sqlite');

db.pragma('journal_mode = WAL');

db.exec(`
CREATE TABLE IF NOT EXISTS books (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  author TEXT NOT NULL,
  category TEXT NOT NULL,
  totalQuantity INTEGER NOT NULL,
  availableQuantity INTEGER NOT NULL,
  borrowCount INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  studentID INTEGER NOT NULL,
  studentName TEXT NOT NULL,
  bookID INTEGER NOT NULL,
  issueDate INTEGER NOT NULL,
  dueDate INTEGER NOT NULL,
  returnDate INTEGER DEFAULT 0,
  returned INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS reservations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  studentID INTEGER NOT NULL,
  studentName TEXT NOT NULL,
  bookID INTEGER NOT NULL,
  UNIQUE(studentID, bookID)
);

CREATE TABLE IF NOT EXISTS students (
  studentID INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  lastLogin INTEGER
);
`);

const MAX_BOOKS = 50;
const BORROW_LIMIT = 3;
const LOAN_DAYS = 7;
const FINE_PER_DAY = 10;

module.exports = { db, MAX_BOOKS, BORROW_LIMIT, LOAN_DAYS, FINE_PER_DAY };