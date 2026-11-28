const express = require('express');
const session = require('express-session');
const path = require('path');
const { db, MAX_BOOKS, BORROW_LIMIT, LOAN_DAYS, FINE_PER_DAY } = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;

app.set('trust proxy', 1); // Render terminates HTTPS in front of the app
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(session({
  secret: process.env.SESSION_SECRET || 'smart-library-secret-key',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 1000 * 60 * 60 * 8 }
}));
app.use(express.static(path.join(__dirname, 'public')));

const DAY_MS = 24 * 60 * 60 * 1000;

// ---------- Middleware ----------
function requireAdmin(req, res, next) {
  if (req.session.role === 'admin') return next();
  res.status(401).json({ error: 'Admin authentication required.' });
}
function requireStudent(req, res, next) {
  if (req.session.role === 'student') return next();
  res.status(401).json({ error: 'Student authentication required.' });
}

// ---------- Auth ----------
app.post('/api/login/admin', (req, res) => {
  const { password } = req.body;
  if (password === (process.env.ADMIN_PASSWORD || 'admin123')) {
    req.session.role = 'admin';
    return res.json({ success: true });
  }
  res.status(401).json({ error: 'Incorrect admin password.' });
});

app.post('/api/login/student', (req, res) => {
  const { studentID, name } = req.body;
  if (!studentID || studentID <= 0 || !name || !name.trim())
    return res.status(400).json({ error: 'Invalid student information.' });

  db.prepare(`INSERT INTO students(studentID, name, lastLogin) VALUES (?, ?, ?)
              ON CONFLICT(studentID) DO UPDATE SET name=excluded.name, lastLogin=excluded.lastLogin`)
    .run(studentID, name.trim(), Date.now());

  req.session.role = 'student';
  req.session.studentID = studentID;
  req.session.studentName = name.trim();
  res.json({ success: true, studentID, name: name.trim() });
});

app.post('/api/logout', (req, res) => {
  req.session.destroy(() => res.json({ success: true }));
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
app.get('/api/books', (req, res) => {
  res.json(db.prepare('SELECT * FROM books ORDER BY id').all());
});

app.get('/api/books/search', (req, res) => {
  const q = (req.query.q || '').toLowerCase();
  const all = db.prepare('SELECT * FROM books').all();
  res.json(all.filter(b =>
    b.name.toLowerCase().includes(q) ||
    b.author.toLowerCase().includes(q) ||
    b.category.toLowerCase().includes(q)
  ));
});

app.post('/api/books', requireAdmin, (req, res) => {
  const { id, name, author, category, totalQuantity } = req.body;
  const count = db.prepare('SELECT COUNT(*) c FROM books').get().c;
  if (count >= MAX_BOOKS) return res.status(400).json({ error: 'Library storage is full (max 50 books).' });
  if (!id || !name?.trim() || !author?.trim() || !category?.trim() || !totalQuantity || totalQuantity <= 0)
    return res.status(400).json({ error: 'Invalid book information.' });
  if (db.prepare('SELECT 1 FROM books WHERE id=?').get(id))
    return res.status(400).json({ error: 'This Book ID already exists.' });

  db.prepare(`INSERT INTO books(id,name,author,category,totalQuantity,availableQuantity,borrowCount)
              VALUES (?,?,?,?,?,?,0)`).run(id, name.trim(), author.trim(), category.trim(), totalQuantity, totalQuantity);
  res.json({ success: true });
});

app.put('/api/books/:id', requireAdmin, (req, res) => {
  const id = parseInt(req.params.id);
  const b = db.prepare('SELECT * FROM books WHERE id=?').get(id);
  if (!b) return res.status(404).json({ error: 'Book not found.' });

  const { name, author, category, totalQuantity } = req.body;
  const issued = b.totalQuantity - b.availableQuantity;
  if (!name?.trim() || !author?.trim() || !category?.trim() || !totalQuantity || totalQuantity < issued)
    return res.status(400).json({ error: `Invalid details or quantity less than issued books (${issued}).` });

  db.prepare(`UPDATE books SET name=?, author=?, category=?, totalQuantity=?, availableQuantity=? WHERE id=?`)
    .run(name.trim(), author.trim(), category.trim(), totalQuantity, totalQuantity - issued, id);
  res.json({ success: true });
});

app.delete('/api/books/:id', requireAdmin, (req, res) => {
  const id = parseInt(req.params.id);
  const b = db.prepare('SELECT * FROM books WHERE id=?').get(id);
  if (!b) return res.status(404).json({ error: 'Book not found.' });
  const active = db.prepare('SELECT COUNT(*) c FROM transactions WHERE bookID=? AND returned=0').get(id).c;
  if (active > 0) return res.status(400).json({ error: `Cannot delete: ${active} copies currently issued.` });
  db.prepare('DELETE FROM books WHERE id=?').run(id);
  db.prepare('DELETE FROM reservations WHERE bookID=?').run(id);
  res.json({ success: true });
});

app.get('/api/books/low-stock', requireAdmin, (req, res) => {
  res.json(db.prepare('SELECT * FROM books WHERE availableQuantity <= 2').all());
});

app.get('/api/books/most-borrowed', (req, res) => {
  res.json(db.prepare('SELECT * FROM books ORDER BY borrowCount DESC LIMIT 5').all());
});

// ---------- Issue / Return ----------
function activeBooks(studentID) {
  return db.prepare('SELECT COUNT(*) c FROM transactions WHERE studentID=? AND returned=0').get(studentID).c;
}

app.get('/api/transactions', requireAdmin, (req, res) => {
  const rows = db.prepare('SELECT * FROM transactions ORDER BY issueDate DESC').all();
  res.json(rows);
});

app.get('/api/transactions/:studentID', requireStudent, (req, res) => {
  const sid = parseInt(req.params.studentID);
  if (sid !== req.session.studentID) return res.status(403).json({ error: 'Forbidden.' });
  res.json(db.prepare('SELECT * FROM transactions WHERE studentID=? ORDER BY issueDate DESC').all(sid));
});

app.post('/api/issue', requireAdmin, (req, res) => {
  const { studentID, studentName, bookID } = req.body;
  if (!studentID || !studentName?.trim() || !bookID)
    return res.status(400).json({ error: 'Missing fields.' });
  if (activeBooks(studentID) >= BORROW_LIMIT)
    return res.status(400).json({ error: 'Student has reached the maximum limit of 3 books.' });

  const book = db.prepare('SELECT * FROM books WHERE id=?').get(bookID);
  if (!book) return res.status(404).json({ error: 'Book not found.' });
  if (book.availableQuantity <= 0) return res.status(400).json({ error: 'Book is currently unavailable.' });

  const now = Date.now();
  const due = now + LOAN_DAYS * DAY_MS;

  const tx = db.transaction(() => {
    db.prepare(`INSERT INTO transactions(studentID,studentName,bookID,issueDate,dueDate,returnDate,returned)
                VALUES (?,?,?,?,?,0,0)`).run(studentID, studentName.trim(), bookID, now, due);
    db.prepare('UPDATE books SET availableQuantity=availableQuantity-1, borrowCount=borrowCount+1 WHERE id=?').run(bookID);
    db.prepare(`INSERT INTO students(studentID,name,lastLogin) VALUES(?,?,?)
                ON CONFLICT(studentID) DO UPDATE SET name=excluded.name`)
      .run(studentID, studentName.trim(), Date.now());
  });
  tx();
  res.json({ success: true, issueDate: now, dueDate: due });
});

// Student self-issue
app.post('/api/issue-self', requireStudent, (req, res) => {
  const { bookID } = req.body;
  const studentID = req.session.studentID;
  const studentName = req.session.studentName;
  if (activeBooks(studentID) >= BORROW_LIMIT)
    return res.status(400).json({ error: 'You have reached the maximum limit of 3 books.' });

  const book = db.prepare('SELECT * FROM books WHERE id=?').get(bookID);
  if (!book) return res.status(404).json({ error: 'Book not found.' });
  if (book.availableQuantity <= 0) return res.status(400).json({ error: 'Book is currently unavailable.' });

  const now = Date.now();
  const due = now + LOAN_DAYS * DAY_MS;
  db.transaction(() => {
    db.prepare(`INSERT INTO transactions(studentID,studentName,bookID,issueDate,dueDate,returnDate,returned)
                VALUES (?,?,?,?,?,0,0)`).run(studentID, studentName, bookID, now, due);
    db.prepare('UPDATE books SET availableQuantity=availableQuantity-1, borrowCount=borrowCount+1 WHERE id=?').run(bookID);
  })();
  res.json({ success: true, issueDate: now, dueDate: due });
});

function processReturn(t, res) {
  const now = Date.now();
  let overdueDays = 0;
  if (now > t.dueDate) overdueDays = Math.floor((now - t.dueDate) / DAY_MS);
  const fine = overdueDays * FINE_PER_DAY;

  const book = db.prepare('SELECT * FROM books WHERE id=?').get(t.bookID);

  let assignedTo = null;
  db.transaction(() => {
    db.prepare('UPDATE transactions SET returned=1, returnDate=? WHERE id=?').run(now, t.id);
    if (book) db.prepare('UPDATE books SET availableQuantity=availableQuantity+1 WHERE id=?').run(t.bookID);

    // Auto-assign to next reservation
    const next = db.prepare('SELECT * FROM reservations WHERE bookID=? ORDER BY id LIMIT 1').get(t.bookID);
    if (next && book && activeBooks(next.studentID) < BORROW_LIMIT) {
      const due = now + LOAN_DAYS * DAY_MS;
      db.prepare(`INSERT INTO transactions(studentID,studentName,bookID,issueDate,dueDate,returnDate,returned)
                  VALUES (?,?,?,?,?,0,0)`).run(next.studentID, next.studentName, t.bookID, now, due);
      db.prepare('UPDATE books SET availableQuantity=availableQuantity-1, borrowCount=borrowCount+1 WHERE id=?').run(t.bookID);
      db.prepare('DELETE FROM reservations WHERE id=?').run(next.id);
      assignedTo = { studentID: next.studentID, studentName: next.studentName };
    }
  })();

  res.json({ success: true, returnDate: now, overdueDays, fine, assignedTo });
}

app.post('/api/return', requireAdmin, (req, res) => {
  const { studentID, bookID } = req.body;
  const t = db.prepare(`SELECT * FROM transactions WHERE studentID=? AND bookID=? AND returned=0
                        ORDER BY id DESC LIMIT 1`).get(studentID, bookID);
  if (!t) return res.status(404).json({ error: 'No active issue record found.' });
  processReturn(t, res);
});

app.post('/api/return-self', requireStudent, (req, res) => {
  const { bookID } = req.body;
  const t = db.prepare(`SELECT * FROM transactions WHERE studentID=? AND bookID=? AND returned=0
                        ORDER BY id DESC LIMIT 1`).get(req.session.studentID, bookID);
  if (!t) return res.status(404).json({ error: 'No active issue record found for this book.' });
  processReturn(t, res);
});

// ---------- Reservations ----------
app.get('/api/reservations', requireAdmin, (req, res) => {
  res.json(db.prepare('SELECT * FROM reservations ORDER BY id').all());
});

app.post('/api/reserve-self', requireStudent, (req, res) => {
  const { bookID } = req.body;
  const book = db.prepare('SELECT * FROM books WHERE id=?').get(bookID);
  if (!book) return res.status(404).json({ error: 'Book not found.' });
  if (book.availableQuantity > 0)
    return res.status(400).json({ error: 'This book is already available. You can issue it.' });
  const exists = db.prepare('SELECT 1 FROM reservations WHERE studentID=? AND bookID=?')
    .get(req.session.studentID, bookID);
  if (exists) return res.status(400).json({ error: 'You have already reserved this book.' });
  db.prepare('INSERT INTO reservations(studentID,studentName,bookID) VALUES(?,?,?)')
    .run(req.session.studentID, req.session.studentName, bookID);
  res.json({ success: true });
});

app.get('/api/my-reservations', requireStudent, (req, res) => {
  res.json(db.prepare('SELECT * FROM reservations WHERE studentID=? ORDER BY id').all(req.session.studentID));
});

// ---------- Stats ----------
app.get('/api/stats', requireAdmin, (req, res) => {
  const totalBooks = db.prepare('SELECT COUNT(*) c FROM books').get().c;
  const totalCopies = db.prepare('SELECT SUM(totalQuantity) s FROM books').get().s || 0;
  const availableCopies = db.prepare('SELECT SUM(availableQuantity) s FROM books').get().s || 0;
  const issuedCopies = totalCopies - availableCopies;
  const totalStudents = db.prepare('SELECT COUNT(*) c FROM students').get().c;
  const totalTx = db.prepare('SELECT COUNT(*) c FROM transactions').get().c;
  const activeTx = db.prepare('SELECT COUNT(*) c FROM transactions WHERE returned=0').get().c;
  const overdueTx = db.prepare('SELECT COUNT(*) c FROM transactions WHERE returned=0 AND dueDate < ?').get(Date.now()).c;
  res.json({ totalBooks, totalCopies, availableCopies, issuedCopies, totalStudents, totalTx, activeTx, overdueTx });
});

app.get('/api/students', requireAdmin, (req, res) => {
  const students = db.prepare('SELECT * FROM students ORDER BY name').all();
  res.json(students.map(s => ({
    ...s,
    activeBooks: activeBooks(s.studentID),
    totalBorrows: db.prepare('SELECT COUNT(*) c FROM transactions WHERE studentID=?').get(s.studentID).c
  })));
});

app.get('/api/recent-activity', requireAdmin, (req, res) => {
  res.json(db.prepare(`SELECT * FROM transactions ORDER BY issueDate DESC LIMIT 10`).all());
});

// ---------- Recommendations ----------
app.get('/api/recommend/:category', (req, res) => {
  const cat = req.params.category.toLowerCase();
  const all = db.prepare('SELECT * FROM books WHERE availableQuantity > 0').all();
  res.json(all.filter(b => b.category.toLowerCase() === cat));
});

app.listen(PORT, () => {
  console.log(`\n📚 Smart Library running at http://localhost:${PORT}\n`);
});