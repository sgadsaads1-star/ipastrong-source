/* Observability: عدّادات بصيغة Prometheus + سطر سجل JSON لكل طلب.
   ما يُسجَّل أي محتوى من الطلب: لا IP، لا اسم تطبيق، لا كلمة مرور. فقط المسار والحالة والمدة. */

const counters = new Map();   // "name{labels}" -> number
const gauges = new Map();     // name -> () => number
const HIST_BUCKETS = [1, 5, 10, 20, 30, 60, 120, 300];
const hist = { counts: HIST_BUCKETS.map(() => 0), sum: 0, n: 0 };

const lbl = labels => { const e = Object.entries(labels || {}); return e.length ? '{' + e.map(([k, v]) => `${k}="${String(v).replace(/["\\\n]/g, '_')}"`).join(',') + '}' : ''; };

export function inc(name, labels, by = 1) { const k = name + lbl(labels); counters.set(k, (counters.get(k) || 0) + by); }
export function gauge(name, fn) { gauges.set(name, fn); }
export function observeSignSeconds(sec) {
  hist.sum += sec; hist.n++;
  HIST_BUCKETS.forEach((b, i) => { if (sec <= b) hist.counts[i]++; });
}

export function render() {
  const out = [];
  for (const [k, v] of [...counters].sort()) out.push(`strongstore_${k} ${v}`);
  for (const [name, fn] of gauges) { let v = 0; try { v = Number(fn()) || 0; } catch {} out.push(`strongstore_${name} ${v}`); }
  HIST_BUCKETS.forEach((b, i) => out.push(`strongstore_sign_seconds_bucket{le="${b}"} ${hist.counts[i]}`));
  out.push(`strongstore_sign_seconds_bucket{le="+Inf"} ${hist.n}`, `strongstore_sign_seconds_sum ${hist.sum.toFixed(3)}`, `strongstore_sign_seconds_count ${hist.n}`);
  return out.join('\n') + '\n';
}

/* المسار بدون المعرّفات العشوائية، حتى ما تنفجر العدادات */
export function routeOf(pathname) {
  if (/^\/m\/[0-9a-f]{32}\.plist$/.test(pathname)) return '/m/:id.plist';
  if (/^\/dl\/[0-9a-f]{32}\/app\.ipa$/.test(pathname)) return '/dl/:id/app.ipa';
  return ['/sign', '/check', '/capabilities', '/healthz', '/metrics'].includes(pathname) ? pathname : 'other';
}

export function logLine(fields) {
  if (process.env.LOG_REQUESTS === '0') return;
  console.log(JSON.stringify({ t: new Date().toISOString(), ...fields }));
}

export function resetForTests() { counters.clear(); hist.counts.fill(0); hist.sum = 0; hist.n = 0; }
