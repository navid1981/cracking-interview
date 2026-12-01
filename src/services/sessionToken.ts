/** Access token of the stored Supabase session; '' when missing or unreadable. */
export function getStoredAccessToken(): string {
  const SUPABASE_URL = 'https://uudwpcjxbwtszhhcgybj.supabase.co';
  const storageKey = `sb-${SUPABASE_URL.split('//')[1].split('.')[0]}-auth-token`;
  const stored = localStorage.getItem(storageKey);
  if (!stored) return '';
  try {
    return JSON.parse(stored).access_token || '';
  } catch {
    return '';
  }
}
