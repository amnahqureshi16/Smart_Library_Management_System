// Express app (no listen() here, so it can run as a server or as a Netlify Function).
const express = require('express');
const cookieSession = require('cookie-session');
const db = require('./db');
const { MAX_BOOKS, BORROW_LIMIT, LOAN_DAYS, FINE_PER_DAY } = db;

const app = express();
const DAY_MS = 24 * 60 * 60 * 1000;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

app.set('trust proxy', 1);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Sessions live in a signed cookie, so no server-side memory is needed (required for serverless).
app.use(cookieSession({
  name: 'sl_session',
  keys: [process.env.SESSION_SECRET || 'smart-library-secret-key'],
  maxAge: 1000 * 60 * 60 * 8,
  httpOnly: true,
  sameSite: 'lax'
}));

// Make sure tables exist before any API call
app.use('/api', wrap(async (req, res, next) => { await db.init(); next(); }));

// ---------- Middleware ----------
function requireAdmin(req, res, next) {
  if (req.session.role === 'admin') return next();
  res.status(401).json({ error: 'Admin authentication required.' });
}
function requireStudent(req, res, next) {
  if (req.session.role === 'student') return next();
  res.status(401).json({ error: 'Student authentication required.' });
}

// ---------- Health check ----------
app.get('/api/health', wrap(async (req, res) => {
  const row = await db.get('SELECT COUNT(*) AS books FROM books');
  res.json({ ok: true, books: row.books, database: process.env.TURSO_DATABASE_URL ? 'turso' : 'local-file' });
}));

// ---------- Auth ----------
app.post('/api/login/admin', (req, res) => {
  const { password } = req.body || {};
  if (password === (process.env.ADMIN_PASSWORD || 'admin123')) {
    req.session.role = 'admin';
    return res.json({ success: true });
  }
  res.status(401).json({ error: 'Incorrect admin password.' });
});

// A student ID belongs to exactly one student. A new ID registers a new student; an existing ID
// only works with the name it was registered with, and is never overwritten by someone else.
async function registerOrVerifyStudent(exec, studentID, name) {
  const wanted = name.trim();
  await exec.run(`INSERT INTO students(studentID, name, lastLogin) VALUES (?, ?, ?)
                  ON CONFLICT(studentID) DO NOTHING`, [studentID, wanted, Date.now()]);
  const row = await exec.get('SELECT studentID, name FROM students WHERE studentID=?', [studentID]);
  if (row.name.trim().toLowerCase() !== wanted.toLowerCase()) {
    throw new HttpError(409, 'This Student ID already exists. Please use a different ID.');
  }
  return row.name; // canonical stored name
}

app.post('/api/login/student', wrap(async (req, res) => {
  const { studentID, name } = req.body || {};
  const id = Number(studentID);
  if (!Number.isInteger(id) || id <= 0 || !name || !name.trim())
    return res.status(400).json({ error: 'Invalid student information.' });

  const storedName = await registerOrVerifyStudent(db, id, name);
  await db.run('UPDATE students SET lastLogin=? WHERE studentID=?', [Date.now(), id]);

  req.session.role = 'student';
  req.session.studentID = id;
  req.session.studentName = storedName;
  res.json({ success: true, studentID: id, name: storedName });
}));

app.post('/api/logout', (req, res) => {
  req.session = null;
  res.json({ success: true });
});

app.get('/api/me', (req, res) => {
  if (!req.session.role) return res.json({ role: null });
  res.json({
    role: req.session.role,
    studentID: req.session.studentID || null,
    studentName: req.session.studentName || null
  });
});

// ---------- Books ----------
app.get('/api/books', wrap(async (req, res) => {
  res.json(await db.all('SELECT * FROM books ORDER BY id'));
}));

app.get('/api/books/search', wrap(async (req, res) => {
  const q = (req.query.q || '').toLowerCase();
  const books = await db.all('SELECT * FROM books');
  res.json(books.filter(b =>
    b.name.toLowerCase().includes(q) ||
    b.author.toLowerCase().includes(q) ||
    b.category.toLowerCase().includes(q)
  ));
}));

app.post('/api/books', requireAdmin, wrap(async (req, res) => {
  const { id, name, author, category, totalQuantity } = req.body || {};
  const { c: count } = await db.get('SELECT COUNT(*) c FROM books');
  if (count >= MAX_BOOKS) return res.status(400).json({ error: 'Library storage is full (max 50 books).' });
  if (!id || !name?.trim() || !author?.trim() || !category?.trim() || !totalQuantity || totalQuantity <= 0)
    return res.status(400).json({ error: 'Invalid book information.' });
  if (await db.get('SELECT 1 AS x FROM books WHERE id=?', [id]))
    return res.status(400).json({ error: 'This Book ID already exists.' });

  await db.run(`INSERT INTO books(id,name,author,category,totalQuantity,availableQuantity,borrowCount)
                VALUES (?,?,?,?,?,?,0)`,
    [id, name.trim(), author.trim(), category.trim(), totalQuantity, totalQuantity]);
  res.json({ success: true });
}));

app.put('/api/books/:id', requireAdmin, wrap(async (req, res) => {
  const id = parseInt(req.params.id);
  const b = await db.get('SELECT * FROM books WHERE id=?', [id]);
  if (!b) return res.status(404).json({ error: 'Book not found.' });

  const { name, author, category, totalQuantity } = req.body || {};
  const issued = b.totalQuantity - b.availableQuantity;
  if (!name?.trim() || !author?.trim() || !category?.trim() || !totalQuantity || totalQuantity < issued)
    return res.status(400).json({ error: `Invalid details or quantity less than issued books (${issued}).` });

  await db.run(`UPDATE books SET name=?, author=?, category=?, totalQuantity=?, availableQuantity=? WHERE id=?`,
    [name.trim(), author.trim(), category.trim(), totalQuantity, totalQuantity - issued, id]);
  res.json({ success: true });
}));

app.delete('/api/books/:id', requireAdmin, wrap(async (req, res) => {
  const id = parseInt(req.params.id);
  const b = await db.get('SELECT * FROM books WHERE id=?', [id]);
  if (!b) return res.status(404).json({ error: 'Book not found.' });
  const { c: active } = await db.get('SELECT COUNT(*) c FROM transactions WHERE bookID=? AND returned=0', [id]);
  if (active > 0) return res.status(400).json({ error: `Cannot delete: ${active} copies currently issued.` });
  await db.tx(async t => {
    await t.run('DELETE FROM books WHERE id=?', [id]);
    await t.run('DELETE FROM reservations WHERE bookID=?', [id]);
  });
  res.json({ success: true });
}));

app.get('/api/books/low-stock', requireAdmin, wrap(async (req, res) => {
  res.json(await db.all('SELECT * FROM books WHERE availableQuantity <= 2'));
}));

app.get('/api/books/most-borrowed', wrap(async (req, res) => {
  res.json(await db.all('SELECT * FROM books ORDER BY borrowCount DESC LIMIT 5'));
}));

// ---------- Issue / Return ----------
async function activeBooks(studentID, exec) {
  const row = await (exec || db).get('SELECT COUNT(*) c FROM transactions WHERE studentID=? AND returned=0', [studentID]);
  return row.c;
}

app.get('/api/transactions', requireAdmin, wrap(async (req, res) => {
  res.json(await db.all('SELECT * FROM transactions ORDER BY issueDate DESC'));
}));

app.get('/api/transactions/:studentID', requireStudent, wrap(async (req, res) => {
  const sid = parseInt(req.params.studentID);
  if (sid !== req.session.studentID) return res.status(403).json({ error: 'Forbidden.' });
  res.json(await db.all('SELECT * FROM transactions WHERE studentID=? ORDER BY issueDate DESC', [sid]));
}));

// Shared by admin-issue and student self-issue. Runs as one atomic transaction.
async function issueBook({ studentID, studentName, bookID, limitMessage, upsertStudent }) {
  const now = Date.now();
  const due = now + LOAN_DAYS * DAY_MS;
  await db.tx(async t => {
    // Admin issuing to an ID that already belongs to someone else must not rename that student
    if (upsertStudent) studentName = await registerOrVerifyStudent(t, studentID, studentName);
    if (await activeBooks(studentID, t) >= BORROW_LIMIT) throw new HttpError(400, limitMessage);
    const book = await t.get('SELECT * FROM books WHERE id=?', [bookID]);
    if (!book) throw new HttpError(404, 'Book not found.');
    if (book.availableQuantity <= 0) throw new HttpError(400, 'Book is currently unavailable.');

    await t.run(`INSERT INTO transactions(studentID,studentName,bookID,issueDate,dueDate,returnDate,returned)
                 VALUES (?,?,?,?,?,0,0)`, [studentID, studentName, bookID, now, due]);
    await t.run('UPDATE books SET availableQuantity=availableQuantity-1, borrowCount=borrowCount+1 WHERE id=?', [bookID]);
  });
  return { success: true, issueDate: now, dueDate: due };
}

app.post('/api/issue', requireAdmin, wrap(async (req, res) => {
  const { studentID, studentName, bookID } = req.body || {};
  if (!studentID || !studentName?.trim() || !bookID)
    return res.status(400).json({ error: 'Missing fields.' });
  res.json(await issueBook({
    studentID, studentName: studentName.trim(), bookID,
    limitMessage: 'Student has reached the maximum limit of 3 books.', upsertStudent: true
  }));
}));

app.post('/api/issue-self', requireStudent, wrap(async (req, res) => {
  const { bookID } = req.body || {};
  if (!bookID) return res.status(400).json({ error: 'Missing fields.' });
  res.json(await issueBook({
    studentID: req.session.studentID, studentName: req.session.studentName, bookID,
    limitMessage: 'You have reached the maximum limit of 3 books.', upsertStudent: false
  }));
}));

async function processReturn(studentID, bookID, notFoundMessage) {
  const now = Date.now();
  return db.tx(async t => {
    const loan = await t.get(`SELECT * FROM transactions WHERE studentID=? AND bookID=? AND returned=0
                              ORDER BY id DESC LIMIT 1`, [studentID, bookID]);
    if (!loan) throw new HttpError(404, notFoundMessage);

    let overdueDays = 0;
    if (now > loan.dueDate) overdueDays = Math.floor((now - loan.dueDate) / DAY_MS);
    const fine = overdueDays * FINE_PER_DAY;

    const book = await t.get('SELECT * FROM books WHERE id=?', [loan.bookID]);
    await t.run('UPDATE transactions SET returned=1, returnDate=? WHERE id=?', [now, loan.id]);
    if (book) await t.run('UPDATE books SET availableQuantity=availableQuantity+1 WHERE id=?', [loan.bookID]);

    // Auto-assign to the next reservation
    let assignedTo = null;
    const next = await t.get('SELECT * FROM reservations WHERE bookID=? ORDER BY id LIMIT 1', [loan.bookID]);
    if (next && book && await activeBooks(next.studentID, t) < BORROW_LIMIT) {
      const due = now + LOAN_DAYS * DAY_MS;
      await t.run(`INSERT INTO transactions(studentID,studentName,bookID,issueDate,dueDate,returnDate,returned)
                   VALUES (?,?,?,?,?,0,0)`, [next.studentID, next.studentName, loan.bookID, now, due]);
      await t.run('UPDATE books SET availableQuantity=availableQuantity-1, borrowCount=borrowCount+1 WHERE id=?', [loan.bookID]);
      await t.run('DELETE FROM reservations WHERE id=?', [next.id]);
      assignedTo = { studentID: next.studentID, studentName: next.studentName };
    }
    return { success: true, returnDate: now, overdueDays, fine, assignedTo };
  });
}

app.post('/api/return', requireAdmin, wrap(async (req, res) => {
  const { studentID, bookID } = req.body || {};
  res.json(await processReturn(studentID, bookID, 'No active issue record found.'));
}));

app.post('/api/return-self', requireStudent, wrap(async (req, res) => {
  const { bookID } = req.body || {};
  res.json(await processReturn(req.session.studentID, bookID, 'No active issue record found for this book.'));
}));

// ---------- Reservations ----------
app.get('/api/reservations', requireAdmin, wrap(async (req, res) => {
  res.json(await db.all('SELECT * FROM reservations ORDER BY id'));
}));

app.post('/api/reserve-self', requireStudent, wrap(async (req, res) => {
  const { bookID } = req.body || {};
  const book = await db.get('SELECT * FROM books WHERE id=?', [bookID]);
  if (!book) return res.status(404).json({ error: 'Book not found.' });
  if (book.availableQuantity > 0)
    return res.status(400).json({ error: 'This book is already available. You can issue it.' });
  const exists = await db.get('SELECT 1 AS x FROM reservations WHERE studentID=? AND bookID=?',
    [req.session.studentID, bookID]);
  if (exists) return res.status(400).json({ error: 'You have already reserved this book.' });
  await db.run('INSERT INTO reservations(studentID,studentName,bookID) VALUES(?,?,?)',
    [req.session.studentID, req.session.studentName, bookID]);
  res.json({ success: true });
}));

app.get('/api/my-reservations', requireStudent, wrap(async (req, res) => {
  res.json(await db.all('SELECT * FROM reservations WHERE studentID=? ORDER BY id', [req.session.studentID]));
}));

// ---------- Stats ----------
app.get('/api/stats', requireAdmin, wrap(async (req, res) => {
  const [books, students, txs] = await Promise.all([
    db.get('SELECT COUNT(*) AS c, COALESCE(SUM(totalQuantity),0) AS total, COALESCE(SUM(availableQuantity),0) AS avail FROM books'),
    db.get('SELECT COUNT(*) AS c FROM students'),
    db.get(`SELECT COUNT(*) AS total,
                   COALESCE(SUM(CASE WHEN returned=0 THEN 1 ELSE 0 END),0) AS active,
                   COALESCE(SUM(CASE WHEN returned=0 AND dueDate < ? THEN 1 ELSE 0 END),0) AS overdue
            FROM transactions`, [Date.now()])
  ]);
  res.json({
    totalBooks: books.c,
    totalCopies: books.total,
    availableCopies: books.avail,
    issuedCopies: books.total - books.avail,
    totalStudents: students.c,
    totalTx: txs.total,
    activeTx: txs.active,
    overdueTx: txs.overdue
  });
}));

app.get('/api/students', requireAdmin, wrap(async (req, res) => {
  res.json(await db.all(`
    SELECT s.studentID, s.name, s.lastLogin,
           (SELECT COUNT(*) FROM transactions t WHERE t.studentID=s.studentID AND t.returned=0) AS activeBooks,
           (SELECT COUNT(*) FROM transactions t WHERE t.studentID=s.studentID) AS totalBorrows
    FROM students s ORDER BY s.name`));
}));

app.get('/api/recent-activity', requireAdmin, wrap(async (req, res) => {
  res.json(await db.all('SELECT * FROM transactions ORDER BY issueDate DESC LIMIT 10'));
}));

// ---------- Recommendations ----------
app.get('/api/recommend/:category', wrap(async (req, res) => {
  const cat = req.params.category.toLowerCase();
  const books = await db.all('SELECT * FROM books WHERE availableQuantity > 0');
  res.json(books.filter(b => b.category.toLowerCase() === cat));
}));

// ---------- Errors (always JSON, so the frontend never chokes on HTML) ----------
app.use('/api', (req, res) => res.status(404).json({ error: 'API route not found.' }));
app.use((err, req, res, next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  console.error(err);
  res.status(500).json({ error: 'Server error. Please try again.' });
});

module.exports = app;
