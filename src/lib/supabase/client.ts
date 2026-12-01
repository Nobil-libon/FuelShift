"use client";
import { createBrowserClient } from "@supabase/ssr";
import { getPublicConfig } from "./config";

export function createClient() {
  const config = getPublicConfig();
  if (!config) throw new Error("Public Supabase configuration is unavailable.");
  return createBrowserClient(config.url, config.key);
}
