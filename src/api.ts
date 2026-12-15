import { getSupabase, isSupabaseConfigured } from './supabase';
import type {
  AttendanceRecord,
  AttendanceStatus,
  AuditLog,
  ClassRoom,
  Profile,
  SchoolSettings,
  SessionUser,
  Student,
} from './types';

export { isSupabaseConfigured };

function sb() {
  return getSupabase();
}

function errMsg(e: unknown): string {
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message: string }).message);
  return 'Terjadi kesalahan.';
}

// ---------- Auth ----------
export async function getSessionUser(): Promise<SessionUser | null> {
  const { data } = await sb().auth.getSession();
  const user = data.session?.user;
  if (!user) return null;
  const profile = await getProfile(user.id);
  return {
    id: user.id,
    email: user.email || '',
    full_name: profile?.full_name || (user.user_metadata?.full_name as string) || '',
    role: profile?.role || 'guru',
  };
}

export function onAuthChange(cb: () => void) {
  const { data } = sb().auth.onAuthStateChange(() => cb());
  return () => data.subscription.unsubscribe();
}

export async function signIn(email: string, password: string): Promise<{ error?: string }> {
  const { error } = await sb().auth.signInWithPassword({ email, password });
  if (error) return { error: translateAuthError(error.message) };
  return {};
}

export async function signUp(email: string, password: string, fullName: string): Promise<{ error?: string; needsConfirm?: boolean }> {
  const { data, error } = await sb().auth.signUp({
    email,
    password,
    options: { data: { full_name: fullName, role: 'guru' } },
  });
  if (error) return { error: translateAuthError(error.message) };
  // If email confirmation is on, session may be null
  if (!data.session) return { needsConfirm: true };
  return {};
}

export async function signOut(): Promise<void> {
  await sb().auth.signOut();
}

export async function getProfile(userId: string): Promise<Profile | null> {
  const { data, error } = await sb().from('profiles').select('*').eq('id', userId).maybeSingle();
  if (error) return null;
  return data as Profile | null;
}

function translateAuthError(msg: string): string {
  const m = msg.toLowerCase();
  if (m.includes('invalid login credentials')) return 'Email atau kata sandi salah.';
  if (m.includes('email not confirmed')) return 'Email belum dikonfirmasi. Cek inbox Anda.';
  if (m.includes('user already registered')) return 'Email sudah terdaftar.';
  if (m.includes('password should be at least')) return 'Kata sandi minimal 6 karakter.';
  if (m.includes('invalid email')) return 'Format email tidak valid.';
  return msg;
}

// ---------- Settings ----------
export async function getSettings(): Promise<SchoolSettings> {
  const { data, error } = await sb().from('school_settings').select('*').eq('id', 1).single();
  if (error) throw new Error(errMsg(error));
  return data as SchoolSettings;
}

export async function updateSettings(patch: Partial<Pick<SchoolSettings, 'school_name' | 'academic_year' | 'semester'>>): Promise<void> {
  const { error } = await sb().from('school_settings').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', 1);
  if (error) throw new Error(errMsg(error));
}

// ---------- Classes ----------
export async function listClasses(): Promise<ClassRoom[]> {
  const { data, error } = await sb().from('classes').select('*').order('name');
  if (error) throw new Error(errMsg(error));
  return (data || []) as ClassRoom[];
}

export async function createClass(input: { name: string; homeroom_teacher: string }): Promise<ClassRoom> {
  const { data, error } = await sb().from('classes').insert(input).select().single();
  if (error) throw new Error(errMsg(error));
  return data as ClassRoom;
}

export async function updateClass(id: string, input: { name: string; homeroom_teacher: string }): Promise<void> {
  const { error } = await sb().from('classes').update(input).eq('id', id);
  if (error) throw new Error(errMsg(error));
}

export async function deleteClass(id: string): Promise<void> {
  const { error } = await sb().from('classes').delete().eq('id', id);
  if (error) throw new Error(errMsg(error));
}

// ---------- Students ----------
export async function listStudents(): Promise<Student[]> {
  const { data, error } = await sb().from('students').select('*').order('nama');
  if (error) throw new Error(errMsg(error));
  return (data || []) as Student[];
}

export async function createStudent(input: { nis: string; nama: string; class_id: string; gender: 'L' | 'P'; parent_phone: string; is_active: boolean }): Promise<Student> {
  const { data, error } = await sb().from('students').insert(input).select().single();
  if (error) throw new Error(errMsg(error));
  return data as Student;
}

export async function updateStudent(id: string, input: Partial<{ nis: string; nama: string; class_id: string; gender: 'L' | 'P'; parent_phone: string; is_active: boolean }>): Promise<void> {
  const { error } = await sb().from('students').update(input).eq('id', id);
  if (error) throw new Error(errMsg(error));
}

export async function deleteStudent(id: string): Promise<void> {
  const { error } = await sb().from('students').delete().eq('id', id);
  if (error) throw new Error(errMsg(error));
}

export async function importStudents(rows: { nis: string; nama: string; class_id: string; gender: 'L' | 'P'; parent_phone: string }[]): Promise<{ inserted: number; error?: string }> {
  if (rows.length === 0) return { inserted: 0 };
  const { data, error } = await sb().from('students').insert(rows.map((r) => ({ ...r, is_active: true }))).select('id');
  if (error) return { inserted: 0, error: errMsg(error) };
  return { inserted: (data || []).length };
}

// ---------- Attendance ----------
export async function listAttendanceByDate(date: string, classId?: string): Promise<AttendanceRecord[]> {
  let q = sb().from('attendance').select('*').eq('date', date);
  if (classId) q = q.eq('class_id', classId);
  const { data, error } = await q;
  if (error) throw new Error(errMsg(error));
  return (data || []) as AttendanceRecord[];
}

export async function listAttendanceByMonth(yearMonth: string, classId?: string): Promise<AttendanceRecord[]> {
  const start = `${yearMonth}-01`;
  // end = next month start
  const [y, m] = yearMonth.split('-').map(Number);
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
  let q = sb().from('attendance').select('*').gte('date', start).lt('date', next);
  if (classId) q = q.eq('class_id', classId);
  const { data, error } = await q;
  if (error) throw new Error(errMsg(error));
  return (data || []) as AttendanceRecord[];
}

export async function upsertAttendance(input: {
  student_id: string;
  class_id: string;
  date: string;
  status: AttendanceStatus;
  note: string;
  recorded_by: string | null;
}): Promise<void> {
  const { error } = await sb().from('attendance').upsert(
    { ...input, updated_at: new Date().toISOString() },
    { onConflict: 'student_id,date' }
  );
  if (error) throw new Error(errMsg(error));
}

export async function bulkUpsertAttendance(rows: {
  student_id: string;
  class_id: string;
  date: string;
  status: AttendanceStatus;
  note: string;
  recorded_by: string | null;
}[]): Promise<void> {
  if (rows.length === 0) return;
  const { error } = await sb().from('attendance').upsert(
    rows.map((r) => ({ ...r, updated_at: new Date().toISOString() })),
    { onConflict: 'student_id,date' }
  );
  if (error) throw new Error(errMsg(error));
}

// ---------- Audit Logs ----------
export async function logAudit(entry: { action: string; entity: string; entity_id?: string; detail?: Record<string, unknown> }): Promise<void> {
  const { data } = await sb().auth.getSession();
  const userId = data.session?.user?.id;
  if (!userId) return;
  await sb().from('audit_logs').insert({
    user_id: userId,
    action: entry.action,
    entity: entry.entity,
    entity_id: entry.entity_id ?? null,
    detail: entry.detail ?? {},
  });
}

export async function listAuditLogs(limit = 100): Promise<AuditLog[]> {
  const { data, error } = await sb()
    .from('audit_logs')
    .select('id,user_id,action,entity,entity_id,detail,created_at')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw new Error(errMsg(error));
  const logs = (data || []) as AuditLog[];
  // resolve user names (best-effort)
  const userIds = Array.from(new Set(logs.map((l) => l.user_id).filter(Boolean))) as string[];
  if (userIds.length > 0) {
    const { data: profiles } = await sb().from('profiles').select('id,full_name').in('id', userIds);
    const map = new Map((profiles || []).map((p: any) => [p.id, p.full_name as string]));
    for (const l of logs) l.user_name = (l.user_id && map.get(l.user_id)) || 'Pengguna';
  }
  return logs;
}

// ---------- Helpers ----------
export function todayStr(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function formatDateLong(dateStr: string): string {
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

export function formatMonth(yearMonth: string): string {
  const d = new Date(yearMonth + '-01T00:00:00');
  return d.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
}

export function toCsv(rows: string[][]): string {
  return rows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
}

export function downloadFile(filename: string, content: string, type = 'text/csv;charset=utf-8;'): void {
  const blob = new Blob(['\uFEFF' + content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
