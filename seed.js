// Seeds database.sqlite with realistic demo data.
//   npm run seed            -> adds the demo data alongside whatever is already there
//                              (demo books use IDs 101-140, demo students 2024001+)
//   npm run seed -- --reset -> wipes ALL books, students, loans and reservations first
//
// Works against a local file by default, or Turso when TURSO_DATABASE_URL / TURSO_AUTH_TOKEN are set.
//
// The data is internally consistent: availableQuantity and borrowCount are derived
// from the transactions, nobody holds more than BORROW_LIMIT books, and reserved
// books are really out of stock.

const db = require('./db');
const { BORROW_LIMIT, LOAN_DAYS } = db;

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const reset = process.argv.includes('--reset');


// Small deterministic PRNG so every run produces the same history.
let seedState = 20241;
const rand = () => (seedState = (seedState * 48271) % 2147483647) / 2147483647;
const randInt = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));

// ---------- Books: [title, author, category, copies] ----------
const BOOKS = [
  // Fiction
  ['To Kill a Mockingbird', 'Harper Lee', 'Fiction', 5],
  ['The Great Gatsby', 'F. Scott Fitzgerald', 'Fiction', 4],
  ['1984', 'George Orwell', 'Fiction', 1],
  ['Pride and Prejudice', 'Jane Austen', 'Fiction', 4],
  ['The Kite Runner', 'Khaled Hosseini', 'Fiction', 3],
  ['The Alchemist', 'Paulo Coelho', 'Fiction', 6],
  // Fantasy & Sci-Fi
  ['Dune', 'Frank Herbert', 'Sci-Fi', 2],
  ['The Hobbit', 'J.R.R. Tolkien', 'Fantasy', 5],
  ['Harry Potter and the Sorcerer\'s Stone', 'J.K. Rowling', 'Fantasy', 6],
  ['Ender\'s Game', 'Orson Scott Card', 'Sci-Fi', 3],
  ['The Martian', 'Andy Weir', 'Sci-Fi', 3],
  // Mystery
  ['The Girl with the Dragon Tattoo', 'Stieg Larsson', 'Mystery', 3],
  ['And Then There Were None', 'Agatha Christie', 'Mystery', 4],
  ['The Da Vinci Code', 'Dan Brown', 'Mystery', 4],
  // Science
  ['A Brief History of Time', 'Stephen Hawking', 'Science', 3],
  ['Cosmos', 'Carl Sagan', 'Science', 5],
  ['The Selfish Gene', 'Richard Dawkins', 'Science', 2],
  ['Astrophysics for People in a Hurry', 'Neil deGrasse Tyson', 'Science', 4],
  ['The Gene: An Intimate History', 'Siddhartha Mukherjee', 'Science', 2],
  // Technology
  ['Clean Code', 'Robert C. Martin', 'Technology', 3],
  ['The Pragmatic Programmer', 'Andrew Hunt & David Thomas', 'Technology', 3],
  ['Introduction to Algorithms', 'Thomas H. Cormen', 'Technology', 4],
  ['Designing Data-Intensive Applications', 'Martin Kleppmann', 'Technology', 2],
  ['Artificial Intelligence: A Modern Approach', 'Stuart Russell & Peter Norvig', 'Technology', 3],
  ['Python Crash Course', 'Eric Matthes', 'Technology', 5],
  // History
  ['Sapiens', 'Yuval Noah Harari', 'History', 5],
  ['Guns, Germs, and Steel', 'Jared Diamond', 'History', 3],
  ['The Diary of a Young Girl', 'Anne Frank', 'History', 3],
  ['A People\'s History of the United States', 'Howard Zinn', 'History', 2],
  // Biography
  ['Steve Jobs', 'Walter Isaacson', 'Biography', 3],
  ['Long Walk to Freedom', 'Nelson Mandela', 'Biography', 2],
  ['Wings of Fire', 'A.P.J. Abdul Kalam', 'Biography', 4],
  // Self-Help & Business
  ['Atomic Habits', 'James Clear', 'Self-Help', 2],
  ['Deep Work', 'Cal Newport', 'Self-Help', 3],
  ['Thinking, Fast and Slow', 'Daniel Kahneman', 'Self-Help', 3],
  ['The Lean Startup', 'Eric Ries', 'Business', 3],
  ['Zero to One', 'Peter Thiel', 'Business', 4],
  // Philosophy
  ['Meditations', 'Marcus Aurelius', 'Philosophy', 4],
  ['The Republic', 'Plato', 'Philosophy', 3],
  ['Man\'s Search for Meaning', 'Viktor E. Frankl', 'Philosophy', 4]
];

const bookId = (title) => {
  const i = BOOKS.findIndex(b => b[0] === title);
  if (i < 0) throw new Error('Unknown book in seed: ' + title);
  return 101 + i;
};

// ---------- Students ----------
const STUDENTS = [
  [2024001, 'Aisha Khan'], [2024002, 'Omar Ali'], [2024003, 'Priya Sharma'],
  [2024004, 'Daniel Okafor'], [2024005, 'Sofia Martinez'], [2024006, 'Liam Chen'],
  [2024007, 'Fatima Zahra'], [2024008, 'Arjun Mehta'], [2024009, 'Emma Johansson'],
  [2024010, 'Noah Williams'], [2024011, 'Hana Suzuki'], [2024012, 'Rohan Verma'],
  [2024013, 'Isabella Rossi'], [2024014, 'Yusuf Demir']
];
const sid = (name) => STUDENTS.find(s => s[1] === name)[0];

// ---------- Active loans: [student, title, daysAgoIssued] ----------
// Loans last LOAN_DAYS (7), so anything issued more than 7 days ago is overdue.
const ACTIVE = [
  // Overdue
  ['Omar Ali', 'The Pragmatic Programmer', 15],
  ['Daniel Okafor', 'Sapiens', 12],
  ['Liam Chen', 'Designing Data-Intensive Applications', 11],
  ['Hana Suzuki', 'Cosmos', 9],
  ['Arjun Mehta', 'The Selfish Gene', 10],
  // On loan, due soon
  ['Aisha Khan', 'Dune', 6],
  ['Aisha Khan', 'Atomic Habits', 5],
  ['Priya Sharma', 'Clean Code', 5],
  ['Sofia Martinez', 'Dune', 4],
  ['Fatima Zahra', '1984', 4],
  // On loan, just issued
  ['Aisha Khan', 'The Alchemist', 1],
  ['Priya Sharma', 'Atomic Habits', 2],
  ['Emma Johansson', 'The Hobbit', 2],
  ['Noah Williams', 'Python Crash Course', 1],
  ['Rohan Verma', 'A Brief History of Time', 3],
  ['Arjun Mehta', 'Introduction to Algorithms', 3],
  ['Isabella Rossi', 'The Gene: An Intimate History', 2],
  ['Isabella Rossi', 'Man\'s Search for Meaning', 1],
  ['Liam Chen', 'Artificial Intelligence: A Modern Approach', 2],
  ['Hana Suzuki', 'The Martian', 1]
];

// ---------- Reservations (books that are fully issued) ----------
const RESERVATIONS = [
  ['Yusuf Demir', 'Dune'],
  ['Noah Williams', 'Dune'],
  ['Rohan Verma', '1984'],
  ['Emma Johansson', '1984'],
  ['Daniel Okafor', 'Atomic Habits']
];

// ---------- Popularity weights for generated history ----------
const POPULAR = {
  'Harry Potter and the Sorcerer\'s Stone': 9, 'Atomic Habits': 9, 'Sapiens': 8, 'The Alchemist': 8,
  'Dune': 7, '1984': 7, 'The Hobbit': 6, 'Python Crash Course': 6, 'Clean Code': 6,
  'Man\'s Search for Meaning': 5, 'Cosmos': 5, 'Deep Work': 5, 'The Martian': 5,
  'To Kill a Mockingbird': 5, 'Zero to One': 4, 'Thinking, Fast and Slow': 4
};
const weighted = [];
BOOKS.forEach(b => { for (let i = 0; i < (POPULAR[b[0]] || 2); i++) weighted.push(b[0]); });

// ---------- Build transactions ----------
const tx = [];
for (const [name, title, daysAgo] of ACTIVE) {
  const issue = NOW - daysAgo * DAY - randInt(0, 6) * 3600000;
  tx.push({ studentID: sid(name), studentName: name, bookID: bookId(title),
            issueDate: issue, dueDate: issue + LOAN_DAYS * DAY, returnDate: 0, returned: 0 });
}
// Past, already-returned loans over the last ~75 days (a few were returned late).
for (let i = 0; i < 110; i++) {
  const [studentID, studentName] = STUDENTS[randInt(0, STUDENTS.length - 1)];
  const title = weighted[randInt(0, weighted.length - 1)];
  const issue = NOW - randInt(10, 75) * DAY - randInt(0, 10) * 3600000;
  const heldDays = rand() < 0.2 ? randInt(8, 12) : randInt(2, 7);
  tx.push({ studentID, studentName, bookID: bookId(title),
            issueDate: issue, dueDate: issue + LOAN_DAYS * DAY,
            returnDate: issue + heldDays * DAY, returned: 1 });
}
tx.sort((a, b) => a.issueDate - b.issueDate);

// ---------- Validate consistency before writing ----------
const activeByStudent = {}, activeByBook = {};
tx.filter(t => !t.returned).forEach(t => {
  activeByStudent[t.studentID] = (activeByStudent[t.studentID] || 0) + 1;
  activeByBook[t.bookID] = (activeByBook[t.bookID] || 0) + 1;
});
for (const [s, n] of Object.entries(activeByStudent))
  if (n > BORROW_LIMIT) throw new Error(`Student ${s} holds ${n} books (limit ${BORROW_LIMIT})`);
BOOKS.forEach((b, i) => {
  const out = activeByBook[101 + i] || 0;
  if (out > b[3]) throw new Error(`"${b[0]}" has ${out} active loans but only ${b[3]} copies`);
});
for (const [name, title] of RESERVATIONS) {
  const id = bookId(title);
  const copies = BOOKS[id - 101][3];
  if ((activeByBook[id] || 0) !== copies) throw new Error(`Reserved book "${title}" is not fully issued`);
  if (tx.some(t => !t.returned && t.bookID === id && t.studentID === sid(name)))
    throw new Error(`${name} already holds "${title}"`);
}

// ---------- Write ----------
async function main() {
  await db.init();

  const alreadySeeded = (await db.get('SELECT COUNT(*) c FROM books WHERE id BETWEEN 101 AND 140')).c;
  if (alreadySeeded > 0 && !reset) {
    console.log('Demo data is already loaded. Nothing seeded. Use "npm run seed -- --reset" to wipe everything and reseed.');
    return;
  }

  const stmts = [];
  if (reset) {
    stmts.push('DELETE FROM reservations', 'DELETE FROM transactions', 'DELETE FROM students', 'DELETE FROM books',
               "DELETE FROM sqlite_sequence WHERE name IN ('transactions','reservations')");
  }

  const borrowCount = {};
  tx.forEach(t => { borrowCount[t.bookID] = (borrowCount[t.bookID] || 0) + 1; });

  BOOKS.forEach(([name, author, category, qty], i) => {
    const id = 101 + i;
    stmts.push({
      sql: `INSERT INTO books(id,name,author,category,totalQuantity,availableQuantity,borrowCount) VALUES (?,?,?,?,?,?,?)`,
      args: [id, name, author, category, qty, qty - (activeByBook[id] || 0), borrowCount[id] || 0]
    });
  });

  const lastSeen = {};
  tx.forEach(t => { lastSeen[t.studentID] = Math.max(lastSeen[t.studentID] || 0, t.issueDate); });
  STUDENTS.forEach(([id, name]) => stmts.push({
    sql: 'INSERT INTO students(studentID,name,lastLogin) VALUES (?,?,?)',
    args: [id, name, lastSeen[id] || NOW - 30 * DAY]
  }));

  tx.forEach(t => stmts.push({
    sql: `INSERT INTO transactions(studentID,studentName,bookID,issueDate,dueDate,returnDate,returned) VALUES (?,?,?,?,?,?,?)`,
    args: [t.studentID, t.studentName, t.bookID, t.issueDate, t.dueDate, t.returnDate, t.returned]
  }));

  RESERVATIONS.forEach(([name, title]) => stmts.push({
    sql: 'INSERT INTO reservations(studentID,studentName,bookID) VALUES (?,?,?)',
    args: [sid(name), name, bookId(title)]
  }));

  await db.getClient().batch(stmts, 'write'); // all-or-nothing

  const overdue = tx.filter(t => !t.returned && t.dueDate < NOW).length;
  console.log(`Seeded ${BOOKS.length} books, ${STUDENTS.length} students, ${tx.length} transactions ` +
              `(${tx.filter(t => !t.returned).length} active, ${overdue} overdue), ${RESERVATIONS.length} reservations.`);
  console.log('Sign in as a student with e.g. ID 2024001 / "Aisha Khan", or as admin (admin123).');
}

main().catch(err => { console.error('Seeding failed:', err.message); process.exit(1); });
