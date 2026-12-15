# AbsensiKu — Sistem Absensi Siswa

Web app absensi siswa berbasis **Vite + TypeScript + Supabase** (full-stack: Auth, Database, RLS).

## Fitur
- **Autentikasi & peran**: login email/password (Supabase Auth), peran `admin` / `guru`.
- **Dashboard**: ringkasan kehadiran hari ini, progres, distribusi per kelas.
- **Absensi harian**: input H/I/S/A per siswa per tanggal & kelas, simpan ke database, catatan, filter kelas.
- **Data siswa**: CRUD siswa (NIS, nama, kelas, gender, status aktif), pencarian, impor CSV.
- **Data kelas**: CRUD kelas & wali kelas.
- **Rekap bulanan**: rekap per siswa, total H/I/S/A, persentase, ekspor CSV, cetak.
- **Pengaturan sekolah**: nama sekolah, tahun ajaran, semester.
- **Log aktivitas**: audit trail (admin).
- **Ekspor CSV**: rekap & daftar siswa.
- **Notifikasi orang tua**: tautan WhatsApp siap kirim untuk siswa yang Alpha/Izin/Sakit.

## Setup Supabase
1. Buat project di [supabase.com](https://supabase.com).
2. Buka **SQL Editor** dan jalankan isi file [`supabase/schema.sql`](supabase/schema.sql).
3. Di **Authentication > Providers**, aktifkan Email. (Opsional: matikan "Confirm email" untuk pengujian lokal.)
4. Buat user pertama lewat **Authentication > Users > Add user** (email + password).
5. Jadikan admin (jalankan di SQL Editor, ganti email):
   ```sql
   update public.profiles set role = 'admin', full_name = 'Administrator'
   where id = (select id from auth.users where email = 'admin@sekolah.id');
   ```
6. Salin kredensial project:
   ```bash
   cp .env.example .env
   ```
   Isi `VITE_SUPABASE_URL` dan `VITE_SUPABASE_ANON_KEY` (Settings > API).

## Menjalankan
```bash
npm install
npm run dev      # pengembangan
npm run build    # build produksi
npm run preview  # preview build
```

## Catatan keamanan
- Kunci yang dipakai di frontend adalah **anon key** (aman untuk publik) — akses data dibatasi oleh **Row Level Security (RLS)** di Supabase.
- Jangan pernah menaruh `service_role` key di frontend.

## Struktur data
Tabel: `profiles`, `school_settings`, `classes`, `students`, `attendance`, `audit_logs` (lihat `supabase/schema.sql`).
