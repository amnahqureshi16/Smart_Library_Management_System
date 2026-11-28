// ---------------- Student Dashboard Logic ----------------

let allBooks = [];
let me = null;

document.addEventListener('DOMContentLoaded', async () => {
  me = await api('/api/me');
  if (me.role !== 'student') { location.href = '/'; return; }

  document.getElementById('user-name').textContent = me.studentName;
  document.getElementById('user-avatar').textContent = me.studentName.charAt(0).toUpperCase();
  document.getElementById('welcome-msg').textContent = `Welcome, ${me.studentName}!`;

  document.querySelectorAll('.nav-item[data-page]').forEach(n => {
    n.addEventListener('click', () => navigate(n.dataset.page));
  });

  document.getElementById('browse-search').addEventListener('input', renderBooks);
  document.getElementById('browse-category').addEventListener('change', renderBooks);

  window.addEventListener('page:navigate', (e) => {
    if (e.detail === 'browse') loadBooks();
    if (e.detail === 'mybooks') loadMyBooks();
    if (e.detail === 'history') loadHistory();
    if (e.detail === 'profile') loadProfile();
  });

  await loadBooks();
  await populateCategories();
  lucide.createIcons();
});

// ---------- Books / Browse ----------
async function loadBooks() {
  allBooks = await api('/api/books');
  populateCategories();
  renderBooks();
}

function populateCategories() {
  const sel = document.getElementById('browse-category');
  const cats = [...new Set(allBooks.map(b => b.category))].sort();
  const current = sel.value;
  sel.innerHTML = `<option value="">All Categories</option>` +
    cats.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
  if (current && cats.includes(current)) sel.value = current;
}

function renderBooks() {
  const q = document.getElementById('browse-search').value.toLowerCase().trim();
  const cat = document.getElementById('browse-category').value;

  let list = allBooks;
  if (q) list = list.filter(b =>
    b.name.toLowerCase().includes(q) ||
    b.author.toLowerCase().includes(q) ||
    b.category.toLowerCase().includes(q));
  if (cat) list = list.filter(b => b.category === cat);

  const grid = document.getElementById('books-grid');
  if (!list.length) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1">
      <i data-lucide="search-x" style="width:44px;height:44px"></i>
      <h4>No books found</h4>
      <p>Try a different search or category.</p>
    </div>`;
    lucide.createIcons();
    return;
  }

  grid.innerHTML = list.map(b => {
    let stockBadge;
    if (b.availableQuantity === 0)
      stockBadge = `<span class="badge badge-danger">Out of Stock</span>`;
    else if (b.availableQuantity <= 2)
      stockBadge = `<span class="badge badge-warn">Low Stock</span>`;
    else
      stockBadge = `<span class="badge badge-success">Available</span>`;

    const canIssue = b.availableQuantity > 0;
    const action = canIssue
      ? `<button class="btn btn-sm btn-primary" onclick="issueBook(${b.id})">Issue</button>`
      : `<button class="btn btn-sm btn-sage" onclick="reserveBook(${b.id})">Reserve</button>`;

    return `<div class="book-card">
      <div class="book-card-top">
        <span class="book-category">${escapeHtml(b.category)}</span>
        ${stockBadge}
      </div>
      <h4>${escapeHtml(b.name)}</h4>
      <div class="book-author">by ${escapeHtml(b.author)}</div>
      <div class="book-meta">
        <div class="book-stock">Available: <strong>${b.availableQuantity}</strong> / ${b.totalQuantity}</div>
        ${action}
      </div>
    </div>`;
  }).join('');
  lucide.createIcons();
}

async function issueBook(id) {
  try {
    const res = await api('/api/issue-self', {
      method: 'POST',
      body: JSON.stringify({ bookID: id })
    });
    toast(`Issued! Due: ${formatDate(res.dueDate)}`);
    await loadBooks();
  } catch (e) { toast(e.message, 'error'); }
}

async function reserveBook(id) {
  try {
    await api('/api/reserve-self', {
      method: 'POST',
      body: JSON.stringify({ bookID: id })
    });
    toast('Reserved successfully — you are in the waiting list');
    await loadMyBooks();
  } catch (e) { toast(e.message, 'error'); }
}

// ---------- My Books ----------
async function loadMyBooks() {
  const [books, tx, resv] = await Promise.all([
    api('/api/books'),
    api(`/api/transactions/${me.studentID}`),
    api('/api/my-reservations')
  ]);
  allBooks = books;

  const active = tx.filter(t => !t.returned);
  document.getElementById('active-count').textContent = `${active.length} books`;

  const tbody = document.getElementById('mybooks-tbody');
  if (!active.length) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:var(--muted);padding:32px">You have no active loans</td></tr>`;
  } else {
    const now = Date.now();
    tbody.innerHTML = active.map(t => {
      const book = books.find(b => b.id === t.bookID);
      const overdue = now > t.dueDate;
      const overdueDays = overdue ? Math.floor((now - t.dueDate) / DAY_MS) : 0;
      const fine = overdueDays * 10;

      return `<tr>
        <td><strong>${escapeHtml(book?.name || '#'+t.bookID)}</strong></td>
        <td>${formatDate(t.issueDate)}</td>
        <td>${formatDate(t.dueDate)}</td>
        <td>${overdue
          ? `<span class="badge badge-danger">Overdue · Rs. ${fine}</span>`
          : `<span class="badge badge-success">On Loan</span>`}</td>
        <td><button class="btn btn-sm btn-outline" onclick="returnBook(${t.bookID})">
          <i data-lucide="undo-2" style="width:14px;height:14px"></i>Return
        </button></td>
      </tr>`;
    }).join('');
  }
  lucide.createIcons();

  const resvTbody = document.getElementById('myresv-tbody');
  resvTbody.innerHTML = resv.length
    ? resv.map(r => {
        const b = books.find(x => x.id === r.bookID);
        return `<tr><td>#${r.bookID}</td><td>${escapeHtml(b?.name || '—')}</td></tr>`;
      }).join('')
    : `<tr><td colspan="2" style="text-align:center;color:var(--muted);padding:24px">No reservations</td></tr>`;
}

async function returnBook(bookID) {
  if (!confirm('Return this book now?')) return;
  try {
    const res = await api('/api/return-self', {
      method: 'POST',
      body: JSON.stringify({ bookID })
    });
    const msg = res.fine > 0
      ? `Returned. Overdue: ${res.overdueDays} days · Fine: Rs. ${res.fine}`
      : 'Book returned successfully';
    toast(msg, res.fine > 0 ? 'warn' : 'success');
    loadMyBooks();
  } catch (e) { toast(e.message, 'error'); }
}

// ---------- History ----------
async function loadHistory() {
  const [books, tx] = await Promise.all([
    api('/api/books'),
    api(`/api/transactions/${me.studentID}`)
  ]);
  const tbody = document.getElementById('history-tbody');
  if (!tx.length) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:var(--muted);padding:32px">No borrowing history yet</td></tr>`;
    return;
  }
  const now = Date.now();
  tbody.innerHTML = tx.map(t => {
    const book = books.find(b => b.id === t.bookID);
    let status;
    if (t.returned) status = `<span class="badge badge-muted">Returned</span>`;
    else if (now > t.dueDate) status = `<span class="badge badge-danger">Overdue</span>`;
    else status = `<span class="badge badge-success">Active</span>`;

    return `<tr>
      <td><strong>${escapeHtml(book?.name || '#'+t.bookID)}</strong></td>
      <td>${formatDate(t.issueDate)}</td>
      <td>${formatDate(t.dueDate)}</td>
      <td>${formatDate(t.returnDate)}</td>
      <td>${status}</td>
    </tr>`;
  }).join('');
}

// ---------- Profile ----------
async function loadProfile() {
  document.getElementById('p-id').value = me.studentID;
  document.getElementById('p-name').value = me.studentName;

  const tx = await api(`/api/transactions/${me.studentID}`);
  document.getElementById('p-active').textContent = tx.filter(t => !t.returned).length;
  document.getElementById('p-total').textContent = tx.length;
}

async function loadRecommendations() {
  const cat = document.getElementById('rec-category').value.trim();
  if (!cat) { toast('Enter a category first', 'warn'); return; }
  try {
    const list = await api('/api/recommend/' + encodeURIComponent(cat));
    const box = document.getElementById('rec-list');
    if (!list.length) {
      box.innerHTML = `<p style="color:var(--muted);font-size:14px">No available books in "${escapeHtml(cat)}".</p>`;
      return;
    }
    box.innerHTML = list.map(b => `
      <div style="padding:12px 0;border-bottom:1px solid var(--border)">
        <div style="font-weight:600;color:var(--navy)">${escapeHtml(b.name)}</div>
        <div style="font-size:13px;color:var(--muted)">by ${escapeHtml(b.author)} · Available: ${b.availableQuantity}</div>
      </div>
    `).join('');
  } catch (e) { toast(e.message, 'error'); }
}

// ---------- Modal ----------
function showModal(title, bodyHtml) {
  document.getElementById('modal-title').textContent = title;
  document.getElementById('modal-body').innerHTML = bodyHtml;
  document.getElementById('modal').classList.add('open');
  lucide.createIcons();
}
function closeModal() {
  document.getElementById('modal').classList.remove('open');
}
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeModal();
});