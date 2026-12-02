export const PROJECT_URL = "https://myejcmouwulpsmwvbbcz.supabase.co";
const LOCAL_QA_URL = "http://127.0.0.1:54321";

export function getPublicConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!key?.startsWith("sb_publishable_")) return null;
  if (url === PROJECT_URL) return { url, key };
  if (
    process.env.NODE_ENV !== "production" &&
    process.env.NEXT_PUBLIC_FUELSHIFT_ALLOW_LOCAL_QA === "1" &&
    url === LOCAL_QA_URL
  ) {
    return { url, key };
  }
  return null;
}
