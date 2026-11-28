// ---------------- Admin Dashboard Logic ----------------

let allBooks = [];
let allStudents = [];
let allTransactions = [];

document.addEventListener('DOMContentLoaded', async () => {
  // Session guard
  const me = await api('/api/me');
  if (me.role !== 'admin') { location.href = '/'; return; }

  document.querySelectorAll('.nav-item[data-page]').forEach(n => {
    n.addEventListener('click', () => navigate(n.dataset.page));
  });

  document.getElementById('book-search').addEventListener('input', renderBooks);
  document.getElementById('student-search').addEventListener('input', renderStudents);

  document.getElementById('btn-add-book').onclick = openAddBook;

  document.getElementById('issue-form').addEventListener('submit', handleIssue);
  document.getElementById('return-form').addEventListener('submit', handleReturn);

  window.addEventListener('page:navigate', (e) => {
    if (e.detail === 'overview') loadOverview();
    if (e.detail === 'books') loadBooks();
    if (e.detail === 'issues') loadIssues();
    if (e.detail === 'students') loadStudents();
    if (e.detail === 'reports') loadReports();
  });

  await loadOverview();
  lucide.createIcons();
});

// ---------- Overview ----------
async function loadOverview() {
  const [stats, recent] = await Promise.all([
    api('/api/stats'),
    api('/api/recent-activity')
  ]);

  document.getElementById('stat-totalBooks').textContent = stats.totalBooks;
  document.getElementById('stat-availableCopies').textContent = stats.availableCopies;
  document.getElementById('stat-issuedCopies').textContent = stats.issuedCopies;
  document.getElementById('stat-overdueTx').textContent = stats.overdueTx;
  document.getElementById('recent-count').textContent = `${recent.length} records`;

  const tbody = document.getElementById('recent-tbody');
  if (!recent.length) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:var(--muted);padding:32px">No activity yet</td></tr>`;
    return;
  }
  tbody.innerHTML = recent.map(t => {
    const now = Date.now();
    let status;
    if (t.returned) status = `<span class="badge badge-muted">Returned</span>`;
    else if (now > t.dueDate) status = `<span class="badge badge-danger">Overdue</span>`;
    else status = `<span class="badge badge-success">On Loan</span>`;

    return `<tr>
      <td>${escapeHtml(t.studentName)} <span style="color:var(--muted);font-size:12px">#${t.studentID}</span></td>
      <td>#${t.bookID}</td>
      <td>${formatDate(t.issueDate)}</td>
      <td>${formatDate(t.dueDate)}</td>
      <td>${status}</td>
    </tr>`;
  }).join('');
  lucide.createIcons();
}

// ---------- Books ----------
async function loadBooks() {
  allBooks = await api('/api/books');
  renderBooks();
}

function renderBooks() {
  const q = document.getElementById('book-search').value.toLowerCase().trim();
  const list = q
    ? allBooks.filter(b =>
        b.name.toLowerCase().includes(q) ||
        b.author.toLowerCase().includes(q) ||
        b.category.toLowerCase().includes(q))
    : allBooks;

  const tbody = document.getElementById('books-tbody');
  if (!list.length) {
    tbody.innerHTML = `<tr><td colspan="8">
      <div class="empty-state">
        <i data-lucide="book-x" style="width:40px;height:40px"></i>
        <h4>No books found</h4>
        <p>Try a different search or add a new book.</p>
      </div>
    </td></tr>`;
    lucide.createIcons();
    return;
  }

  tbody.innerHTML = list.map(b => {
    let statusBadge;
    if (b.availableQuantity === 0) statusBadge = `<span class="badge badge-danger">Out of Stock</span>`;
    else if (b.availableQuantity <= 2) statusBadge = `<span class="badge badge-warn">Low Stock</span>`;
    else statusBadge = `<span class="badge badge-success">Available</span>`;

    return `<tr>
      <td>#${b.id}</td>
      <td><strong>${escapeHtml(b.name)}</strong></td>
      <td>${escapeHtml(b.author)}</td>
      <td>${escapeHtml(b.category)}</td>
      <td>${b.totalQuantity}</td>
      <td>${b.availableQuantity}</td>
      <td>${statusBadge}</td>
      <td>
        <button class="btn btn-sm btn-outline" onclick="openEditBook(${b.id})">
          <i data-lucide="edit-3" style="width:14px;height:14px"></i>
        </button>
        <button class="btn btn-sm btn-danger" onclick="deleteBook(${b.id})" style="margin-left:4px">
          <i data-lucide="trash-2" style="width:14px;height:14px"></i>
        </button>
      </td>
    </tr>`;
  }).join('');
  lucide.createIcons();
}

function openAddBook() {
  showModal('Add New Book', `
    <div class="field"><label>Book ID</label><input type="number" id="m-id" min="1" required /></div>
    <div class="field"><label>Title</label><input type="text" id="m-name" required /></div>
    <div class="field"><label>Author</label><input type="text" id="m-author" required /></div>
    <div class="field"><label>Category</label><input type="text" id="m-category" required /></div>
    <div class="field"><label>Total Quantity</label><input type="number" id="m-qty" min="1" required /></div>
    <div class="modal-actions">
      <button class="btn btn-outline" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="submitAddBook()">Add Book</button>
    </div>
  `);
}

async function submitAddBook() {
  try {
    const body = {
      id: parseInt(document.getElementById('m-id').value),
      name: document.getElementById('m-name').value,
      author: document.getElementById('m-author').value,
      category: document.getElementById('m-category').value,
      totalQuantity: parseInt(document.getElementById('m-qty').value)
    };
    await api('/api/books', { method: 'POST', body: JSON.stringify(body) });
    closeModal();
    toast('Book added successfully');
    loadBooks();
  } catch (e) { toast(e.message, 'error'); }
}

function openEditBook(id) {
  const b = allBooks.find(x => x.id === id);
  if (!b) return;
  const issued = b.totalQuantity - b.availableQuantity;
  showModal('Edit Book', `
    <div class="field"><label>Title</label><input type="text" id="m-name" value="${escapeHtml(b.name)}" required /></div>
    <div class="field"><label>Author</label><input type="text" id="m-author" value="${escapeHtml(b.author)}" required /></div>
    <div class="field"><label>Category</label><input type="text" id="m-category" value="${escapeHtml(b.category)}" required /></div>
    <div class="field">
      <label>Total Quantity (min: ${issued} issued)</label>
      <input type="number" id="m-qty" min="${issued}" value="${b.totalQuantity}" required />
    </div>
    <div class="modal-actions">
      <button class="btn btn-outline" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="submitEditBook(${b.id})">Save Changes</button>
    </div>
  `);
}

async function submitEditBook(id) {
  try {
    const body = {
      name: document.getElementById('m-name').value,
      author: document.getElementById('m-author').value,
      category: document.getElementById('m-category').value,
      totalQuantity: parseInt(document.getElementById('m-qty').value)
    };
    await api('/api/books/' + id, { method: 'PUT', body: JSON.stringify(body) });
    closeModal();
    toast('Book updated');
    loadBooks();
  } catch (e) { toast(e.message, 'error'); }
}

async function deleteBook(id) {
  const b = allBooks.find(x => x.id === id);
  if (!confirm(`Delete "${b?.name}"? This cannot be undone.`)) return;
  try {
    await api('/api/books/' + id, { method: 'DELETE' });
    toast('Book deleted');
    loadBooks();
  } catch (e) { toast(e.message, 'error'); }
}

// ---------- Issues ----------
async function loadIssues() {
  const tx = await api('/api/transactions');
  const active = tx.filter(t => !t.returned);
  const tbody = document.getElementById('active-loans-tbody');
  if (!active.length) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:var(--muted);padding:32px">No active loans</td></tr>`;
    return;
  }
  const now = Date.now();
  tbody.innerHTML = active.map(t => {
    const overdue = now > t.dueDate;
    return `<tr>
      <td>${escapeHtml(t.studentName)} <span style="color:var(--muted);font-size:12px">#${t.studentID}</span></td>
      <td>#${t.bookID}</td>
      <td>${formatDate(t.issueDate)}</td>
      <td>${formatDate(t.dueDate)}</td>
      <td>${overdue
        ? `<span class="badge badge-danger">Overdue</span>`
        : `<span class="badge badge-success">On Loan</span>`}</td>
    </tr>`;
  }).join('');
}

async function handleIssue(e) {
  e.preventDefault();
  const studentID = parseInt(document.getElementById('issue-sid').value);
  const studentName = document.getElementById('issue-sname').value.trim();
  const bookID = parseInt(document.getElementById('issue-bid').value);
  try {
    await api('/api/issue', {
      method: 'POST',
      body: JSON.stringify({ studentID, studentName, bookID })
    });
    toast('Book issued successfully');
    e.target.reset();
    loadIssues();
  } catch (err) { toast(err.message, 'error'); }
}

async function handleReturn(e) {
  e.preventDefault();
  const studentID = parseInt(document.getElementById('return-sid').value);
  const bookID = parseInt(document.getElementById('return-bid').value);
  try {
    const res = await api('/api/return', {
      method: 'POST',
      body: JSON.stringify({ studentID, bookID })
    });
    let msg = `Returned. Overdue: ${res.overdueDays} days · Fine: Rs. ${res.fine}`;
    if (res.assignedTo) {
      msg += ` · Auto-assigned to ${res.assignedTo.studentName}`;
    }
    toast(msg, res.fine > 0 ? 'warn' : 'success');
    e.target.reset();
    loadIssues();
  } catch (err) { toast(err.message, 'error'); }
}

// ---------- Students ----------
async function loadStudents() {
  allStudents = await api('/api/students');
  renderStudents();
}

function renderStudents() {
  const q = document.getElementById('student-search').value.toLowerCase().trim();
  const list = q
    ? allStudents.filter(s => s.name.toLowerCase().includes(q) || String(s.studentID).includes(q))
    : allStudents;

  const tbody = document.getElementById('students-tbody');
  if (!list.length) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:var(--muted);padding:32px">No students found</td></tr>`;
    return;
  }
  tbody.innerHTML = list.map(s => `
    <tr>
      <td>#${s.studentID}</td>
      <td><strong>${escapeHtml(s.name)}</strong></td>
      <td>${s.activeBooks}</td>
      <td>${s.totalBorrows}</td>
      <td><button class="btn btn-sm btn-outline" onclick="viewStudentHistory(${s.studentID}, '${escapeHtml(s.name)}')">
        <i data-lucide="history" style="width:14px;height:14px"></i> History
      </button></td>
    </tr>
  `).join('');
  lucide.createIcons();
}

async function viewStudentHistory(studentID, name) {
  const tx = await api('/api/transactions');
  const mine = tx.filter(t => t.studentID === studentID);
  const rows = mine.length
    ? mine.map(t => {
        const book = allBooks.find(b => b.id === t.bookID);
        const status = t.returned
          ? `<span class="badge badge-muted">Returned ${formatDate(t.returnDate)}</span>`
          : (Date.now() > t.dueDate
              ? `<span class="badge badge-danger">Overdue</span>`
              : `<span class="badge badge-success">Active</span>`);
        return `<tr>
          <td>${escapeHtml(book?.name || '#'+t.bookID)}</td>
          <td>${formatDate(t.issueDate)}</td>
          <td>${formatDate(t.dueDate)}</td>
          <td>${status}</td>
        </tr>`;
      }).join('')
    : `<tr><td colspan="4" style="text-align:center;color:var(--muted);padding:24px">No records</td></tr>`;

  showModal(`Borrowing History — ${escapeHtml(name)}`, `
    <div class="table-wrap"><table>
      <thead><tr><th>Book</th><th>Issued</th><th>Due</th><th>Status</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    <div class="modal-actions"><button class="btn btn-outline" onclick="closeModal()">Close</button></div>
  `);
}

// ---------- Reports ----------
async function loadReports() {
  const [low, top, resv] = await Promise.all([
    api('/api/books/low-stock'),
    api('/api/books/most-borrowed'),
    api('/api/reservations')
  ]);

  const lowTbody = document.getElementById('lowstock-tbody');
  lowTbody.innerHTML = low.length
    ? low.map(b => `<tr>
        <td>#${b.id}</td>
        <td>${escapeHtml(b.name)}</td>
        <td>${b.availableQuantity}</td>
        <td>${b.availableQuantity === 0
          ? `<span class="badge badge-danger">Out of Stock</span>`
          : `<span class="badge badge-warn">Running Low</span>`}</td>
      </tr>`).join('')
    : `<tr><td colspan="4" style="text-align:center;color:var(--muted);padding:24px">All books have sufficient stock</td></tr>`;

  const topTbody = document.getElementById('mostborrowed-tbody');
  topTbody.innerHTML = top.length
    ? top.map((b, i) => `<tr>
        <td>${i + 1}</td>
        <td><strong>${escapeHtml(b.name)}</strong></td>
        <td>${escapeHtml(b.author)}</td>
        <td>${b.borrowCount}</td>
      </tr>`).join('')
    : `<tr><td colspan="4" style="text-align:center;color:var(--muted);padding:24px">No records</td></tr>`;

  const resvTbody = document.getElementById('reservations-tbody');
  resvTbody.innerHTML = resv.length
    ? resv.map((r, i) => `<tr>
        <td>${i + 1}</td>
        <td>${escapeHtml(r.studentName)}</td>
        <td>#${r.studentID}</td>
        <td>#${r.bookID}</td>
      </tr>`).join('')
    : `<tr><td colspan="4" style="text-align:center;color:var(--muted);padding:24px">No pending reservations</td></tr>`;
}

// ---------- Modal helpers ----------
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

// Inject low-stock alert banner on overview
(async () => {
  try {
    const low = await api('/api/books/low-stock');
    if (low.length && document.getElementById('page-overview').classList.contains('active')) {
      // Only show once per session
      if (!sessionStorage.getItem('lowstock-notified')) {
        toast(`${low.length} book(s) low on stock — check Reports.`, 'warn');
        sessionStorage.setItem('lowstock-notified', '1');
      }
    }
  } catch (_) {}
})();