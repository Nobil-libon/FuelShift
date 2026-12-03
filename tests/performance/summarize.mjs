import { readFileSync, writeFileSync } from 'node:fs';

const read = name => JSON.parse(readFileSync(`tmp/navigation-${name}.json`, 'utf8'));
const before = read('before');
const after = read('after');
const normalize = path => path.replace(/[a-f0-9]{8}-[a-f0-9-]{27}/g, '[id]');
const median = values => {
  const numbers = values.filter(value => typeof value === 'number').sort((a,b) => a-b);
  return numbers.length ? numbers[Math.floor(numbers.length / 2)] : null;
};
const summarize = results => ({
  samples: results.map(r => ({ contentMs: r.contentMs, feedbackMs: r.feedbackMs, skeletonMs: r.skeletonMs, browserRequests: r.requests.length, backendRequests: r.backend.length })),
  contentMs: median(results.map(r => r.contentMs)),
  feedbackMs: median(results.map(r => r.feedbackMs)),
  skeletonMs: median(results.map(r => r.skeletonMs)),
  browserRequests: median(results.map(r => r.requests.length)),
  backendRequests: median(results.map(r => r.backend.length)),
});
const routes = [...new Set(before.results.map(r => normalize(r.to)))].map(to => {
  const b = summarize(before.results.filter(r => normalize(r.to) === to));
  const a = summarize(after.results.filter(r => normalize(r.to) === to));
  if (b.samples.length !== 3 || a.samples.length !== 3) throw new Error('Three samples per route required');
  return { to, before: b, after: a, contentImprovementPercent: (b.contentMs - a.contentMs) / b.contentMs * 100 };
});
const dbOutput = readFileSync('tmp/navigation-database.txt', 'utf8');
const catalog = JSON.parse(dbOutput.split('\n').find(line => line.startsWith('{')));
const evidence = {
  date: '2026-12-03', timezone: 'Asia/Calcutta',
  beforeSource: 'd6f357ba49a6507983b60514cf944b9c4bd3d5bc',
  afterSource: '08a943296f5170b161b2bbd665fa44b16f8b4efb',
  note: 'After source also contains independently added daily-summary and PDF features. Timings are local production-build copies with real Supabase and 150 ms injected latency per backend call; not production performance claims.',
  routes,
  login: { before: read('login-before'), after: read('login-after') },
  build: { before: read('build-before'), after: read('build-after'), scope: 'Sum of all static JavaScript chunks, not one route download' },
  database: {
    catalog,
    localExplainTimes: [...dbOutput.matchAll(/Execution Time: ([\d.]+) ms/g)].map(match => Number(match[1])),
    order: ['get_dashboard', 'get_shift_history', 'get_manager_pending_reviews', 'get_shift_detail', 'get_shift_audit', 'get_active_nozzles', 'get_manager_daily_summary'],
  },
  dependencyAdvisories: read('dependency-audit').metadata.vulnerabilities,
};
writeFileSync('docs/NAVIGATION-MEASUREMENTS.json', JSON.stringify(evidence, null, 2) + '\n');
console.table(routes.map(r => ({ route: r.to, before: Math.round(r.before.contentMs), after: Math.round(r.after.contentMs), feedback: r.after.feedbackMs === null ? null : Math.round(r.after.feedbackMs), improvement: r.contentImprovementPercent.toFixed(1) + '%', requests: `${r.before.browserRequests} → ${r.after.browserRequests}` })));
console.log(JSON.stringify({login:evidence.login,build:evidence.build},null,2));
