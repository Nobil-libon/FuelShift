export const PROJECT_URL = "https://myejcmouwulpsmwvbbcz.supabase.co";

export function getPublicConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (url !== PROJECT_URL || !key?.startsWith("sb_publishable_")) return null;
  return { url, key };
}
