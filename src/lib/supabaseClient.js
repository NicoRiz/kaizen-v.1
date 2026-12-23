import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabasePublishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

export const SUPABASE_AUTH_STORAGE_KEY = "kaizen:v1:supabase:auth";

export const supabaseConfig = {
  isConfigured: Boolean(supabaseUrl && supabasePublishableKey),
  url: supabaseUrl,
};

export const supabase = supabaseConfig.isConfigured
  ? createClient(supabaseUrl, supabasePublishableKey, {
      auth: {
        autoRefreshToken: true,
        detectSessionInUrl: !import.meta.env.KAIZEN_TEST_REV,
        persistSession: true,
        storageKey: SUPABASE_AUTH_STORAGE_KEY,
      },
      realtime: {
        params: {
          eventsPerSecond: 8,
        },
      },
    })
  : null;


export function readCachedSupabaseSession() {
  try {
    const raw = window.localStorage.getItem(SUPABASE_AUTH_STORAGE_KEY);
    const parsed = JSON.parse(raw);
    const session = parsed?.currentSession || parsed?.session || parsed;
    return session?.user?.id ? session : null;
  } catch {
    return null;
  }
}
