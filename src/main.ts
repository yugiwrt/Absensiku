import './style.css';
import {
  bulkUpsertAttendance,
  createClass,
  createStudent,
  deleteClass,
  deleteStudent,
  downloadFile,
  formatDateLong,
  formatMonth,
  getSessionUser,
  getSettings,
  importStudents,
  isSupabaseConfigured,
  listAttendanceByDate,
  listAttendanceByMonth,
  listAuditLogs,
  listClasses,
  listStudents,
  logAudit,
  onAuthChange,
  signIn,
  signOut,
  signUp,
  toCsv,
  todayStr,
  updateClass,
  updateSettings,
  updateStudent,
  upsertAttendance,
} from './api';
import type {
  AttendanceRecord,
  AttendanceStatus,
  AuditLog,
  ClassRoom,
  SchoolSettings,
  SessionUser,
  Student,
} from './types';

type Page = 'dashboard' | 'absensi' | 'siswa' | 'kelas' | 'rekap' | 'pengaturan';

const STATUS_LABEL: Record<AttendanceStatus, string> = { H: 'Hadir', I: 'Izin', S: 'Sakit', A: 'Alpha' };
const STATUS_COLOR: Record<AttendanceStatus, string> = { H: 'status-h', I: 'status-i', S: 'status-s', A: 'status-a' };

interface AppState {
  page: Page;
  user: SessionUser | null;
  settings: SchoolSettings | null;
  classes: ClassRoom[];
  students: Student[];
  attendanceDate: string;
  attendanceClass: string; // class_id or 'all'
  attendanceRecords: AttendanceRecord[];
  rekapMonth: string;
  rekapClass: string;
  rekapRecords: AttendanceRecord[];
  auditLogs: AuditLog[];
  loading: boolean;
  editingStudentId: string | null;
  editingClassId: string | null;
  studentSearch: string;
  studentFilterClass: string;
}

const state: AppState = {
  page: 'dashboard',
  user: null,
  settings: null,
  classes: [],
  students: [],
  attendanceDate: todayStr(),
  attendanceClass: 'all',
  attendanceRecords: [],
  rekapMonth: todayStr().slice(0, 7),
  rekapClass: 'all',
  rekapRecords: [],
  auditLogs: [],
  loading: true,
  editingStudentId: null,
  editingClassId: null,
  studentSearch: '',
  studentFilterClass: 'all',
};

let toastTimer: number | null = null;

function esc(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(msg: string, type: 'success' | 'error' | 'info' = 'info'): void {
  let el = document.querySelector<HTMLDivElement>('.toast');
  if (!el) {
    el = document.createElement('div');
    el.className = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.className = `toast toast-${type} show`;
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el!.classList.remove('show'), 2800);
}

function setLoading(v: boolean): void {
  state.loading = v;
  const el = document.getElementById('loadingBar');
  if (el) el.classList.toggle('active', v);
}

function pageTitle(p: Page): string {
  const map: Record<Page, string> = {
    dashboard: 'Dashboard',
    absensi: 'Absensi Harian',
    siswa: 'Data Siswa',
    kelas: 'Data Kelas',
    rekap: 'Rekap Kehadiran',
    pengaturan: 'Pengaturan',
  };
  return map[p];
}
function pageSubtitle(p: Page): string {
  const map: Record<Page, string> = {
    dashboard: 'Ringkasan kehadiran siswa hari ini',
    absensi: 'Catat dan kelola kehadiran siswa per tanggal',
    siswa: 'Kelola data siswa dan rombongan belajar',
    kelas: 'Kelola daftar kelas dan wali kelas',
    rekap: 'Laporan kehadiran bulanan per siswa',
    pengaturan: 'Pengaturan sekolah dan log aktivitas',
  };
  return map[p];
}

function classNameById(id: string): string {
  return state.classes.find((c) => c.id === id)?.name || '-';
}

function activeStudents(): Student[] {
  return state.students.filter((s) => s.is_active);
}

function filteredStudentsForAttendance(): Student[] {
  let list = activeStudents();
  if (state.attendanceClass !== 'all') list = list.filter((s) => s.class_id === state.attendanceClass);
  return list.sort((a, b) => classNameById(a.class_id).localeCompare(classNameById(b.class_id)) || a.nama.localeCompare(b.nama));
}

function filteredStudentsForRekap(): Student[] {
  let list = activeStudents();
  if (state.rekapClass !== 'all') list = list.filter((s) => s.class_id === state.rekapClass);
  return list.sort((a, b) => classNameById(a.class_id).localeCompare(classNameById(b.class_id)) || a.nama.localeCompare(b.nama));
}

function recordFor(studentId: string, date: string): AttendanceRecord | undefined {
  return state.attendanceRecords.find((r) => r.student_id === studentId && r.date === date);
}

function summaryFrom(records: AttendanceRecord[], studentIds: Set<string>) {
  const s = { H: 0, I: 0, S: 0, A: 0, total: studentIds.size, recorded: 0 };
  for (const r of records) {
    if (!studentIds.has(r.student_id)) continue;
    if (r.status in s) { (s as any)[r.status]++; s.recorded++; }
  }
  return s;
}

function navigate(page: Page): void {
  state.page = page;
  render();
  void loadPageData();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* =========================
   BOOTSTRAP
========================= */
async function bootstrap(): Promise<void> {
  renderLoading('Memuat aplikasi...');
  if (!isSupabaseConfigured) {
    renderSetup();
    return;
  }
  try {
    state.user = await getSessionUser();
  } catch {
    state.user = null;
  }
  if (!state.user) {
    renderLogin();
    return;
  }
  bindAuthListener();
  await loadInitialData();
  render();
  await loadPageData();
}

let authBound = false;
function bindAuthListener(): void {
  if (authBound) return;
  authBound = true;
  onAuthChange(async () => {
    const u = await getSessionUser();
    const wasLoggedIn = !!state.user;
    state.user = u;
    if (!u && wasLoggedIn) {
      renderLogin();
    } else if (u && !wasLoggedIn) {
      await loadInitialData();
      render();
      await loadPageData();
    }
  });
}

async function loadInitialData(): Promise<void> {
  setLoading(true);
  try {
    const [settings, classes, students] = await Promise.all([getSettings(), listClasses(), listStudents()]);
    state.settings = settings;
    state.classes = classes;
    state.students = students;
  } catch (e) {
    showToast('Gagal memuat data: ' + (e as Error).message, 'error');
  } finally {
    setLoading(false);
  }
}

async function loadPageData(): Promise<void> {
  if (!state.user) return;
  setLoading(true);
  try {
    if (state.page === 'dashboard') {
      state.attendanceDate = todayStr();
      state.attendanceRecords = await listAttendanceByDate(todayStr());
      // also refresh counts
      const [classes, students] = await Promise.all([listClasses(), listStudents()]);
      state.classes = classes; state.students = students;
    } else if (state.page === 'absensi') {
      state.attendanceRecords = await listAttendanceByDate(state.attendanceDate);
    } else if (state.page === 'rekap') {
      state.rekapRecords = await listAttendanceByMonth(state.rekapMonth, state.rekapClass === 'all' ? undefined : state.rekapClass);
    } else if (state.page === 'pengaturan') {
      state.settings = await getSettings();
      if (state.user.role === 'admin') {
        state.auditLogs = await listAuditLogs(80);
      }
    } else if (state.page === 'siswa' || state.page === 'kelas') {
      const [classes, students] = await Promise.all([listClasses(), listStudents()]);
      state.classes = classes; state.students = students;
    }
  } catch (e) {
    showToast('Gagal memuat data: ' + (e as Error).message, 'error');
  } finally {
    setLoading(false);
    // re-render content area only
    const content = document.getElementById('pageContent');
    if (content) { content.innerHTML = renderPage(); bindPageEvents(); }
    updateTopbar();
  }
}

function updateTopbar(): void {
  const t = document.getElementById('topbarTitle');
  const s = document.getElementById('topbarSub');
  if (t) t.textContent = pageTitle(state.page);
  if (s) s.textContent = pageSubtitle(state.page);
  document.querySelectorAll<HTMLElement>('[data-page]').forEach((el) => {
    el.classList.toggle('active', el.getAttribute('data-page') === state.page);
  });
}

/* =========================
   RENDER: SETUP / LOADING / LOGIN
========================= */
function renderLoading(msg: string): void {
  document.querySelector<HTMLDivElement>('#app')!.innerHTML = `
    <div class="auth-page">
      <div class="auth-card">
        <div class="auth-brand">
          <div class="brand-icon" aria-hidden="true">${iconSchool()}</div>
          <div>
            <div class="auth-brand-name">AbsensiKu</div>
            <div class="auth-brand-sub">Sistem Absensi Siswa</div>
          </div>
        </div>
        <div class="loading-block">
          <div class="spinner"></div>
          <p>${esc(msg)}</p>
        </div>
      </div>
    </div>`;
}

function renderSetup(): void {
  document.querySelector<HTMLDivElement>('#app')!.innerHTML = `
    <div class="auth-page">
      <div class="auth-card auth-card-wide">
        <div class="auth-brand">
          <div class="brand-icon" aria-hidden="true">${iconSchool()}</div>
          <div>
            <div class="auth-brand-name">AbsensiKu</div>
            <div class="auth-brand-sub">Sistem Absensi Siswa</div>
          </div>
        </div>
        <h1 class="auth-title">Konfigurasi Supabase Diperlukan</h1>
        <p class="auth-desc">Aplikasi ini menggunakan Supabase sebagai backend (auth + database). Ikuti langkah berikut untuk menghubungkannya.</p>
        <ol class="setup-steps">
          <li>Buat project di <strong>supabase.com</strong>, lalu jalankan SQL dari file <code>supabase/schema.sql</code> di <strong>SQL Editor</strong>.</li>
          <li>Aktifkan <strong>Email Auth</strong> di Authentication &gt; Providers, lalu buat user admin.</li>
          <li>Salin <code>.env.example</code> menjadi <code>.env</code> dan isi:
            <div class="setup-code">
              <code>VITE_SUPABASE_URL=https://xxxx.supabase.co</code><br/>
              <code>VITE_SUPABASE_ANON_KEY=your-anon-key</code>
            </div>
          </li>
          <li>Jalankan ulang <code>npm run dev</code>.</li>
        </ol>
        <p class="auth-foot-note">Lihat <code>README.md</code> untuk panduan lengkap (termasuk cara menjadikan user sebagai admin).</p>
      </div>
    </div>`;
}

function renderLogin(): void {
  document.querySelector<HTMLDivElement>('#app')!.innerHTML = `
    <div class="auth-page">
      <div class="auth-card">
        <div class="auth-brand">
          <div class="brand-icon" aria-hidden="true">${iconSchool()}</div>
          <div>
            <div class="auth-brand-name">AbsensiKu</div>
            <div class="auth-brand-sub">Sistem Absensi Siswa</div>
          </div>
        </div>

        <div class="auth-tabs">
          <button class="auth-tab active" id="tabLogin">Masuk</button>
          <button class="auth-tab" id="tabRegister">Daftar</button>
        </div>

        <form id="loginForm" class="form auth-form">
          <label class="field">
            <span class="field-label">Email</span>
            <input type="email" class="input" id="loginEmail" placeholder="nama@sekolah.id" required autocomplete="username" />
          </label>
          <label class="field">
            <span class="field-label">Kata sandi</span>
            <input type="password" class="input" id="loginPassword" placeholder="Masukkan kata sandi" required autocomplete="current-password" />
          </label>
          <div id="loginError" class="form-error" style="display:none;"></div>
          <button type="submit" class="btn btn-primary btn-block" id="loginBtn">Masuk</button>
        </form>

        <form id="registerForm" class="form auth-form" style="display:none;">
          <label class="field">
            <span class="field-label">Nama lengkap</span>
            <input type="text" class="input" id="regName" placeholder="Nama guru/staf" required />
          </label>
          <label class="field">
            <span class="field-label">Email</span>
            <input type="email" class="input" id="regEmail" placeholder="nama@sekolah.id" required autocomplete="username" />
          </label>
          <label class="field">
            <span class="field-label">Kata sandi</span>
            <input type="password" class="input" id="regPassword" placeholder="Minimal 6 karakter" required minlength="6" autocomplete="new-password" />
          </label>
          <div id="regError" class="form-error" style="display:none;"></div>
          <div id="regSuccess" class="form-success" style="display:none;"></div>
          <button type="submit" class="btn btn-primary btn-block" id="regBtn">Buat Akun</button>
          <p class="auth-hint">Akun baru terdaftar sebagai <strong>guru</strong>. Admin dapat mengubah peran di database.</p>
        </form>

        <p class="auth-foot-note">Gunakan akun yang telah didaftarkan oleh administrator sekolah.</p>
      </div>
    </div>`;

  const tabLogin = document.getElementById('tabLogin')!;
  const tabRegister = document.getElementById('tabRegister')!;
  const loginForm = document.getElementById('loginForm') as HTMLFormElement;
  const registerForm = document.getElementById('registerForm') as HTMLFormElement;

  tabLogin.addEventListener('click', () => {
    tabLogin.classList.add('active'); tabRegister.classList.remove('active');
    loginForm.style.display = 'flex'; registerForm.style.display = 'none';
  });
  tabRegister.addEventListener('click', () => {
    tabRegister.classList.add('active'); tabLogin.classList.remove('active');
    registerForm.style.display = 'flex'; loginForm.style.display = 'none';
  });

  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = (document.getElementById('loginEmail') as HTMLInputElement).value.trim();
    const password = (document.getElementById('loginPassword') as HTMLInputElement).value;
    const errEl = document.getElementById('loginError') as HTMLDivElement;
    const btn = document.getElementById('loginBtn') as HTMLButtonElement;
    errEl.style.display = 'none';
    btn.disabled = true; btn.textContent = 'Memproses...';
    const res = await signIn(email, password);
    if (res.error) {
      errEl.textContent = res.error; errEl.style.display = 'block';
      btn.disabled = false; btn.textContent = 'Masuk';
      return;
    }
    state.user = await getSessionUser();
    if (state.user) {
      bindAuthListener();
      await loadInitialData();
      render();
      await loadPageData();
    } else {
      errEl.textContent = 'Gagal memuat sesi. Coba lagi.'; errEl.style.display = 'block';
      btn.disabled = false; btn.textContent = 'Masuk';
    }
  });

  registerForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = (document.getElementById('regName') as HTMLInputElement).value.trim();
    const email = (document.getElementById('regEmail') as HTMLInputElement).value.trim();
    const password = (document.getElementById('regPassword') as HTMLInputElement).value;
    const errEl = document.getElementById('regError') as HTMLDivElement;
    const okEl = document.getElementById('regSuccess') as HTMLDivElement;
    const btn = document.getElementById('regBtn') as HTMLButtonElement;
    errEl.style.display = 'none'; okEl.style.display = 'none';
    btn.disabled = true; btn.textContent = 'Memproses...';
    const res = await signUp(email, password, name);
    btn.disabled = false; btn.textContent = 'Buat Akun';
    if (res.error) { errEl.textContent = res.error; errEl.style.display = 'block'; return; }
    if (res.needsConfirm) {
      okEl.textContent = 'Pendaftaran berhasil. Cek email Anda untuk konfirmasi, lalu masuk.';
      okEl.style.display = 'block';
      registerForm.reset();
      return;
    }
    // auto logged in
    state.user = await getSessionUser();
    if (state.user) {
      bindAuthListener();
      await loadInitialData();
      render();
      await loadPageData();
    }
  });
}

/* =========================
   RENDER: APP SHELL
========================= */
function render(): void {
  if (!state.user) { renderLogin(); return; }
  const u = state.user;
  const school = state.settings?.school_name || 'Sekolah';
  document.querySelector<HTMLDivElement>('#app')!.innerHTML = `
    <div class="app">
      <aside class="sidebar">
        <div class="brand">
          <div class="brand-icon" aria-hidden="true">${iconSchool()}</div>
          <div class="brand-text">
            <span class="brand-name">AbsensiKu</span>
            <span class="brand-sub">${esc(school)}</span>
          </div>
        </div>
        <nav class="nav">
          ${navItem('dashboard', iconHome(), 'Dashboard')}
          ${navItem('absensi', iconCalendar(), 'Absensi')}
          ${navItem('siswa', iconUsers(), 'Data Siswa')}
          ${navItem('kelas', iconClass(), 'Data Kelas')}
          ${navItem('rekap', iconChart(), 'Rekap')}
          ${navItem('pengaturan', iconSettings(), 'Pengaturan')}
        </nav>
        <div class="sidebar-foot">
          <div class="user-block">
            <div class="user-avatar">${esc(initials(u.full_name || u.email))}</div>
            <div class="user-meta">
              <div class="user-name">${esc(u.full_name || 'Pengguna')}</div>
              <div class="user-role">${esc(roleLabel(u.role))}</div>
            </div>
          </div>
          <button class="btn btn-ghost btn-block btn-logout" id="btnLogout">Keluar</button>
        </div>
      </aside>

      <div class="main">
        <header class="topbar">
          <button class="mobile-menu-btn" id="mobileMenuBtn" aria-label="Menu">${iconMenu()}</button>
          <div class="topbar-title">
            <h1 id="topbarTitle">${esc(pageTitle(state.page))}</h1>
            <p class="topbar-sub" id="topbarSub">${esc(pageSubtitle(state.page))}</p>
          </div>
          <div class="topbar-right">
            <div class="sync-badge" title="Tersinkron dengan Supabase">
              <span class="sync-dot"></span><span>Online</span>
            </div>
            <div class="topbar-date">
              <span class="topbar-date-label">Hari ini</span>
              <span class="topbar-date-value">${new Date().toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
            </div>
          </div>
        </header>
        <div class="loading-bar" id="loadingBar"><div class="loading-bar-inner"></div></div>

        <main class="content" id="pageContent">
          ${renderPage()}
        </main>

        <footer class="footer">
          <span>© ${new Date().getFullYear()} AbsensiKu</span>
          <span class="footer-sep">·</span>
          <span>${esc(school)}</span>
          <span class="footer-sep">·</span>
          <span class="footer-muted">Data tersimpan aman di Supabase</span>
        </footer>
      </div>
    </div>

    <div class="mobile-nav" id="mobileNav">
      <div class="mobile-nav-backdrop" id="mobileNavBackdrop"></div>
      <div class="mobile-nav-drawer">
        <div class="mobile-nav-head">
          <span class="brand-name">AbsensiKu</span>
          <button class="mobile-nav-close" id="mobileNavClose" aria-label="Tutup">${iconClose()}</button>
        </div>
        <nav class="nav">
          ${navItem('dashboard', iconHome(), 'Dashboard')}
          ${navItem('absensi', iconCalendar(), 'Absensi')}
          ${navItem('siswa', iconUsers(), 'Data Siswa')}
          ${navItem('kelas', iconClass(), 'Data Kelas')}
          ${navItem('rekap', iconChart(), 'Rekap')}
          ${navItem('pengaturan', iconSettings(), 'Pengaturan')}
        </nav>
        <div class="mobile-nav-user">
          <div class="user-block">
            <div class="user-avatar">${esc(initials(u.full_name || u.email))}</div>
            <div class="user-meta">
              <div class="user-name">${esc(u.full_name || 'Pengguna')}</div>
              <div class="user-role">${esc(roleLabel(u.role))}</div>
            </div>
          </div>
          <button class="btn btn-ghost btn-block" id="btnLogoutMobile">Keluar</button>
        </div>
      </div>
    </div>
  `;

  bindShellEvents();
  bindPageEvents();
}

function navItem(page: Page, icon: string, label: string): string {
  return `<button class="nav-item ${state.page === page ? 'active' : ''}" data-page="${page}">
    <span class="nav-icon">${icon}</span><span>${label}</span>
  </button>`;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

function roleLabel(role: string): string {
  if (role === 'admin') return 'Administrator';
  if (role === 'wali') return 'Wali Kelas';
  return 'Guru';
}

function bindShellEvents(): void {
  document.querySelectorAll<HTMLElement>('[data-page]').forEach((el) => {
    el.addEventListener('click', () => {
      const p = el.getAttribute('data-page') as Page;
      if (p) navigate(p);
      closeMobileNav();
    });
  });
  document.getElementById('mobileMenuBtn')?.addEventListener('click', openMobileNav);
  document.getElementById('mobileNavClose')?.addEventListener('click', closeMobileNav);
  document.getElementById('mobileNavBackdrop')?.addEventListener('click', closeMobileNav);

  const doLogout = async () => {
    await signOut();
    state.user = null;
    state.page = 'dashboard';
    renderLogin();
  };
  document.getElementById('btnLogout')?.addEventListener('click', doLogout);
  document.getElementById('btnLogoutMobile')?.addEventListener('click', doLogout);
}

function openMobileNav(): void { document.getElementById('mobileNav')?.classList.add('open'); }
function closeMobileNav(): void { document.getElementById('mobileNav')?.classList.remove('open'); }

function renderPage(): string {
  switch (state.page) {
    case 'dashboard': return renderDashboard();
    case 'absensi': return renderAbsensi();
    case 'siswa': return renderSiswa();
    case 'kelas': return renderKelas();
    case 'rekap': return renderRekap();
    case 'pengaturan': return renderPengaturan();
  }
}

/* =========================
   PAGE: DASHBOARD
========================= */
function renderDashboard(): string {
  const today = todayStr();
  const active = activeStudents();
  const ids = new Set(active.map((s) => s.id));
  const summary = summaryFrom(state.attendanceRecords.filter((r) => r.date === today), ids);
  const pct = summary.total === 0 ? 0 : Math.round((summary.H / summary.total) * 100);
  const recent = active.slice(0, 6);

  return `
    <section class="stats-grid">
      ${statCard('Total Siswa Aktif', String(summary.total), 'Terdaftar di sistem', iconUsers(), 'accent-blue')}
      ${statCard('Hadir Hari Ini', String(summary.H), `${pct}% dari total siswa`, iconCheck(), 'accent-green')}
      ${statCard('Izin / Sakit', String(summary.I + summary.S), `${summary.I} izin, ${summary.S} sakit`, iconInfo(), 'accent-amber')}
      ${statCard('Belum Absen / Alpha', String(Math.max(0, summary.total - summary.recorded) + summary.A), `${summary.A} alpha tercatat`, iconAlert(), 'accent-rose')}
    </section>

    <section class="panel-grid">
      <div class="panel">
        <div class="panel-head">
          <div>
            <h2 class="panel-title">Ringkasan Hari Ini</h2>
            <p class="panel-sub">${formatDateLong(today)}</p>
          </div>
          <button class="btn btn-primary btn-sm" id="goAbsensi">Isi Absensi</button>
        </div>
        <div class="panel-body">
          <div class="progress-block">
            <div class="progress-label">
              <span>Tingkat kehadiran</span>
              <span class="progress-value">${pct}%</span>
            </div>
            <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
          </div>
          <div class="summary-bars">
            ${summaryBar('Hadir', summary.H, summary.total, 'bar-h')}
            ${summaryBar('Izin', summary.I, summary.total, 'bar-i')}
            ${summaryBar('Sakit', summary.S, summary.total, 'bar-s')}
            ${summaryBar('Alpha', summary.A, summary.total, 'bar-a')}
          </div>
          <p class="muted-note">${summary.recorded} dari ${summary.total} siswa sudah diabsen hari ini.</p>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <div>
            <h2 class="panel-title">Kelas Terdaftar</h2>
            <p class="panel-sub">Distribusi siswa aktif per kelas</p>
          </div>
          <button class="btn btn-ghost btn-sm" id="goKelas">Kelola</button>
        </div>
        <div class="panel-body">
          ${state.classes.length === 0 ? '<p class="empty-inline">Belum ada kelas. Tambahkan kelas terlebih dahulu.</p>' : `
            <ul class="class-list">
              ${state.classes.map((k) => {
                const count = active.filter((s) => s.class_id === k.id).length;
                return `
                  <li class="class-list-item">
                    <div class="class-list-left">
                      <span class="class-badge">${esc(k.name)}</span>
                      <span class="class-list-name">${esc(k.homeroom_teacher ? 'Wali: ' + k.homeroom_teacher : 'Kelas ' + k.name)}</span>
                    </div>
                    <span class="class-list-count">${count} siswa</span>
                  </li>`;
              }).join('')}
            </ul>`}
        </div>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head">
        <div>
          <h2 class="panel-title">Siswa Terbaru</h2>
          <p class="panel-sub">Daftar siswa aktif dalam sistem</p>
        </div>
        <button class="btn btn-ghost btn-sm" id="goSiswa">Lihat semua</button>
      </div>
      <div class="panel-body no-pad">
        ${recent.length === 0 ? '<div class="empty-state"><p>Belum ada data siswa.</p></div>' : `
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th>NIS</th><th>Nama Siswa</th><th>Kelas</th><th>Status Hari Ini</th></tr></thead>
              <tbody>
                ${recent.map((s) => {
                  const rec = recordFor(s.id, today);
                  return `
                    <tr>
                      <td class="mono">${esc(s.nis)}</td>
                      <td class="name-cell">${esc(s.nama)}</td>
                      <td><span class="class-badge">${esc(classNameById(s.class_id))}</span></td>
                      <td>${rec ? `<span class="status-pill ${STATUS_COLOR[rec.status]}">${STATUS_LABEL[rec.status]}</span>` : '<span class="status-pill status-none">Belum absen</span>'}</td>
                    </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>`}
      </div>
    </section>`;
}

function statCard(label: string, value: string, note: string, icon: string, accent: string): string {
  return `
    <div class="stat-card ${accent}">
      <div class="stat-icon">${icon}</div>
      <div class="stat-body">
        <p class="stat-label">${label}</p>
        <p class="stat-value">${esc(value)}</p>
        <p class="stat-note">${esc(note)}</p>
      </div>
    </div>`;
}

function summaryBar(label: string, value: number, total: number, cls: string): string {
  const pct = total === 0 ? 0 : (value / total) * 100;
  return `
    <div class="summary-bar-row">
      <span class="summary-bar-label">${label}</span>
      <div class="summary-bar-track"><div class="summary-bar-fill ${cls}" style="width:${pct}%"></div></div>
      <span class="summary-bar-count">${value}</span>
    </div>`;
}

function bindDashboard(): void {
  document.getElementById('goAbsensi')?.addEventListener('click', () => navigate('absensi'));
  document.getElementById('goSiswa')?.addEventListener('click', () => navigate('siswa'));
  document.getElementById('goKelas')?.addEventListener('click', () => navigate('kelas'));
}

/* =========================
   PAGE: ABSENSI
========================= */
function renderAbsensi(): string {
  const students = filteredStudentsForAttendance();
  const ids = new Set(students.map((s) => s.id));
  const summary = summaryFrom(state.attendanceRecords.filter((r) => r.date === state.attendanceDate), ids);

  return `
    <section class="panel">
      <div class="panel-head absensi-head">
        <div>
          <h2 class="panel-title">Form Absensi</h2>
          <p class="panel-sub">${formatDateLong(state.attendanceDate)}</p>
        </div>
        <div class="absensi-controls">
          <label class="field field-inline">
            <span class="field-label">Tanggal</span>
            <input type="date" class="input" id="absenDate" value="${state.attendanceDate}" />
          </label>
          <label class="field field-inline">
            <span class="field-label">Kelas</span>
            <select class="input" id="absenKelas">
              <option value="all" ${state.attendanceClass === 'all' ? 'selected' : ''}>Semua Kelas</option>
              ${state.classes.map((k) => `<option value="${k.id}" ${state.attendanceClass === k.id ? 'selected' : ''}>${esc(k.name)}</option>`).join('')}
            </select>
          </label>
        </div>
      </div>

      <div class="panel-body">
        <div class="absensi-summary" id="absensiSummary">
          ${absensiSummaryHtml(summary)}
        </div>
        <div class="bulk-actions">
          <span class="bulk-label">Tandai semua:</span>
          <button class="btn btn-chip chip-h" data-bulk="H">Hadir</button>
          <button class="btn btn-chip chip-i" data-bulk="I">Izin</button>
          <button class="btn btn-chip chip-s" data-bulk="S">Sakit</button>
          <button class="btn btn-chip chip-a" data-bulk="A">Alpha</button>
          <div class="bulk-spacer"></div>
          <button class="btn btn-ghost btn-sm" id="btnNotifyAbsensi" title="Kirim pemberitahuan WA untuk yang tidak hadir">${iconWhatsApp()} <span class="btn-hide-mobile">Notifikasi Ortu</span></button>
        </div>
      </div>

      <div class="panel-body no-pad">
        ${students.length === 0 ? `
          <div class="empty-state">
            <div class="empty-icon">${iconUsers()}</div>
            <p class="empty-title">Belum ada siswa</p>
            <p class="empty-desc">Tambahkan data kelas dan siswa terlebih dahulu.</p>
            <button class="btn btn-primary" id="goSiswaFromAbsensi">Tambah Siswa</button>
          </div>
        ` : `
          <div class="table-wrap">
            <table class="table table-absensi">
              <thead>
                <tr>
                  <th class="col-no">No</th>
                  <th>NIS</th>
                  <th>Nama Siswa</th>
                  <th>Kelas</th>
                  <th class="col-status">Kehadiran</th>
                  <th class="col-note">Catatan</th>
                </tr>
              </thead>
              <tbody>
                ${students.map((s, idx) => {
                  const rec = recordFor(s.id, state.attendanceDate);
                  const status = rec?.status;
                  return `
                    <tr data-student-row="${s.id}">
                      <td class="col-no">${idx + 1}</td>
                      <td class="mono">${esc(s.nis)}</td>
                      <td class="name-cell">${esc(s.nama)}</td>
                      <td><span class="class-badge">${esc(classNameById(s.class_id))}</span></td>
                      <td class="col-status">
                        <div class="status-group" data-student-id="${s.id}" data-class-id="${s.class_id}">
                          ${(['H', 'I', 'S', 'A'] as AttendanceStatus[]).map((st) => `
                            <button class="status-btn ${STATUS_COLOR[st]} ${status === st ? 'active' : ''}" data-status="${st}" title="${STATUS_LABEL[st]}">${st}</button>
                          `).join('')}
                        </div>
                      </td>
                      <td class="col-note">
                        <button class="btn-note ${rec?.note ? 'has-note' : ''}" data-note-student="${s.id}" data-note-class="${s.class_id}" title="${rec?.note ? esc(rec.note) : 'Tambah catatan'}">
                          ${iconNote()}<span class="note-text">${rec?.note ? esc(rec.note) : '—'}</span>
                        </button>
                      </td>
                    </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>`}
      </div>
    </section>`;
}

function absensiSummaryHtml(summary: { H: number; I: number; S: number; A: number; total: number; recorded: number }): string {
  return `
    <span class="mini-stat mini-h"><strong>${summary.H}</strong> Hadir</span>
    <span class="mini-stat mini-i"><strong>${summary.I}</strong> Izin</span>
    <span class="mini-stat mini-s"><strong>${summary.S}</strong> Sakit</span>
    <span class="mini-stat mini-a"><strong>${summary.A}</strong> Alpha</span>
    <span class="mini-stat mini-total"><strong>${summary.recorded}/${summary.total}</strong> Terisi</span>`;
}

function bindPageEvents(): void {
  if (state.page === 'dashboard') bindDashboard();
  if (state.page === 'absensi') bindAbsensi();
  if (state.page === 'siswa') bindSiswa();
  if (state.page === 'kelas') bindKelas();
  if (state.page === 'rekap') bindRekap();
  if (state.page === 'pengaturan') bindPengaturan();
}

/* =========================
   PAGE: ABSENSI (bind)
========================= */
function bindAbsensi(): void {
  const dateInput = document.getElementById('absenDate') as HTMLInputElement | null;
  const kelasSelect = document.getElementById('absenKelas') as HTMLSelectElement | null;

  dateInput?.addEventListener('change', async () => {
    state.attendanceDate = dateInput.value || todayStr();
    await loadPageData();
  });
  kelasSelect?.addEventListener('change', async () => {
    state.attendanceClass = kelasSelect.value;
    // no need to refetch, just re-render
    const content = document.getElementById('pageContent');
    if (content) { content.innerHTML = renderPage(); bindPageEvents(); }
  });

  document.querySelectorAll<HTMLButtonElement>('[data-bulk]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const status = btn.getAttribute('data-bulk') as AttendanceStatus;
      const students = filteredStudentsForAttendance();
      if (students.length === 0) return;
      btn.disabled = true;
      try {
        const rows = students.map((s) => ({
          student_id: s.id,
          class_id: s.class_id,
          date: state.attendanceDate,
          status,
          note: recordFor(s.id, state.attendanceDate)?.note || '',
          recorded_by: state.user?.id || null,
        }));
        await bulkUpsertAttendance(rows);
        await logAudit({ action: 'bulk_attendance', entity: 'attendance', detail: { date: state.attendanceDate, status, count: rows.length, class: state.attendanceClass } });
        showToast(`Semua siswa ditandai "${STATUS_LABEL[status]}".`, 'success');
        await loadPageData();
      } catch (e) {
        showToast('Gagal menyimpan: ' + (e as Error).message, 'error');
        btn.disabled = false;
      }
    });
  });

  document.querySelectorAll<HTMLDivElement>('.status-group').forEach((group) => {
    group.addEventListener('click', async (e) => {
      const target = (e.target as HTMLElement).closest<HTMLButtonElement>('.status-btn');
      if (!target) return;
      const studentId = group.getAttribute('data-student-id')!;
      const classId = group.getAttribute('data-class-id')!;
      const status = target.getAttribute('data-status') as AttendanceStatus;
      // optimistic UI
      group.querySelectorAll('.status-btn').forEach((b) => b.classList.remove('active'));
      target.classList.add('active');
      try {
        await upsertAttendance({
          student_id: studentId,
          class_id: classId,
          date: state.attendanceDate,
          status,
          note: recordFor(studentId, state.attendanceDate)?.note || '',
          recorded_by: state.user?.id || null,
        });
        // update local state
        const existing = state.attendanceRecords.find((r) => r.student_id === studentId && r.date === state.attendanceDate);
        if (existing) { existing.status = status; }
        else {
          state.attendanceRecords.push({
            id: 'tmp', student_id: studentId, class_id: classId, date: state.attendanceDate,
            status, note: '', recorded_by: state.user?.id || null, updated_at: new Date().toISOString(),
          });
        }
        refreshAbsensiSummary();
      } catch (e) {
        showToast('Gagal menyimpan: ' + (e as Error).message, 'error');
        await loadPageData();
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-note-student]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const studentId = btn.getAttribute('data-note-student')!;
      const classId = btn.getAttribute('data-note-class')!;
      const student = state.students.find((s) => s.id === studentId);
      const existing = recordFor(studentId, state.attendanceDate);
      const note = prompt(`Catatan untuk ${student?.nama || 'siswa'} (${formatDateLong(state.attendanceDate)}):`, existing?.note || '');
      if (note === null) return;
      try {
        await upsertAttendance({
          student_id: studentId,
          class_id: classId,
          date: state.attendanceDate,
          status: existing?.status || 'H',
          note: note.trim(),
          recorded_by: state.user?.id || null,
        });
        showToast('Catatan disimpan.', 'success');
        await loadPageData();
      } catch (e) {
        showToast('Gagal menyimpan catatan: ' + (e as Error).message, 'error');
      }
    });
  });

  document.getElementById('goSiswaFromAbsensi')?.addEventListener('click', () => navigate('siswa'));

  document.getElementById('btnNotifyAbsensi')?.addEventListener('click', () => {
    openNotifyModal();
  });
}

function refreshAbsensiSummary(): void {
  const students = filteredStudentsForAttendance();
  const ids = new Set(students.map((s) => s.id));
  const summary = summaryFrom(state.attendanceRecords.filter((r) => r.date === state.attendanceDate), ids);
  const el = document.getElementById('absensiSummary');
  if (el) el.innerHTML = absensiSummaryHtml(summary);
}

function openNotifyModal(): void {
  const students = filteredStudentsForAttendance();
  const absent = students.map((s) => ({ s, r: recordFor(s.id, state.attendanceDate) }))
    .filter((x) => x.r && x.r.status !== 'H');

  if (absent.length === 0) {
    showToast('Tidak ada siswa yang perlu dinotifikasi (semua hadir / belum absen).', 'info');
    return;
  }

  const modal = document.createElement('div');
  modal.className = 'modal open';
  modal.innerHTML = `
    <div class="modal-backdrop" id="modalBackdrop"></div>
    <div class="modal-card">
      <div class="modal-head">
        <div>
          <h3 class="modal-title">Notifikasi Orang Tua</h3>
          <p class="modal-sub">Kirim pesan WhatsApp untuk siswa yang tidak hadir (${formatDateLong(state.attendanceDate)})</p>
        </div>
        <button class="btn-icon" id="modalClose" aria-label="Tutup">${iconClose()}</button>
      </div>
      <div class="modal-body">
        ${absent.map(({ s, r }) => {
          const status = r ? STATUS_LABEL[r.status] : '-';
          const msg = encodeURIComponent(
            `Yth. Orang Tua/Wali ${s.nama}, kami informasikan bahwa pada ${formatDateLong(state.attendanceDate)} siswa atas nama ${s.nama} (${classNameById(s.class_id)}) tercatat: ${status}.${r?.note ? ' Catatan: ' + r.note : ''} - ${state.settings?.school_name || 'Sekolah'}`
          );
          const phone = (s.parent_phone || '').replace(/[^0-9]/g, '');
          const waLink = phone ? `https://wa.me/${phone.startsWith('0') ? '62' + phone.slice(1) : phone}?text=${msg}` : `https://wa.me/?text=${msg}`;
          return `
            <div class="notify-row">
              <div class="notify-info">
                <div class="notify-name">${esc(s.nama)} <span class="class-badge">${esc(classNameById(s.class_id))}</span></div>
                <div class="notify-meta">${r ? `<span class="status-pill ${STATUS_COLOR[r.status]}">${STATUS_LABEL[r.status]}</span>` : ''} ${s.parent_phone ? esc(s.parent_phone) : '<span class="muted">No. HP belum diisi</span>'}</div>
              </div>
              <a class="btn btn-wa" href="${waLink}" target="_blank" rel="noopener">${iconWhatsApp()} Kirim WA</a>
            </div>`;
        }).join('')}
      </div>
    </div>`;
  document.body.appendChild(modal);
  const close = () => modal.remove();
  modal.querySelector('#modalBackdrop')?.addEventListener('click', close);
  modal.querySelector('#modalClose')?.addEventListener('click', close);
}

/* =========================
   PAGE: SISWA
========================= */
function renderSiswa(): string {
  const editing = state.editingStudentId ? state.students.find((s) => s.id === state.editingStudentId) : null;
  const q = state.studentSearch.toLowerCase().trim();
  let list = [...state.students].sort((a, b) => classNameById(a.class_id).localeCompare(classNameById(b.class_id)) || a.nama.localeCompare(b.nama));
  if (state.studentFilterClass !== 'all') list = list.filter((s) => s.class_id === state.studentFilterClass);
  if (q) list = list.filter((s) => `${s.nama} ${s.nis} ${classNameById(s.class_id)}`.toLowerCase().includes(q));

  return `
    <section class="siswa-layout">
      <div class="panel">
        <div class="panel-head">
          <div>
            <h2 class="panel-title">${editing ? 'Edit Siswa' : 'Tambah Siswa'}</h2>
            <p class="panel-sub">${editing ? 'Perbarui data siswa yang dipilih' : 'Masukkan data siswa baru'}</p>
          </div>
        </div>
        <div class="panel-body">
          <form id="studentForm" class="form">
            <input type="hidden" id="studentId" value="${editing ? esc(editing.id) : ''}" />
            <label class="field">
              <span class="field-label">NIS <span class="req">*</span></span>
              <input type="text" class="input" id="nis" placeholder="Nomor Induk Siswa" required value="${editing ? esc(editing.nis) : ''}" />
            </label>
            <label class="field">
              <span class="field-label">Nama Lengkap <span class="req">*</span></span>
              <input type="text" class="input" id="nama" placeholder="Nama lengkap siswa" required value="${editing ? esc(editing.nama) : ''}" />
            </label>
            <label class="field">
              <span class="field-label">Kelas <span class="req">*</span></span>
              <select class="input" id="kelas" required>
                <option value="">Pilih kelas...</option>
                ${state.classes.map((k) => `<option value="${k.id}" ${editing?.class_id === k.id ? 'selected' : ''}>${esc(k.name)}</option>`).join('')}
              </select>
            </label>
            <div class="field-row">
              <label class="field">
                <span class="field-label">Jenis Kelamin</span>
                <select class="input" id="gender">
                  <option value="L" ${editing?.gender !== 'P' ? 'selected' : ''}>Laki-laki</option>
                  <option value="P" ${editing?.gender === 'P' ? 'selected' : ''}>Perempuan</option>
                </select>
              </label>
              <label class="field">
                <span class="field-label">Status</span>
                <select class="input" id="isActive">
                  <option value="true" ${editing?.is_active !== false ? 'selected' : ''}>Aktif</option>
                  <option value="false" ${editing?.is_active === false ? 'selected' : ''}>Nonaktif</option>
                </select>
              </label>
            </div>
            <label class="field">
              <span class="field-label">No. HP Orang Tua (WhatsApp)</span>
              <input type="text" class="input" id="parentPhone" placeholder="Contoh: 08xxxxxxxxxx" value="${editing ? esc(editing.parent_phone || '') : ''}" />
            </label>
            <div class="form-actions">
              ${editing ? '<button type="button" class="btn btn-ghost" id="cancelEditStudent">Batal</button>' : ''}
              <button type="submit" class="btn btn-primary" id="saveStudentBtn">${editing ? 'Simpan Perubahan' : 'Tambah Siswa'}</button>
            </div>
          </form>
          ${state.classes.length === 0 ? '<p class="form-hint warn">Belum ada kelas. <button class="link-btn" id="goKelasFromSiswa">Buat kelas dulu</button>.</p>' : ''}
        </div>
      </div>

      <div class="panel siswa-list-panel">
        <div class="panel-head">
          <div>
            <h2 class="panel-title">Daftar Siswa</h2>
            <p class="panel-sub">Total ${state.students.length} siswa (${state.students.filter(s=>s.is_active).length} aktif)</p>
          </div>
          <div class="head-actions">
            <button class="btn btn-ghost btn-sm" id="btnExportStudents" title="Ekspor CSV">${iconDownload()} <span class="btn-hide-mobile">Ekspor</span></button>
            <button class="btn btn-ghost btn-sm" id="btnImportStudents" title="Impor CSV">${iconUpload()} <span class="btn-hide-mobile">Impor CSV</span></button>
            <input type="file" id="importFile" accept=".csv,text/csv" style="display:none" />
          </div>
        </div>
        <div class="panel-body">
          <div class="filter-bar">
            <input type="text" class="input input-search" id="searchSiswa" placeholder="Cari nama / NIS..." value="${esc(state.studentSearch)}" />
            <select class="input filter-select" id="filterClassSiswa">
              <option value="all" ${state.studentFilterClass === 'all' ? 'selected' : ''}>Semua Kelas</option>
              ${state.classes.map((k) => `<option value="${k.id}" ${state.studentFilterClass === k.id ? 'selected' : ''}>${esc(k.name)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="panel-body no-pad">
          ${list.length === 0 ? `
            <div class="empty-state">
              <div class="empty-icon">${iconUsers()}</div>
              <p class="empty-title">${state.students.length === 0 ? 'Belum ada data siswa' : 'Tidak ada hasil'}</p>
              <p class="empty-desc">${state.students.length === 0 ? 'Gunakan formulir untuk menambahkan siswa.' : 'Coba ubah kata kunci atau filter.'}</p>
            </div>` : `
            <div class="table-wrap">
              <table class="table">
                <thead>
                  <tr>
                    <th class="col-no">No</th>
                    <th>NIS</th>
                    <th>Nama Siswa</th>
                    <th>Kelas</th>
                    <th>L/P</th>
                    <th>Status</th>
                    <th class="col-actions">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  ${list.map((s, idx) => `
                    <tr>
                      <td class="col-no">${idx + 1}</td>
                      <td class="mono">${esc(s.nis)}</td>
                      <td class="name-cell">${esc(s.nama)}${s.parent_phone ? `<div class="subtle">${esc(s.parent_phone)}</div>` : ''}</td>
                      <td><span class="class-badge">${esc(classNameById(s.class_id))}</span></td>
                      <td>${s.gender}</td>
                      <td>${s.is_active ? '<span class="badge-active">Aktif</span>' : '<span class="badge-muted">Nonaktif</span>'}</td>
                      <td class="col-actions">
                        <div class="action-group">
                          <button class="btn-icon" data-edit-student="${s.id}" title="Edit" aria-label="Edit">${iconEdit()}</button>
                          <button class="btn-icon btn-icon-danger" data-delete-student="${s.id}" data-name="${esc(s.nama)}" title="Hapus" aria-label="Hapus">${iconTrash()}</button>
                        </div>
                      </td>
                    </tr>`).join('')}
                </tbody>
              </table>
            </div>`}
        </div>
      </div>
    </section>`;
}

function bindSiswa(): void {
  const form = document.getElementById('studentForm') as HTMLFormElement | null;
  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = (document.getElementById('studentId') as HTMLInputElement).value.trim();
    const nis = (document.getElementById('nis') as HTMLInputElement).value.trim();
    const nama = (document.getElementById('nama') as HTMLInputElement).value.trim();
    const class_id = (document.getElementById('kelas') as HTMLSelectElement).value;
    const gender = (document.getElementById('gender') as HTMLSelectElement).value as 'L' | 'P';
    const is_active = (document.getElementById('isActive') as HTMLSelectElement).value === 'true';
    const parent_phone = (document.getElementById('parentPhone') as HTMLInputElement).value.trim();
    const btn = document.getElementById('saveStudentBtn') as HTMLButtonElement;

    if (!nis || !nama || !class_id) { showToast('NIS, nama, dan kelas wajib diisi.', 'error'); return; }
    const dup = state.students.find((s) => s.nis.toLowerCase() === nis.toLowerCase() && s.id !== id);
    if (dup) { showToast('NIS sudah terdaftar.', 'error'); return; }

    btn.disabled = true; btn.textContent = 'Menyimpan...';
    try {
      if (id) {
        await updateStudent(id, { nis, nama, class_id, gender, parent_phone, is_active });
        await logAudit({ action: 'update', entity: 'student', entity_id: id, detail: { nis, nama } });
        showToast('Data siswa diperbarui.', 'success');
        state.editingStudentId = null;
      } else {
        const created = await createStudent({ nis, nama, class_id, gender, parent_phone, is_active });
        await logAudit({ action: 'create', entity: 'student', entity_id: created.id, detail: { nis, nama } });
        showToast('Siswa berhasil ditambahkan.', 'success');
      }
      await loadPageData();
    } catch (err) {
      showToast('Gagal menyimpan: ' + (err as Error).message, 'error');
      btn.disabled = false; btn.textContent = id ? 'Simpan Perubahan' : 'Tambah Siswa';
    }
  });

  document.getElementById('cancelEditStudent')?.addEventListener('click', () => {
    state.editingStudentId = null;
    const content = document.getElementById('pageContent');
    if (content) { content.innerHTML = renderPage(); bindPageEvents(); }
  });

  document.querySelectorAll<HTMLButtonElement>('[data-edit-student]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.editingStudentId = btn.getAttribute('data-edit-student');
      const content = document.getElementById('pageContent');
      if (content) { content.innerHTML = renderPage(); bindPageEvents(); }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-delete-student]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-delete-student')!;
      const name = btn.getAttribute('data-name') || 'siswa ini';
      if (!confirm(`Hapus data "${name}"? Riwayat absensi juga akan dihapus.`)) return;
      try {
        await deleteStudent(id);
        await logAudit({ action: 'delete', entity: 'student', entity_id: id, detail: { nama: name } });
        if (state.editingStudentId === id) state.editingStudentId = null;
        showToast('Data siswa dihapus.', 'success');
        await loadPageData();
      } catch (err) {
        showToast('Gagal menghapus: ' + (err as Error).message, 'error');
      }
    });
  });

  const search = document.getElementById('searchSiswa') as HTMLInputElement | null;
  search?.addEventListener('input', () => {
    state.studentSearch = search.value;
    const content = document.getElementById('pageContent');
    if (content) { content.innerHTML = renderPage(); bindPageEvents(); }
    const s2 = document.getElementById('searchSiswa') as HTMLInputElement | null;
    if (s2) { s2.focus(); s2.selectionStart = s2.selectionEnd = s2.value.length; }
  });

  document.getElementById('filterClassSiswa')?.addEventListener('change', (e) => {
    state.studentFilterClass = (e.target as HTMLSelectElement).value;
    const content = document.getElementById('pageContent');
    if (content) { content.innerHTML = renderPage(); bindPageEvents(); }
  });

  document.getElementById('goKelasFromSiswa')?.addEventListener('click', () => navigate('kelas'));

  document.getElementById('btnExportStudents')?.addEventListener('click', () => {
    const rows = [['NIS', 'Nama', 'Kelas', 'Gender', 'No HP Ortu', 'Status']];
    for (const s of state.students) {
      rows.push([s.nis, s.nama, classNameById(s.class_id), s.gender, s.parent_phone || '', s.is_active ? 'Aktif' : 'Nonaktif']);
    }
    downloadFile(`data-siswa-${todayStr()}.csv`, toCsv(rows));
    showToast('Data siswa diekspor.', 'success');
  });

  document.getElementById('btnImportStudents')?.addEventListener('click', () => {
    document.getElementById('importFile')?.click();
  });

  document.getElementById('importFile')?.addEventListener('change', async (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (lines.length < 2) { showToast('File CSV kosong atau tidak valid.', 'error'); return; }
      // expected: NIS,Nama,Kelas,Gender,NoHP
      const header = lines[0].toLowerCase();
      const hasHeader = header.includes('nis') || header.includes('nama');
      const dataLines = hasHeader ? lines.slice(1) : lines;
      const rows: { nis: string; nama: string; class_id: string; gender: 'L' | 'P'; parent_phone: string }[] = [];
      const errors: string[] = [];
      for (const line of dataLines) {
        const cols = parseCsvLine(line);
        const [nis, nama, kelasName, genderRaw, phone] = cols.map((c) => c.trim());
        if (!nis || !nama || !kelasName) { errors.push(`Baris tidak lengkap: ${line}`); continue; }
        const cls = state.classes.find((c) => c.name.toLowerCase() === kelasName.toLowerCase());
        if (!cls) { errors.push(`Kelas tidak ditemukan: ${kelasName}`); continue; }
        if (state.students.find((s) => s.nis.toLowerCase() === nis.toLowerCase())) continue; // skip dup
        rows.push({ nis, nama, class_id: cls.id, gender: (genderRaw || 'L').toUpperCase() === 'P' ? 'P' : 'L', parent_phone: phone || '' });
      }
      if (rows.length === 0) { showToast('Tidak ada data baru untuk diimpor. ' + (errors[0] || ''), 'error'); return; }
      const res = await importStudents(rows);
      if (res.error) { showToast('Gagal impor: ' + res.error, 'error'); return; }
      await logAudit({ action: 'import', entity: 'student', detail: { count: res.inserted } });
      showToast(`Berhasil impor ${res.inserted} siswa.${errors.length ? ` (${errors.length} baris dilewati)` : ''}`, 'success');
      await loadPageData();
    } catch (err) {
      showToast('Gagal membaca file: ' + (err as Error).message, 'error');
    } finally {
      (e.target as HTMLInputElement).value = '';
    }
  });
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') { inQ = false; }
      else cur += ch;
    } else {
      if (ch === '"') inQ = true;
      else if (ch === ',') { out.push(cur); cur = ''; }
      else cur += ch;
    }
  }
  out.push(cur);
  return out;
}

/* =========================
   PAGE: KELAS
========================= */
function renderKelas(): string {
  const editing = state.editingClassId ? state.classes.find((c) => c.id === state.editingClassId) : null;
  return `
    <section class="siswa-layout">
      <div class="panel">
        <div class="panel-head">
          <div>
            <h2 class="panel-title">${editing ? 'Edit Kelas' : 'Tambah Kelas'}</h2>
            <p class="panel-sub">${editing ? 'Perbarui data kelas' : 'Buat kelas/rombongan belajar baru'}</p>
          </div>
        </div>
        <div class="panel-body">
          <form id="classForm" class="form">
            <input type="hidden" id="classId" value="${editing ? esc(editing.id) : ''}" />
            <label class="field">
              <span class="field-label">Nama Kelas <span class="req">*</span></span>
              <input type="text" class="input" id="className" placeholder="Contoh: X-A" required value="${editing ? esc(editing.name) : ''}" />
            </label>
            <label class="field">
              <span class="field-label">Wali Kelas</span>
              <input type="text" class="input" id="homeroom" placeholder="Nama wali kelas (opsional)" value="${editing ? esc(editing.homeroom_teacher) : ''}" />
            </label>
            <div class="form-actions">
              ${editing ? '<button type="button" class="btn btn-ghost" id="cancelEditClass">Batal</button>' : ''}
              <button type="submit" class="btn btn-primary" id="saveClassBtn">${editing ? 'Simpan Perubahan' : 'Tambah Kelas'}</button>
            </div>
          </form>
        </div>
      </div>

      <div class="panel siswa-list-panel">
        <div class="panel-head">
          <div>
            <h2 class="panel-title">Daftar Kelas</h2>
            <p class="panel-sub">Total ${state.classes.length} kelas</p>
          </div>
        </div>
        <div class="panel-body no-pad">
          ${state.classes.length === 0 ? `
            <div class="empty-state">
              <div class="empty-icon">${iconClass()}</div>
              <p class="empty-title">Belum ada kelas</p>
              <p class="empty-desc">Tambahkan kelas sebelum mengisi data siswa.</p>
            </div>` : `
            <div class="table-wrap">
              <table class="table">
                <thead><tr><th class="col-no">No</th><th>Nama Kelas</th><th>Wali Kelas</th><th>Jumlah Siswa</th><th class="col-actions">Aksi</th></tr></thead>
                <tbody>
                  ${state.classes.map((k, idx) => {
                    const count = state.students.filter((s) => s.class_id === k.id && s.is_active).length;
                    return `
                      <tr>
                        <td class="col-no">${idx + 1}</td>
                        <td class="name-cell"><span class="class-badge">${esc(k.name)}</span></td>
                        <td>${esc(k.homeroom_teacher) || '<span class="muted">-</span>'}</td>
                        <td>${count} siswa</td>
                        <td class="col-actions">
                          <div class="action-group">
                            <button class="btn-icon" data-edit-class="${k.id}" title="Edit">${iconEdit()}</button>
                            <button class="btn-icon btn-icon-danger" data-delete-class="${k.id}" data-name="${esc(k.name)}" title="Hapus">${iconTrash()}</button>
                          </div>
                        </td>
                      </tr>`;
                  }).join('')}
                </tbody>
              </table>
            </div>`}
        </div>
      </div>
    </section>`;
}

function bindKelas(): void {
  const form = document.getElementById('classForm') as HTMLFormElement | null;
  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = (document.getElementById('classId') as HTMLInputElement).value.trim();
    const name = (document.getElementById('className') as HTMLInputElement).value.trim().toUpperCase();
    const homeroom_teacher = (document.getElementById('homeroom') as HTMLInputElement).value.trim();
    const btn = document.getElementById('saveClassBtn') as HTMLButtonElement;
    if (!name) { showToast('Nama kelas wajib diisi.', 'error'); return; }
    const dup = state.classes.find((c) => c.name.toLowerCase() === name.toLowerCase() && c.id !== id);
    if (dup) { showToast('Nama kelas sudah ada.', 'error'); return; }
    btn.disabled = true; btn.textContent = 'Menyimpan...';
    try {
      if (id) {
        await updateClass(id, { name, homeroom_teacher });
        await logAudit({ action: 'update', entity: 'class', entity_id: id, detail: { name } });
        showToast('Kelas diperbarui.', 'success');
        state.editingClassId = null;
      } else {
        const created = await createClass({ name, homeroom_teacher });
        await logAudit({ action: 'create', entity: 'class', entity_id: created.id, detail: { name } });
        showToast('Kelas ditambahkan.', 'success');
      }
      await loadPageData();
    } catch (err) {
      showToast('Gagal menyimpan: ' + (err as Error).message, 'error');
      btn.disabled = false; btn.textContent = id ? 'Simpan Perubahan' : 'Tambah Kelas';
    }
  });

  document.getElementById('cancelEditClass')?.addEventListener('click', () => {
    state.editingClassId = null;
    const content = document.getElementById('pageContent');
    if (content) { content.innerHTML = renderPage(); bindPageEvents(); }
  });

  document.querySelectorAll<HTMLButtonElement>('[data-edit-class]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.editingClassId = btn.getAttribute('data-edit-class');
      const content = document.getElementById('pageContent');
      if (content) { content.innerHTML = renderPage(); bindPageEvents(); }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-delete-class]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-delete-class')!;
      const name = btn.getAttribute('data-name') || 'kelas ini';
      const count = state.students.filter((s) => s.class_id === id).length;
      if (count > 0) { showToast(`Kelas tidak bisa dihapus karena masih memiliki ${count} siswa.`, 'error'); return; }
      if (!confirm(`Hapus kelas "${name}"?`)) return;
      try {
        await deleteClass(id);
        await logAudit({ action: 'delete', entity: 'class', entity_id: id, detail: { name } });
        if (state.editingClassId === id) state.editingClassId = null;
        showToast('Kelas dihapus.', 'success');
        await loadPageData();
      } catch (err) {
        showToast('Gagal menghapus: ' + (err as Error).message, 'error');
      }
    });
  });
}

/* =========================
   PAGE: REKAP
========================= */
function renderRekap(): string {
  const students = filteredStudentsForRekap();
  const rows = students.map((s) => {
    const recs = state.rekapRecords.filter((r) => r.student_id === s.id);
    const c = { H: 0, I: 0, S: 0, A: 0 };
    for (const r of recs) if (r.status in c) c[r.status]++;
    const total = c.H + c.I + c.S + c.A;
    const pct = total === 0 ? 0 : Math.round((c.H / total) * 100);
    return { s, ...c, total, pct };
  });
  const totalH = rows.reduce((a, r) => a + r.H, 0);
  const totalI = rows.reduce((a, r) => a + r.I, 0);
  const totalS = rows.reduce((a, r) => a + r.S, 0);
  const totalA = rows.reduce((a, r) => a + r.A, 0);

  return `
    <section class="panel">
      <div class="panel-head absensi-head">
        <div>
          <h2 class="panel-title">Rekap Bulanan</h2>
          <p class="panel-sub">Periode ${formatMonth(state.rekapMonth)}</p>
        </div>
        <div class="absensi-controls">
          <label class="field field-inline">
            <span class="field-label">Bulan</span>
            <input type="month" class="input" id="rekapMonth" value="${state.rekapMonth}" />
          </label>
          <label class="field field-inline">
            <span class="field-label">Kelas</span>
            <select class="input" id="rekapKelas">
              <option value="all" ${state.rekapClass === 'all' ? 'selected' : ''}>Semua Kelas</option>
              ${state.classes.map((k) => `<option value="${k.id}" ${state.rekapClass === k.id ? 'selected' : ''}>${esc(k.name)}</option>`).join('')}
            </select>
          </label>
          <button class="btn btn-ghost" id="btnExportRekap" title="Ekspor CSV">${iconDownload()} <span class="btn-hide-mobile">CSV</span></button>
          <button class="btn btn-ghost" id="printRekap" title="Cetak rekap">${iconPrint()} <span class="btn-hide-mobile">Cetak</span></button>
        </div>
      </div>

      <div class="panel-body">
        <div class="rekap-totals">
          <div class="rekap-total-card rtk-h"><span class="rtk-label">Total Hadir</span><span class="rtk-value">${totalH}</span></div>
          <div class="rekap-total-card rtk-i"><span class="rtk-label">Total Izin</span><span class="rtk-value">${totalI}</span></div>
          <div class="rekap-total-card rtk-s"><span class="rtk-label">Total Sakit</span><span class="rtk-value">${totalS}</span></div>
          <div class="rekap-total-card rtk-a"><span class="rtk-label">Total Alpha</span><span class="rtk-value">${totalA}</span></div>
        </div>
      </div>

      <div class="panel-body no-pad" id="rekapPrintArea">
        <div class="print-header">
          <h2>Rekap Kehadiran Siswa</h2>
          <p>${esc(state.settings?.school_name || 'Sekolah')} · Periode: ${formatMonth(state.rekapMonth)} ${state.rekapClass !== 'all' ? `· Kelas: ${esc(classNameById(state.rekapClass))}` : '· Semua Kelas'}</p>
        </div>
        ${rows.length === 0 ? `
          <div class="empty-state">
            <div class="empty-icon">${iconChart()}</div>
            <p class="empty-title">Tidak ada data</p>
            <p class="empty-desc">Belum ada siswa untuk filter yang dipilih.</p>
          </div>` : `
          <div class="table-wrap">
            <table class="table table-rekap">
              <thead>
                <tr>
                  <th class="col-no">No</th>
                  <th>NIS</th>
                  <th>Nama Siswa</th>
                  <th>Kelas</th>
                  <th class="col-num">H</th>
                  <th class="col-num">I</th>
                  <th class="col-num">S</th>
                  <th class="col-num">A</th>
                  <th class="col-num">Total</th>
                  <th class="col-pct">Kehadiran</th>
                </tr>
              </thead>
              <tbody>
                ${rows.map((r, idx) => `
                  <tr>
                    <td class="col-no">${idx + 1}</td>
                    <td class="mono">${esc(r.s.nis)}</td>
                    <td class="name-cell">${esc(r.s.nama)}</td>
                    <td><span class="class-badge">${esc(classNameById(r.s.class_id))}</span></td>
                    <td class="col-num num-h">${r.H}</td>
                    <td class="col-num num-i">${r.I}</td>
                    <td class="col-num num-s">${r.S}</td>
                    <td class="col-num num-a">${r.A}</td>
                    <td class="col-num">${r.total}</td>
                    <td class="col-pct">
                      <div class="pct-cell">
                        <div class="pct-bar"><div class="pct-fill" style="width:${r.pct}%"></div></div>
                        <span class="pct-text">${r.pct}%</span>
                      </div>
                    </td>
                  </tr>`).join('')}
              </tbody>
            </table>
          </div>`}
      </div>
    </section>`;
}

function bindRekap(): void {
  document.getElementById('rekapMonth')?.addEventListener('change', async (e) => {
    state.rekapMonth = (e.target as HTMLInputElement).value || todayStr().slice(0, 7);
    await loadPageData();
  });
  document.getElementById('rekapKelas')?.addEventListener('change', async (e) => {
    state.rekapClass = (e.target as HTMLSelectElement).value;
    await loadPageData();
  });
  document.getElementById('printRekap')?.addEventListener('click', () => window.print());
  document.getElementById('btnExportRekap')?.addEventListener('click', () => {
    const students = filteredStudentsForRekap();
    const rows = [['NIS', 'Nama', 'Kelas', 'Hadir', 'Izin', 'Sakit', 'Alpha', 'Total', 'Persen Hadir']];
    for (const s of students) {
      const recs = state.rekapRecords.filter((r) => r.student_id === s.id);
      const c = { H: 0, I: 0, S: 0, A: 0 };
      for (const r of recs) if (r.status in c) c[r.status]++;
      const total = c.H + c.I + c.S + c.A;
      const pct = total === 0 ? 0 : Math.round((c.H / total) * 100);
      rows.push([s.nis, s.nama, classNameById(s.class_id), String(c.H), String(c.I), String(c.S), String(c.A), String(total), pct + '%']);
    }
    downloadFile(`rekap-${state.rekapMonth}.csv`, toCsv(rows));
    showToast('Rekap diekspor ke CSV.', 'success');
  });
}

/* =========================
   PAGE: PENGATURAN
========================= */
function renderPengaturan(): string {
  const s = state.settings;
  const isAdmin = state.user?.role === 'admin';
  return `
    <section class="settings-layout">
      <div class="panel">
        <div class="panel-head">
          <div>
            <h2 class="panel-title">Profil Sekolah</h2>
            <p class="panel-sub">Informasi ini ditampilkan pada kop laporan</p>
          </div>
        </div>
        <div class="panel-body">
          <form id="settingsForm" class="form">
            <label class="field">
              <span class="field-label">Nama Sekolah</span>
              <input type="text" class="input" id="schoolName" value="${esc(s?.school_name || '')}" placeholder="Nama sekolah" ${!isAdmin ? 'disabled' : ''} />
            </label>
            <label class="field">
              <span class="field-label">Tahun Ajaran</span>
              <input type="text" class="input" id="academicYear" value="${esc(s?.academic_year || '')}" placeholder="Contoh: 2025/2026" ${!isAdmin ? 'disabled' : ''} />
            </label>
            <label class="field">
              <span class="field-label">Semester</span>
              <select class="input" id="semester" ${!isAdmin ? 'disabled' : ''}>
                <option value="Ganjil" ${s?.semester === 'Ganjil' ? 'selected' : ''}>Ganjil</option>
                <option value="Genap" ${s?.semester === 'Genap' ? 'selected' : ''}>Genap</option>
              </select>
            </label>
            ${isAdmin ? `
            <div class="form-actions">
              <button type="submit" class="btn btn-primary" id="saveSettingsBtn">Simpan Pengaturan</button>
            </div>` : `<p class="form-hint">Hanya admin yang dapat mengubah pengaturan.</p>`}
          </form>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <div>
            <h2 class="panel-title">Akun Saya</h2>
            <p class="panel-sub">Informasi akun yang sedang masuk</p>
          </div>
        </div>
        <div class="panel-body">
          <div class="account-info">
            <div class="account-row"><span class="account-label">Nama</span><span class="account-value">${esc(state.user?.full_name || '-')}</span></div>
            <div class="account-row"><span class="account-label">Email</span><span class="account-value">${esc(state.user?.email || '-')}</span></div>
            <div class="account-row"><span class="account-label">Peran</span><span class="account-value"><span class="role-badge">${esc(roleLabel(state.user?.role || 'guru'))}</span></span></div>
          </div>
          <div class="account-note">
            <p><strong>Catatan peran:</strong> Admin dapat mengelola pengaturan & melihat log. Guru dapat mengelola siswa, kelas, dan absensi. Untuk mengubah peran, admin dapat memperbarui kolom <code>role</code> pada tabel <code>profiles</code> di Supabase.</p>
          </div>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <div>
            <h2 class="panel-title">Panduan & Koneksi</h2>
            <p class="panel-sub">Status integrasi backend</p>
          </div>
        </div>
        <div class="panel-body">
          <div class="connection-card">
            <div class="connection-row">
              <span class="connection-label">Database</span>
              <span class="conn-status conn-ok"><span class="conn-dot"></span>Supabase terhubung</span>
            </div>
            <div class="connection-row">
              <span class="connection-label">Sinkronisasi</span>
              <span class="connection-value">Real-time via database (multi-perangkat)</span>
            </div>
            <div class="connection-row">
              <span class="connection-label">Penyimpanan</span>
              <span class="connection-value">PostgreSQL (Supabase) + RLS aktif</span>
            </div>
            <div class="connection-row">
              <span class="connection-label">Fitur</span>
              <span class="connection-value">Auth, CRUD siswa/kelas, absensi, rekap, ekspor CSV, cetak, notifikasi WA, audit log</span>
            </div>
          </div>
        </div>
      </div>

      ${isAdmin ? `
      <div class="panel panel-full">
        <div class="panel-head">
          <div>
            <h2 class="panel-title">Log Aktivitas</h2>
            <p class="panel-sub">Riwayat tindakan pengguna (audit trail)</p>
          </div>
          <button class="btn btn-ghost btn-sm" id="refreshLogs">Muat ulang</button>
        </div>
        <div class="panel-body no-pad">
          ${state.auditLogs.length === 0 ? `
            <div class="empty-state"><p class="empty-title">Belum ada log aktivitas</p><p class="empty-desc">Aktivitas akan tercatat saat pengguna mengelola data.</p></div>
          ` : `
            <div class="table-wrap">
              <table class="table">
                <thead><tr><th>Waktu</th><th>Pengguna</th><th>Aksi</th><th>Entitas</th><th>Detail</th></tr></thead>
                <tbody>
                  ${state.auditLogs.map((l) => `
                    <tr>
                      <td class="mono">${esc(formatDateTime(l.created_at))}</td>
                      <td>${esc(l.user_name || '-')}</td>
                      <td><span class="action-badge">${esc(actionLabel(l.action))}</span></td>
                      <td>${esc(entityLabel(l.entity))}</td>
                      <td class="detail-cell">${esc(summarizeDetail(l.detail))}</td>
                    </tr>`).join('')}
                </tbody>
              </table>
            </div>`}
        </div>
      </div>` : ''}
    </section>`;
}

function bindPengaturan(): void {
  document.getElementById('settingsForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('saveSettingsBtn') as HTMLButtonElement | null;
    if (!btn) return;
    const school_name = (document.getElementById('schoolName') as HTMLInputElement).value.trim();
    const academic_year = (document.getElementById('academicYear') as HTMLInputElement).value.trim();
    const semester = (document.getElementById('semester') as HTMLSelectElement).value;
    if (!school_name) { showToast('Nama sekolah wajib diisi.', 'error'); return; }
    btn.disabled = true; btn.textContent = 'Menyimpan...';
    try {
      await updateSettings({ school_name, academic_year, semester });
      await logAudit({ action: 'update', entity: 'settings', detail: { school_name } });
      showToast('Pengaturan disimpan.', 'success');
      await loadInitialData();
      render();
      await loadPageData();
    } catch (err) {
      showToast('Gagal menyimpan: ' + (err as Error).message, 'error');
      btn.disabled = false; btn.textContent = 'Simpan Pengaturan';
    }
  });

  document.getElementById('refreshLogs')?.addEventListener('click', async () => {
    await loadPageData();
  });
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString('id-ID', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
function actionLabel(a: string): string {
  const map: Record<string, string> = { create: 'Tambah', update: 'Ubah', delete: 'Hapus', import: 'Impor', bulk_attendance: 'Absensi Massal', login: 'Masuk' };
  return map[a] || a;
}
function entityLabel(e: string): string {
  const map: Record<string, string> = { student: 'Siswa', class: 'Kelas', attendance: 'Absensi', settings: 'Pengaturan' };
  return map[e] || e;
}
function summarizeDetail(detail: Record<string, unknown> | null | undefined): string {
  if (!detail) return '-';
  const parts: string[] = [];
  for (const [k, v] of Object.entries(detail)) {
    if (v === undefined || v === null || v === '') continue;
    parts.push(`${k}: ${v}`);
  }
  return parts.join(' · ') || '-';
}

/* =========================
   ICONS
========================= */
function iconHome(): string { return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/></svg>`; }
function iconCalendar(): string { return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/><path d="m9 16 2 2 4-5"/></svg>`; }
function iconUsers(): string { return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>`; }
function iconChart(): string { return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="M18 17V9M13 17V5M8 17v-3"/></svg>`; }
function iconCheck(): string { return `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="m9 11 3 3L22 4"/></svg>`; }
function iconInfo(): string { return `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>`; }
function iconAlert(): string { return `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m15 9-6 6M9 9l6 6"/></svg>`; }
function iconMenu(): string { return `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16M4 12h16M4 18h16"/></svg>`; }
function iconClose(): string { return `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>`; }
function iconEdit(): string { return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`; }
function iconTrash(): string { return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>`; }
function iconPrint(): string { return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 14h12v8H6z"/></svg>`; }
function iconSchool(): string { return `<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 10 12 5 2 10l10 5 10-5Z"/><path d="M6 12v5c0 0 2.5 2 6 2s6-2 6-2v-5"/></svg>`; }
function iconSettings(): string { return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1 1 0 0 0 .2 1.8l.1.1a2 2 0 0 1-2.8 2.8l-.1-.1a1 1 0 0 0-1.8.2 1 1 0 0 0-.2.6V21a2 2 0 0 1-4 0v-.1a1 1 0 0 0-1.8-.2 1 1 0 0 0-1.8-.2l-.1.1a2 2 0 0 1-2.8-2.8l.1-.1a1 1 0 0 0-.2-1.8 1 1 0 0 0-.6-.2H3a2 2 0 0 1 0-4h.1a1 1 0 0 0 .2-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1 1 0 0 0 1.8-.2 1 1 0 0 0 .2-.6V3a2 2 0 0 1 4 0v.1a1 1 0 0 0 1.8.2 1 1 0 0 0 1.8.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1 1 0 0 0 .2 1.8 1 1 0 0 0 .6.2H21a2 2 0 0 1 0 4h-.1a1 1 0 0 0-.5.2Z"/></svg>`; }
function iconClass(): string { return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 22V8l9-5 9 5v14"/><path d="M3 22h18"/><path d="M9 22v-6h6v6"/><path d="M9 12h.01M15 12h.01"/></svg>`; }
function iconDownload(): string { return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5"/><path d="M12 15V3"/></svg>`; }
function iconUpload(): string { return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M17 8l-5-5-5 5"/><path d="M12 3v12"/></svg>`; }
function iconNote(): string { return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8"/></svg>`; }
function iconWhatsApp(): string { return `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17.5 14.3c-.3-.1-1.7-.8-2-.9-.3-.1-.5-.1-.7.1l-.8 1c-.1.2-.3.2-.5.1-.7-.3-1.4-.7-2-1.3-.5-.5-1-1.1-1.3-1.8-.1-.2 0-.4.1-.5l.6-.7.2-.4c.1-.1 0-.3 0-.5l-.9-2.1c-.2-.5-.5-.4-.7-.4h-.6c-.2 0-.5.1-.7.3-.7.6-1 1.5-1 2.4 0 1.4.9 2.8 1.1 3 .1.2 2 3.2 5 4.4.7.3 1.3.5 1.7.6.7.2 1.4.2 1.9.1.6-.1 1.7-.7 1.9-1.4.2-.7.2-1.2.2-1.4-.1-.1-.3-.2-.5-.3zM12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2c-1.5 0-3-.4-4.3-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2z"/></svg>`; }

/* =========================
   BOOT + GLOBAL ERROR GUARD
========================= */
function renderFatal(err: unknown): void {
  const msg = err instanceof Error ? (err.stack || err.message) : String(err);
  const root = document.querySelector<HTMLDivElement>('#app');
  const html = `
    <div style="max-width:860px;margin:24px auto;padding:16px;font-family:system-ui,Segoe UI,Arial,sans-serif;color:#1a2a3a">
      <h2 style="margin:0 0 8px;font-size:20px;color:#b42318">Aplikasi gagal dimuat</h2>
      <p style="margin:0 0 12px;color:#5a6a7a">Terjadi error saat inisialisasi. Detail:</p>
      <pre style="white-space:pre-wrap;background:#fff4f4;border:1px solid #f2caca;padding:12px;border-radius:8px;overflow:auto">${esc(msg)}</pre>
      <p style="margin-top:12px;color:#5a6a7a">Periksa <code>.env</code> (URL/anon key Supabase) lalu muat ulang.</p>
    </div>`;
  if (root) root.innerHTML = html;
  else document.body.innerHTML = html;
}

window.addEventListener('error', (e) => {
  // show fatal overlay only if app hasn't rendered meaningful content
  const root = document.getElementById('app');
  if (root && root.children.length === 0) renderFatal(e.error || e.message);
});
window.addEventListener('unhandledrejection', (e) => {
  const root = document.getElementById('app');
  if (root && root.children.length === 0) renderFatal(e.reason);
});

try {
  void bootstrap().catch(renderFatal);
} catch (e) {
  renderFatal(e);
}
