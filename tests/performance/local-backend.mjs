// Test process only; never imported by the shipped application.
import { readFileSync } from 'node:fs';

if (process.env.FUELSHIFT_LOCAL_PERFORMANCE !== '1') {
  throw new Error('Local performance preload requires explicit opt-in.');
}
const config = JSON.parse(readFileSync('tmp/navigation-stack-status.json', 'utf8').replace(/^\uFEFF/, ''));
if (config.API_URL !== 'http://127.0.0.1:54321') throw new Error('Expected loopback Supabase.');
process.env.NEXT_PUBLIC_SUPABASE_URL = config.API_URL;
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = config.PUBLISHABLE_KEY;
process.env.NEXT_PUBLIC_FUELSHIFT_ALLOW_LOCAL_QA = '1';
