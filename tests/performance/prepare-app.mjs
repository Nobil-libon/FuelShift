// Build a disposable COPY so the shipped production URL guard stays intact.
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync, symlinkSync, rmSync, lstatSync } from 'node:fs';
import { resolve, dirname, relative, isAbsolute, sep } from 'node:path';
import { execFileSync } from 'node:child_process';
const root = resolve('.');
const target = resolve('tmp/navigation-app');
mkdirSync(target, { recursive: true });
const copiedSource = resolve(target, 'src');
const withinWorkspace = relative(root, copiedSource);
if (withinWorkspace.startsWith('..') || isAbsolute(withinWorkspace) || copiedSource !== resolve(root, 'tmp/navigation-app/src')) throw new Error('Unsafe copy target');
if (existsSync(copiedSource)) {
  if (lstatSync(copiedSource).isSymbolicLink()) throw new Error('Refusing linked source target');
  rmSync(copiedSource, { recursive: true });
}
const baseline = process.argv[2];
if (baseline) {
  if (!/^[a-f0-9]{40}$/.test(baseline)) throw new Error('Use an exact baseline commit SHA');
  const files = execFileSync('git', ['ls-tree', '-r', '--name-only', baseline, '--', 'src'], { encoding: 'utf8' }).trim().split('\n');
  for (const file of files) {
    const dest = resolve(target, file);
    if (!dest.startsWith(copiedSource + sep)) throw new Error('Unexpected baseline path');
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, execFileSync('git', ['show', `${baseline}:${file}`]));
  }
} else cpSync(resolve('src'), copiedSource, { recursive: true });
for (const file of ['package.json', 'package-lock.json', 'next.config.ts', 'tsconfig.json', 'postcss.config.mjs', 'next-env.d.ts']) {
  cpSync(resolve(file), resolve(target, file), { recursive: true });
}
if (!existsSync(resolve(target, 'node_modules'))) symlinkSync(resolve('node_modules'), resolve(target, 'node_modules'), 'junction');
const configFile = resolve(target, 'src/lib/supabase/config.ts');
const config = readFileSync(configFile, 'utf8');
if (!config.includes('process.env.NODE_ENV !== "production" &&')) throw new Error('Production guard changed; review test setup.');
writeFileSync(configFile, config.replace('process.env.NODE_ENV !== "production" &&', ''));
const log = JSON.stringify(resolve(root, 'tmp/navigation-backend.jsonl'));
writeFileSync(resolve(target, 'src/lib/supabase/measured-fetch.ts'), `
import { appendFileSync } from 'node:fs';
export const measuredFetch: typeof fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  if (url.origin !== 'http://127.0.0.1:54321') throw new Error('Nonlocal backend blocked');
  const started = performance.now();
  await new Promise(resolve => setTimeout(resolve, 150));
  const response = await fetch(input, init);
  appendFileSync(${log}, JSON.stringify({at: Date.now(), path: url.pathname, method: init?.method ?? 'GET', durationMs: performance.now()-started, status: response.status})+'\\n');
  return response;
};
`);
for (const file of ['src/proxy.ts', 'src/lib/supabase/server.ts']) {
  const path = resolve(target, file);
  let text = readFileSync(path, 'utf8');
  text = 'import { measuredFetch } from "@/lib/supabase/measured-fetch";\n' + text;
  if (file.endsWith('server.ts')) text = text.replace('fetch(input, { ...init, cache: "no-store" })', 'measuredFetch(input, { ...init, cache: "no-store" })');
  else text = text.replace('cookies: {', 'global: { fetch: measuredFetch },\n      cookies: {');
  writeFileSync(path, text);
}
console.log('Prepared isolated app copy with loopback-only measured backend. Production sources unchanged.');
