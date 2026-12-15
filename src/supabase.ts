import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const rawUrl = (import.meta.env.VITE_SUPABASE_URL || '').trim();
const key = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

function normalizeSupabaseUrl(value: string): string {
  let v = value;
  // fix common mispaste like "https:https://xxx" or duplicated protocol
  v = v.replace(/^(https?:)+\/\//i, 'https://');
  if (v && !/^https?:\/\//i.test(v)) v = `https://${v}`;
  return v.replace(/\/+$/, '');
}

const url = normalizeSupabaseUrl(rawUrl);

function isValidHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export const isSupabaseConfigured = Boolean(
  url && key && isValidHttpUrl(url) && !url.includes('YOUR_PROJECT') && key !== 'YOUR_SUPABASE_ANON_KEY'
);

function createSafeClient(): SupabaseClient | null {
  if (!isSupabaseConfigured) return null;
  try {
    return createClient(url, key);
  } catch (err) {
    console.error('Gagal inisialisasi Supabase client:', err);
    return null;
  }
}

export const supabase: SupabaseClient | null = createSafeClient();

export function getSupabase(): SupabaseClient {
  if (!supabase) throw new Error('Supabase belum dikonfigurasi. Periksa VITE_SUPABASE_URL dan VITE_SUPABASE_ANON_KEY di file .env.');
  return supabase;
}
