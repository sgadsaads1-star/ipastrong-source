'use strict';
/* IPA Strong — منطق الصفحة الرئيسية
   القراءة والتصنيف والبحث مثل النسخة السابقة. الجديد: الضغط على أي تطبيق
   يفتح بطاقة مميزاته بنفس مكانه (تحت صفّه مباشرةً) بدل النافذة المنبثقة. */

const LOGO = 'https://raw.githubusercontent.com/sgad73055-code/ipastrong/main/source-icon.jpeg';
const TG = 'https://t.me/ipastrong';
const PLACEHOLDER = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80" viewBox="0 0 80 80"><rect width="80" height="80" rx="18" fill="#e9e2d7"/><g fill="none" stroke="#7a838e" stroke-width="2"><rect x="22" y="22" width="14" height="14" rx="4"/><rect x="44" y="22" width="14" height="14" rx="4"/><rect x="22" y="44" width="14" height="14" rx="4"/><rect x="44" y="44" width="14" height="14" rx="4"/></g></svg>');
const $ = id => document.getElementById(id);
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const COLLATOR = new Intl.Collator('ar');
const PAGE = 36;
const SVGNS = 'http://www.w3.org/2000/svg';
const groups = [['all', 'الكل'], ['games', 'الألعاب'], ['nintendo', 'ألعاب Nintendo'], ['social', 'التواصل'], ['tools', 'الأدوات'], ['media', 'الترفيه'], ['education', 'التعليم'], ['other', 'أخرى']];
const catIcon = { all: 'grid', games: 'game', nintendo: 'gamepad-2', social: 'chat', tools: 'wrench', media: 'play', education: 'cap', other: 'dots' };
let apps = [], filtered = [], category = 'all', shown = PAGE, timer, toastTimer;
var current = null; // تقرأه إضافة التثبيت المباشر

/* ── قراءة البيانات (نفس المنطق السابق) ── */
const safeURL = v => { try { const u = new URL(String(v)); return ['https:', 'http:'].includes(u.protocol) ? u.href : ''; } catch { return ''; } };
function appIcon(v) { const u = safeURL(v); return !u || u === LOGO ? PLACEHOLDER : u; }
function categoryOf(value) {
  const s = String(value || '').trim().toLowerCase();
  if (['games', 'game', 'ألعاب', 'العاب', 'الألعاب'].includes(s)) return 'games';
  if (['social', 'social networking', 'تواصل', 'التواصل', 'تواصل اجتماعي'].includes(s)) return 'social';
  if (['utilities', 'utility', 'tools', 'أدوات', 'ادوات', 'أدوات النظام', 'productivity'].includes(s)) return 'tools';
  if (['entertainment', 'photo-video', 'photo & video', 'music', 'ترفيه', 'الترفيه', 'تصوير'].includes(s)) return 'media';
  if (['education', 'تعليم', 'دراسة وذكاء اصطناعي'].includes(s)) return 'education';
  return 'other';
}
const nrm = s => String(s).toLocaleLowerCase().replace(/[ً-ٰٟـ]/g, '').replace(/[إأآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');

/* يفصل الوصف إلى: ملخص + قائمة مميزات + نص إضافي */
function parseDesc(text) {
  const lines = String(text).split(/\r?\n+/).map(s => s.trim()).filter(Boolean);
  const feats = [], rest = [];
  let summary = lines.shift() || '';
  const featLine = s => s.replace(/^[✨⭐️🔥•\s]*(المميزات|مميزات|الميزات|Features)\s*[:：]\s*/i, '');
  const pushSplit = s => s.split(/[،,|•؛;]+/).map(x => x.trim().replace(/[.。]$/, '')).filter(x => x.length > 1).forEach(x => feats.push(x));
  if (/^[✨⭐️🔥•\s]*(المميزات|مميزات|الميزات|Features)\s*[:：]/i.test(summary)) { pushSplit(featLine(summary)); summary = ''; }
  for (const l of lines) {
    if (/^[-–•▪●*✓✔☑️➖]\s*/.test(l)) feats.push(l.replace(/^[-–•▪●*✓✔☑️➖]+\s*/, ''));
    else if (/^\p{Extended_Pictographic}/u.test(l) && !/^[✨⭐️🔥]/u.test(l)) feats.push(l.replace(/^[\p{Extended_Pictographic}\uFE0F\u200d\s]+/u, ''));
    else if (/^[✨⭐️🔥•\s]*(المميزات|مميزات|الميزات|Features)\s*[:：]/i.test(l)) pushSplit(featLine(l));
    else rest.push(l);
  }
  /* وصف بسطر واحد تفصل بين مميزاته إيموجيات */
  if (!feats.length) {
    const parts = summary.split(/[\p{Extended_Pictographic}\uFE0F\u200d]+/u).map(x => x.trim().replace(/^[.،,:\s]+|[.،,\s]+$/g, '')).filter(x => x.length > 3);
    if (parts.length >= 3) { summary = parts.shift(); parts.forEach(x => feats.push(x)); }
  }
  /* "ميزة: شرح  ميزة: شرح" مفصولة بمسافات مزدوجة */
  if (!feats.length) {
    const parts = summary.split(/\s{2,}/).map(x => x.trim()).filter(x => x.length > 3);
    if (parts.length >= 3) { parts.forEach(x => feats.push(x)); summary = ''; }
  }
  /* "الاسم: ميزة، ميزة، وميزة." */
  if (!feats.length) {
    const m = /^([^:：]{2,70})[:：]\s*(.+)$/.exec(summary);
    if (m) {
      const first = m[2].split(/(?<=[^\d])\.\s/)[0];
      const items = first.split(/[،,]\s*/).map(x => x.trim().replace(/^و(?=\S{3,})/, '').replace(/[.。]+$/, '')).filter(x => x.length > 2);
      if (items.length >= 3) { summary = m[1].trim(); items.forEach(x => feats.push(x)); }
    }
  }
  return { summary: summary || rest.shift() || '', feats: [...new Set(feats.map(f => f.length > 110 ? f.slice(0, 107) + '…' : f))].slice(0, 14), rest: rest.join('\n') };
}
function normalize(a, index) {
  const v = Array.isArray(a.versions) ? a.versions[0] || {} : {};
  const ipaURL = safeURL(a.downloadURL || v.downloadURL || a.downloadUrl || v.downloadUrl || a.ipaURL || v.ipaURL || a.ipaUrl || v.ipaUrl || a.link || v.link || '');
  const o = {
    name: String(a.name || 'تطبيق بدون اسم'), version: String(a.version || v.version || '—'), size: Number(a.size || v.size || 0),
    icon: appIcon(a.iconURL || a.icon), description: String(a.localizedDescription || a.description || a.subtitle || 'تطبيق متوفر ضمن مكتبة IPA Strong.'),
    category: a.collectionCategory === 'nintendo' ? 'nintendo' : categoryOf(a.category), developer: String(a.developerName || ''), date: Date.parse(a.versionDate || v.date || '') || 0,
    downloadURL: ipaURL, bundleIdentifier: String(a.bundleIdentifier || a.bundleID || a.bundleId || ''), index
  };
  o.nname = nrm(o.name); o.hay = nrm(o.name + ' ' + o.version + ' ' + o.developer);
  return o;
}
const info = a => a._p || (a._p = parseDesc(a.description));

/* ── أدوات ── */
function sizeText(n) { if (!Number.isFinite(n) || n <= 0) return ''; return n >= 1e9 ? (n / 1e9).toFixed(1) + ' GB' : Math.round(n / 1e6) + ' MB'; }
function make(tag, cls, text) { const el = document.createElement(tag); if (cls) el.className = cls; if (text !== undefined) el.textContent = text; return el; }
function icon(id, cls) { const s = document.createElementNS(SVGNS, 'svg'); s.setAttribute('class', cls || 'ic'); s.setAttribute('aria-hidden', 'true'); const u = document.createElementNS(SVGNS, 'use'); u.setAttribute('href', '#i-' + id); s.append(u); return s; }
function image(src, cls, size, eager) { const img = make('img', cls); img.src = src; img.alt = ''; if (!eager) img.loading = 'lazy'; img.decoding = 'async'; img.width = img.height = size || 64; img.addEventListener('error', () => { img.src = PLACEHOLDER; }, { once: true }); return img; }
const catLabel = id => (groups.find(x => x[0] === id) || groups[6])[1];
const fmtNum = n => n.toLocaleString('ar-IQ');
const dateText = ts => new Date(ts).toLocaleDateString('ar-IQ', { year: 'numeric', month: 'short', day: 'numeric' });
function agoText(ts) {
  const d = Math.max(0, Math.floor((Date.now() - ts) / 864e5));
  if (d < 1) return 'اليوم'; if (d === 1) return 'أمس'; if (d === 2) return 'قبل يومين'; if (d <= 10) return 'قبل ' + fmtNum(d) + ' أيام'; if (d < 30) return 'قبل ' + fmtNum(d) + ' يومًا';
  const m = Math.floor(d / 30); if (d < 365) return m === 1 ? 'قبل شهر' : m === 2 ? 'قبل شهرين' : 'قبل ' + fmtNum(m) + (m <= 10 ? ' أشهر' : ' شهرًا');
  const y = Math.floor(d / 365); return y === 1 ? 'قبل سنة' : y === 2 ? 'قبل سنتين' : 'قبل ' + fmtNum(y) + (y <= 10 ? ' سنوات' : ' سنة');
}
function countUp(el, to) {
  if (!el) return;
  if (REDUCED || to < 2) { el.textContent = fmtNum(to); return; }
  const t0 = performance.now(), dur = 1000;
  (function step(t) { const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3); el.textContent = fmtNum(Math.round(to * e)); if (k < 1) requestAnimationFrame(step); })(t0);
}
function copyText(t) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(t);
  return new Promise((ok, fail) => { const ta = document.createElement('textarea'); ta.value = t; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;opacity:0;top:0'; document.body.append(ta); ta.select(); try { document.execCommand('copy') ? ok() : fail(); } catch (e) { fail(e); } ta.remove(); });
}
function toast(text, type) {
  const t = $('toast'); t.replaceChildren(); t.append(icon(type === 'err' ? 'alert' : 'check'), make('span', '', text));
  t.className = 'toast' + (type === 'err' ? ' err' : ''); t.hidden = false;
  if (t.showPopover) { try { if (t.matches(':popover-open')) t.hidePopover(); t.showPopover(); } catch { } }
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { try { if (t.hidePopover && t.matches(':popover-open')) t.hidePopover(); } catch { } t.hidden = true; }, 2600);
}

/* ═════════ بطاقة المميزات بنفس المكان ═════════ */
let openState = null; // { grid, card, panel, app }

function buildPanelCard(a) {
  const p = info(a);
  const card = make('div', 'panel-card');
  card.append(make('i', 'panel-arrow'));
  // الجهة البصرية
  const pv = make('div', 'pv');
  const bg = make('i', 'bg'); bg.style.backgroundImage = 'url("' + a.icon.replace(/"/g, '%22') + '")';
  const badge = make('span', 'badge'); badge.append(icon('shield'), make('span', '', 'موقّع وجاهز للتثبيت'));
  pv.append(bg, image(a.icon, 'ico', 150, true), badge);
  // المعلومات
  const pi = make('div', 'pi');
  const close = make('button', 'close'); close.type = 'button'; close.setAttribute('aria-label', 'إغلاق المميزات'); close.append(icon('x')); close.onclick = () => closePanel(true);
  const kick = make('span', 'kick', catLabel(a.category) + (a.developer ? ' · ' + a.developer : ''));
  const h = make('h3', '', a.name); h.dir = 'auto';
  const sum = make('p', 'sum', p.summary || 'نسخة متوفرة ضمن مكتبة IPA Strong.'); sum.dir = 'auto';
  const stats = make('ul', 'pstats');
  [['v' + a.version, 'الإصدار'], [sizeText(a.size) || '—', 'الحجم'], [catLabel(a.category), 'القسم'], [a.date ? agoText(a.date) : '—', 'آخر تحديث']]
    .forEach(([b, s]) => { const li = make('li'); const bb = make('b', '', b); if (a.date && s === 'آخر تحديث') bb.title = dateText(a.date); li.append(bb, s); stats.append(li); });
  pi.append(close, kick, h, sum, stats);
  if (p.feats.length) {
    const f = make('div', 'pfeat'); f.append(make('h4', '', 'المميزات'));
    const ul = make('ul'); p.feats.forEach(x => { const li = make('li'); li.dir = 'auto'; li.append(icon('check'), make('span', '', x)); ul.append(li); }); f.append(ul); pi.append(f);
  }
  const tags = make('div', 'ptags');
  ['بدون جلبريك', 'يعمل على أحدث إصدارات iOS', a.category === 'games' ? 'تحديثات مستمرة' : 'نسخة معدّلة'].forEach(t => tags.append(make('span', '', t)));
  pi.append(tags);
  if (p.rest && p.rest.length > 4) { const d = make('div', 'pdesc', p.rest); d.dir = 'auto'; pi.append(d); }
  // الأزرار
  const act = make('div', 'pact detail-actions');
  const req = make('a', 'btn main'); req.href = TG; req.target = '_blank'; req.rel = 'noopener'; req.append('طلب التثبيت عبر المتجر', make('em')); req.lastChild.append(icon('send'));
  const cName = make('button', 'btn soft'); cName.type = 'button'; cName.append(icon('copy'), make('span', '', 'نسخ الاسم'));
  cName.onclick = async () => { try { await copyText(a.name); cName.classList.add('done'); cName.lastChild.textContent = 'تم النسخ'; toast('تم نسخ اسم التطبيق', 'ok'); setTimeout(() => { cName.classList.remove('done'); cName.lastChild.textContent = 'نسخ الاسم'; }, 1800); } catch { toast('تعذّر النسخ. انسخ الاسم يدويًا.', 'err'); } };
  const share = make('button', 'btn soft'); share.type = 'button'; share.append(icon('link'), make('span', '', 'رابط التطبيق'));
  share.onclick = async () => { const u = location.origin + location.pathname + '#q=' + encodeURIComponent(a.name); try { if (navigator.share && matchMedia('(pointer:coarse)').matches) await navigator.share({ title: a.name, url: u }); else { await copyText(u); toast('تم نسخ رابط التطبيق', 'ok'); } } catch { } };
  act.append(req, cName, share);
  if (a.downloadURL) {
    const cl = make('button', 'btn soft'); cl.type = 'button'; cl.append(icon('copy'), make('span', '', 'نسخ رابط IPA'));
    cl.onclick = async () => { try { await copyText(a.downloadURL); toast('تم نسخ رابط IPA المباشر', 'ok'); } catch { toast('تعذّر النسخ. أعد المحاولة.', 'err'); } };
    const dl = make('a', 'btn soft'); dl.href = a.downloadURL; dl.target = '_blank'; dl.rel = 'noopener'; dl.append(icon('down'), make('span', '', 'تنزيل IPA'));
    const sg = make('a', 'btn soft'); sg.href = './signer.html?' + new URLSearchParams({ bundleId: a.bundleIdentifier || '', version: a.version || '1.0', title: a.name || '', ipaUrl: a.downloadURL, icon: a.icon.startsWith('http') ? a.icon : '' }); sg.append(icon('shield'), make('span', '', 'وقّع بشهادتك'));
    act.append(cl, dl, sg);
  }
  pi.append(act, make('p', 'pnote', 'يفتح طلب التثبيت قناة المتجر على تيليجرام.'));
  card.append(pv, pi);
  return card;
}

/* آخر عنصر بنفس صف البطاقة المضغوطة */
function rowEnd(grid, card) {
  const items = [...grid.children].filter(n => n.dataset.item !== undefined);
  const top = card.offsetTop; let last = card;
  for (const n of items) { if (Math.abs(n.offsetTop - top) < 4) last = n; else if (n.offsetTop > top + 4) break; }
  return last;
}
function placeArrow() {
  if (!openState) return;
  const { card, panel } = openState;
  const arrow = panel.querySelector('.panel-arrow'); if (!arrow) return;
  const pr = panel.getBoundingClientRect(), cr = card.getBoundingClientRect();
  arrow.style.left = Math.max(24, Math.min(pr.width - 24, cr.left + cr.width / 2 - pr.left)) - 9 + 'px';
}
function openPanel(grid, card, a) {
  if (openState && openState.card === card) { closePanel(true); return; }
  const prev = openState;
  const anchor = rowEnd(grid, card);
  const sameRow = prev && prev.grid === grid && prev.panel.previousElementSibling === anchor;
  if (prev) { prev.card.setAttribute('aria-expanded', 'false'); if (!sameRow) removePanel(prev.panel, true); }
  current = a;
  card.setAttribute('aria-expanded', 'true');
  let panel;
  if (sameRow) { panel = prev.panel; panel.querySelector('.pin').replaceChildren(buildPanelCard(a)); }
  else {
    panel = make('div', 'panel'); panel.dataset.panel = '';
    const pin = make('div', 'pin'); pin.append(buildPanelCard(a)); panel.append(pin);
    anchor.after(panel);
  }
  panel.className = 'panel t-' + a.category + (sameRow ? ' show' : '');
  if (!sameRow) requestAnimationFrame(() => requestAnimationFrame(() => panel.classList.add('show')));
  panel.setAttribute('role', 'region'); panel.setAttribute('aria-label', 'مميزات ' + a.name);
  card.setAttribute('aria-controls', panel.id = 'panel-' + a.index);
  openState = { grid, card, panel, app: a };
  placeArrow();
  document.dispatchEvent(new CustomEvent('ipas:details', { detail: { app: a, actions: panel.querySelector('.detail-actions') } }));
  setTimeout(() => {
    const r = panel.getBoundingClientRect(), cr = card.getBoundingClientRect(), H = innerHeight, head = 150;
    if (r.bottom > H - 20 || cr.top < head) window.scrollBy({ top: Math.min(r.bottom - H + 30, cr.top - head), behavior: REDUCED ? 'auto' : 'smooth' });
  }, sameRow ? 30 : 380);
}
function removePanel(panel, animate) {
  if (!animate || REDUCED) { panel.remove(); return; }
  panel.classList.remove('show');
  setTimeout(() => panel.remove(), 450);
}
function closePanel(focusCard) {
  if (!openState) return;
  const { card, panel } = openState; openState = null; current = null;
  card.setAttribute('aria-expanded', 'false'); removePanel(panel, true);
  if (focusCard) card.focus({ preventScroll: true });
}
function reflowPanel() {
  if (!openState) return;
  const { grid, card, panel } = openState;
  const anchor = rowEnd(grid, card);
  if (panel.previousElementSibling !== anchor) anchor.after(panel);
  placeArrow();
}
addEventListener('resize', () => { clearTimeout(reflowPanel.t); reflowPanel.t = setTimeout(reflowPanel, 120); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && openState && !(e.target.closest && e.target.closest('input'))) closePanel(true); });

/* ═════════ المختارات ═════════ */
const FEATURED_KEYS = ['instagram', 'tiktok', 'telegram', 'whatsapp', 'facebook', 'snapchat', 'youtube', 'spotify', 'minecraft', 'pubg', 'roblox', 'clash'];
function pickFeatured(n) {
  const pool = apps.filter(a => a.icon !== PLACEHOLDER), out = [], used = new Set(); n = Math.min(n, pool.length);
  for (const k of FEATURED_KEYS) { if (out.length >= n) break; let best = null; for (const a of pool) if (!used.has(a) && a.nname.includes(k) && (!best || a.date > best.date)) best = a; if (best) { out.push(best); used.add(best); } }
  if (out.length < n) { const seen = new Set(out.map(a => a.category)); for (const a of pool) { if (out.length >= n) break; if (!used.has(a) && !seen.has(a.category)) { out.push(a); used.add(a); seen.add(a.category); } } }
  if (out.length < n) { const step = Math.max(1, Math.floor(pool.length / n)); for (let i = 0; out.length < n && i < pool.length; i += step) { const a = pool[i]; if (!used.has(a)) { out.push(a); used.add(a); } } }
  return out.slice(0, n);
}
function buildFeatured() {
  const sec = $('featured'), grid = $('ftGrid'); if (!sec || !grid) return;
  const list = pickFeatured(7); grid.replaceChildren();
  if (list.length < 4) { sec.hidden = true; return; }
  list.forEach((a, i) => {
    const t = make('button', 'ft-tile' + (i === 0 ? ' big' : '')); t.type = 'button'; t.dataset.item = ''; t.setAttribute('aria-expanded', 'false');
    t.setAttribute('aria-label', 'مميزات ' + a.name);
    const bg = make('i', 'bg'); bg.style.backgroundImage = 'url("' + a.icon.replace(/"/g, '%22') + '")';
    t.append(bg, image(a.icon, '', i === 0 ? 112 : 64), make('b', '', a.name), make('small', '', catLabel(a.category) + ' · v' + a.version));
    if (i === 0) t.append(make('span', 'pill', 'الأكثر طلبًا'));
    t.onclick = () => openPanel(grid, t, a); grid.append(t);
  });
  sec.hidden = false;
  const rail = $('ftRail'), recent = apps.filter(a => a.date > 0 && a.icon !== PLACEHOLDER).sort((x, y) => y.date - x.date).slice(0, 14);
  rail.replaceChildren();
  if (recent.length >= 4) {
    recent.forEach(a => {
      const b = make('button'); b.type = 'button'; b.setAttribute('aria-label', 'مميزات ' + a.name);
      const d = make('div'); d.append(make('b', '', a.name), make('span', '', agoText(a.date)));
      b.append(image(a.icon, '', 52), d);
      b.onclick = () => { $('search').value = a.name; setCategory('all'); shown = PAGE; filterApps(); $('library').scrollIntoView({ behavior: REDUCED ? 'auto' : 'smooth' }); setTimeout(() => { const c = $('grid').querySelector('.app'); if (c) c.click(); }, REDUCED ? 50 : 700); };
      rail.append(b);
    });
    $('ftRecent').hidden = false;
  } else $('ftRecent').hidden = true;
}

/* ═════════ الإحصائيات والـhero الاحتياطي ═════════ */
function buildStats() {
  countUp($('heroCount'), apps.length);
  const games = apps.reduce((n, a) => n + (a.category === 'games' ? 1 : 0), 0);
  if (games) { $('statGames').hidden = false; countUp($('heroGames'), games); }
  const latest = apps.reduce((m, a) => a.date > m ? a.date : m, 0);
  if (latest) { $('statFresh').hidden = false; $('heroFresh').textContent = agoText(latest); }
  const hi = $('heroIcons');
  if (hi) { const pool = pickFeatured(9); hi.replaceChildren(...pool.map(a => image(a.icon, '', 110, true))); }
}

/* ═════════ الأقسام والبحث ═════════ */
function renderCategories() {
  const box = $('categories'); box.replaceChildren();
  const counts = { all: apps.length }; for (const a of apps) counts[a.category] = (counts[a.category] || 0) + 1;
  for (const [id, label] of groups) {
    if (id !== 'all' && !counts[id]) continue;
    const b = make('button', 'chip'); b.type = 'button'; b.dataset.cat = id; b.setAttribute('aria-pressed', String(category === id));
    b.append(icon(catIcon[id]), make('span', '', label), make('span', 'count', fmtNum(counts[id] || 0)));
    b.onclick = () => { setCategory(id, true); filterApps(); }; box.append(b);
  }
}
function setCategory(id, scroll) {
  category = id; shown = PAGE;
  document.querySelectorAll('#categories .chip').forEach(b => { const on = b.dataset.cat === id; b.setAttribute('aria-pressed', String(on)); if (on && scroll) b.scrollIntoView({ inline: 'center', block: 'nearest', behavior: REDUCED ? 'auto' : 'smooth' }); });
}
function filterApps() {
  const raw = $('search').value.trim(), q = nrm(raw); $('clear').hidden = !raw;
  let list = apps.filter(a => (category === 'all' || a.category === category) && (!q || a.hay.includes(q)));
  const sort = $('sort').value;
  if (sort === 'name') list.sort((a, b) => COLLATOR.compare(a.name, b.name));
  else if (sort === 'date') list.sort((a, b) => b.date - a.date || a.index - b.index);
  else if (sort === 'small') list.sort((a, b) => (a.size > 0 ? a.size : Infinity) - (b.size > 0 ? b.size : Infinity) || a.index - b.index);
  else if (q) {
    const rk = a => a.nname.startsWith(q) ? 0 : a.nname.includes(' ' + q) ? 1 : a.nname.includes(q) ? 2 : 3;
    list = list.map(a => [rk(a), a]).sort((x, y) => x[0] - y[0] || x[1].index - y[1].index).map(x => x[1]);
  }
  filtered = list; renderApps();
}
function nameNode(name, q) {
  const h = make('h3'); h.dir = 'auto';
  if (q) { const l = name.toLocaleLowerCase(); const i = l.length === name.length ? l.indexOf(q) : -1; if (i >= 0) { h.append(name.slice(0, i), make('mark', '', name.slice(i, i + q.length)), name.slice(i + q.length)); return h; } }
  h.textContent = name; return h;
}
function appCard(a, q) {
  const card = make('button', 'app t-' + a.category); card.type = 'button'; card.dataset.item = '';
  card.setAttribute('aria-expanded', 'false'); card.setAttribute('aria-label', 'مميزات ' + a.name);
  const copy = make('div', 'app-copy');
  const meta = make('p', 'meta');
  meta.append(icon(catIcon[a.category] || 'dots'), make('span', '', catLabel(a.category)), make('span', '', '·'), make('span', 'ver', 'v' + a.version + (sizeText(a.size) ? ' · ' + sizeText(a.size) : '')));
  const p = info(a), line = p.feats[0] || p.summary;
  const d = make('p', 'desc', line.replace(/\s+/g, ' ')); d.dir = 'auto';
  copy.append(nameNode(a.name, q), meta, d);
  const go = make('span', 'go'); go.append(icon('down'));
  card.append(image(a.icon, 'app-icon', 66), copy, go);
  card.onclick = () => openPanel($('grid'), card, a);
  return card;
}
function renderApps(append) {
  const grid = $('grid');
  if (!append && openState && openState.grid === grid) { openState.panel.remove(); openState = null; current = null; }
  const frag = document.createDocumentFragment();
  const q = $('search').value.trim().toLocaleLowerCase();
  const start = append ? grid.querySelectorAll('.app').length : 0;
  filtered.slice(start, shown).forEach(a => frag.append(appCard(a, q)));
  if (!filtered.length) {
    const empty = make('div', 'empty'); empty.append(icon('search'), make('strong', '', 'لا توجد نتائج'), make('span', '', 'جرّب اسمًا آخر أو اختر قسم «الكل».'));
    if (q || category !== 'all') { const r = make('button', 'btn', 'عرض كل المكتبة'); r.type = 'button'; r.onclick = resetFilters; empty.append(r); }
    frag.append(empty);
  }
  if (append) grid.append(frag); else grid.replaceChildren(frag);
  if (append) reflowPanel();
  grid.setAttribute('aria-busy', 'false');
  $('results').textContent = filtered.length ? fmtNum(filtered.length) + ' تطبيق ونسخة' + (q ? ' مطابقة للبحث' : '') : (q ? 'لا توجد نتائج مطابقة للبحث' : 'لا توجد تطبيقات في هذا القسم');
  $('shownLabel').textContent = filtered.length ? 'عرض ' + fmtNum(Math.min(shown, filtered.length)) + ' من ' + fmtNum(filtered.length) : '';
  const left = filtered.length - shown;
  $('more').hidden = left <= 0;
  if (left > 0) $('more').firstChild.textContent = 'عرض المزيد (' + fmtNum(Math.min(PAGE, left)) + ') ';
  $('reset').hidden = !(q || category !== 'all' || $('sort').value !== 'default');
}
function resetFilters() { $('search').value = ''; $('sort').value = 'default'; setCategory('all', true); filterApps(); }
$('reset').onclick = resetFilters;

/* رابط مباشر: #q=الاسم */
function applyHash() {
  const mt = /^#q=(.+)$/.exec(location.hash); if (!mt) return;
  try { $('search').value = decodeURIComponent(mt[1]); } catch { return; }
  shown = PAGE; filterApps();
  setTimeout(() => { $('library').scrollIntoView(); const c = $('grid').querySelector('.app'); if (c && filtered.length && filtered[0].name === $('search').value) c.click(); }, 80);
}
addEventListener('hashchange', () => { if (apps.length) applyHash(); });

/* التحكم */
$('search').oninput = () => { clearTimeout(timer); timer = setTimeout(() => { shown = PAGE; filterApps(); }, 90); };
$('search').addEventListener('keydown', e => { if (e.key === 'Escape' && $('search').value) { e.preventDefault(); $('clear').click(); } });
$('clear').onclick = () => { $('search').value = ''; shown = PAGE; filterApps(); $('search').focus(); };
$('sort').onchange = () => { shown = PAGE; filterApps(); };
$('more').onclick = () => { shown += PAGE; renderApps(true); };
document.addEventListener('keydown', e => {
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target.closest && e.target.closest('input,textarea,select,[contenteditable]')) return;
  e.preventDefault(); $('search').focus();
});

/* ═════════ تحميل المكتبة ═════════ */
function skeletons() { const g = $('grid'); g.replaceChildren(); const n = matchMedia('(max-width:760px)').matches ? 6 : 12; for (let i = 0; i < n; i++) { const s = make('div', 'skeleton'); const l = make('div', 'sk-lines'); l.append(make('b'), make('b')); s.append(make('i', 'sk-icon'), l); g.append(s); } }
async function loadApps(manual) {
  const grid = $('grid'); skeletons();
  $('more').hidden = true; $('results').textContent = 'جارٍ تحميل المكتبة…'; $('shownLabel').textContent = ''; grid.setAttribute('aria-busy', 'true');
  let data;
  const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 45000);
  try { const r = await fetch('./ipastrong.json', { cache: 'no-cache', signal: ctl.signal }); if (!r.ok) throw Error('HTTP ' + r.status); const d = await r.json(); const list = Array.isArray(d) ? d : d.apps; if (!Array.isArray(list) || !list.length) throw Error('Empty'); data = list; } catch { } finally { clearTimeout(to); }
  if (!data) {
    grid.replaceChildren();
    const empty = make('div', 'empty'); empty.append(icon('alert'), make('strong', '', 'تعذّر تحميل المكتبة'), make('span', '', 'تحقّق من اتصالك وأعد المحاولة.'));
    const retry = make('button', 'btn'); retry.type = 'button'; retry.append(icon('refresh'), make('span', '', 'إعادة المحاولة')); retry.onclick = () => loadApps(true); empty.append(retry);
    grid.append(empty); grid.setAttribute('aria-busy', 'false'); $('results').textContent = 'المكتبة غير متاحة حاليًا';
    if (manual) toast('تعذّر الوصول إلى المكتبة. أعد المحاولة.', 'err');
    return;
  }
  try {
    const extraResponse = await fetch('./nintendo-switch-games.json', { cache: 'no-cache' });
    if (extraResponse.ok) {
      const extraData = await extraResponse.json();
      if (Array.isArray(extraData.games)) {
        const baseList = Array.isArray(data) ? data : data.apps;
        data = baseList.concat(extraData.games);
      }
    }
  } catch (error) { console.warn('تعذّر تحميل قائمة الألعاب الإضافية:', error); }
  try {
    const siteResponse = await fetch('./site-extra-apps.json', { cache: 'no-cache' });
    if (siteResponse.ok) {
      const siteData = await siteResponse.json();
      if (Array.isArray(siteData.apps)) data = data.concat(siteData.apps);
    }
  } catch (error) { console.warn('تعذّر تحميل التطبيقات الإضافية:', error); }
  apps = data.map(normalize); category = 'all'; renderCategories(); filterApps(); buildStats(); buildFeatured(); applyHash();
  $('totalLabel').textContent = fmtNum(apps.length) + ' تطبيق ونسخة';
  if (manual) toast('تم تحميل المكتبة', 'ok');
}

/* ═════════ واجهة عامة ═════════ */
(function () {
  const root = document.documentElement; root.classList.add('js');
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }, { rootMargin: '0px 0px -8% 0px', threshold: .05 });
    document.querySelectorAll('.rv').forEach(el => io.observe(el));
    const links = [...document.querySelectorAll('[data-nav]')];
    const so = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) links.forEach(l => l.dataset.nav === e.target.id ? l.setAttribute('aria-current', 'true') : l.removeAttribute('aria-current')); }, { rootMargin: '-40% 0px -55% 0px' });
    ['featured', 'library', 'packages', 'faq'].forEach(id => { const s = $(id); if (s) so.observe(s); });
  } else document.querySelectorAll('.rv').forEach(el => el.classList.add('in'));
  const top = $('top'); let tk = false;
  function upd() { tk = false; const y = scrollY, h = root.scrollHeight - innerHeight; top.classList.toggle('scrolled', y > 8 && !root.classList.contains('x3d-in')); top.style.setProperty('--p', h > 0 ? Math.min(1, y / h).toFixed(4) : 0); }
  addEventListener('scroll', () => { if (!tk) { tk = true; requestAnimationFrame(upd); } }, { passive: true }); upd();
  $('year').textContent = new Date().getFullYear();
})();
loadApps();
