export type AttendanceStatus = 'H' | 'I' | 'S' | 'A';
export type Role = 'admin' | 'guru' | 'wali';

export interface Profile {
  id: string;
  full_name: string;
  role: Role;
}

export interface ClassRoom {
  id: string;
  name: string;
  homeroom_teacher: string;
  created_at: string;
}

export interface Student {
  id: string;
  nis: string;
  nama: string;
  class_id: string;
  gender: 'L' | 'P';
  parent_phone: string;
  is_active: boolean;
  created_at: string;
}

export interface AttendanceRecord {
  id: string;
  student_id: string;
  class_id: string;
  date: string; // YYYY-MM-DD
  status: AttendanceStatus;
  note: string;
  recorded_by: string | null;
  updated_at: string;
}

export interface AuditLog {
  id: number;
  user_id: string | null;
  action: string;
  entity: string;
  entity_id: string | null;
  detail: Record<string, unknown>;
  created_at: string;
  user_name?: string;
}

export interface SchoolSettings {
  id: number;
  school_name: string;
  academic_year: string;
  semester: string;
}

export interface SessionUser {
  id: string;
  email: string;
  full_name: string;
  role: Role;
}
