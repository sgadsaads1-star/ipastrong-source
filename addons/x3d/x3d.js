/* IPA Strong — 3D scroll intro (Three.js)
   خمس مشاهد مربوطة بالتمرير:
   1) آيفون معلّق يتمرجح   2) ثلاث أجهزة قدّام كلمة STRONG
   3) الأيقونات تنفجر + بطاقة تطبيق   4) مشهد الألعاب / مشهد التواصل
   5) الجهاز ينزل بالكيس + إيصال الباقة */
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.min.js';

const root = document.documentElement;
const section = document.getElementById('x3d');
const stage = section && section.querySelector('.x3d-stage');
const canvas = section && section.querySelector('.x3d-canvas');

function fail() { root.classList.remove('x3d-pre', 'x3d-on', 'x3d-in'); }
if (!section || !canvas) { fail(); throw new Error('x3d: missing markup'); }

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
} catch (e) { fail(); throw e; }
window.__x3dOk = true;
root.classList.remove('x3d-pre');
root.classList.add('x3d-on');

renderer.setClearColor(0x000000, 0);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
camera.position.set(0, 0, 7);

/* ── إضاءة وبيئة عاكسة بسيطة (بدون إضافات خارجية) ── */
{
  const env = new THREE.Scene();
  const room = new THREE.Mesh(new THREE.BoxGeometry(20, 20, 20), new THREE.MeshBasicMaterial({ color: 0x5a5148, side: THREE.BackSide }));
  env.add(room);
  const panel = (w, h, x, y, z, c) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide }));
    m.position.set(x, y, z); m.lookAt(0, 0, 0); env.add(m);
  };
  panel(8, 4, 0, 8, 3, 0xffffff);
  panel(4, 8, -9, 1, 2, 0xfff1e0);
  panel(4, 8, 9, 0, -1, 0xd8f2ff);
  panel(10, 3, 0, -3, 9, 0xffffff);
  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(env, 0.04).texture;
  pm.dispose();
}
scene.add(new THREE.HemisphereLight(0xfff6ec, 0x6b5a4a, 0.7));
const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(-3, 4, 5); scene.add(key);
const rim = new THREE.DirectionalLight(0xbfe9ff, 1.1); rim.position.set(4, 1, -3); scene.add(rim);

/* ── أدوات ── */
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = t => t * t * (3 - 2 * t);
const seg = (p, a, b) => smooth(clamp((p - a) / (b - a)));
const lerp = (a, b, t) => a + (b - a) * t;
function rrShape(w, h, r) {
  const s = new THREE.Shape(), x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.absarc(x + w - r, y + r, r, -Math.PI / 2, 0);
  s.lineTo(x + w, y + h - r); s.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2);
  s.lineTo(x + r, y + h); s.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
  s.lineTo(x, y + r); s.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5);
  return s;
}
function rrPath(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function loadImg(src) {
  return new Promise(ok => { const i = new Image(); i.decoding = 'async'; i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; });
}

/* ── الأيقونات (من مجلد الموقع نفسه حتى ما تصير مشاكل CORS) ── */
const BASE = new URL('../../', import.meta.url).href;
const ICONS = {
  whatsapp: '37e449a3424d1d566a4ff979', whitegram: 'b9762923f3350fc73b4578f7', beegram: '8fa7843436df6aba14d85580', teleceres: 'dd71b0461bd967c8727fa585',
  pubg: 'f4ef1f4be30e8b0dde87f57e', pool: '56f24ed3716abb73a411d023', subway: '4f423d23e201f8ea1416b874', parking: '6123c85737735b9e30686f2f',
  minecraft: '967d45e7874109c6cfdb81c9', pes: '0334e85b0dfbdc96d11526a5', toca: 'ec8b0a7c4f72e67abc510ae5',
  netflix: '6d4e32b2d9c57f267db54603', hitv: '84c4424254e22c03ec812fe5', cinemana: '2bf97cf22334c8fac1f30b25', cinemana5: 'd3ed2e2d7e4bd126adba62eb', videostar: 'f6b3362d516675ded8408239'
};
const LABEL = {
  whatsapp: 'WhatsApp', whitegram: 'Whitegram', beegram: 'Beegram', teleceres: 'Teleceres', pubg: 'PUBG', pool: '8 Ball', subway: 'Subway',
  parking: 'Parking', minecraft: 'Minecraft', pes: 'PES', toca: 'Toca', netflix: 'Netflix', hitv: 'HiTV', cinemana: 'سينمانا', cinemana5: 'سينمانا', videostar: 'VideoStar'
};
const GAMES = ['pubg', 'pool', 'subway', 'parking', 'minecraft', 'pes', 'toca'];
const SOCIAL = ['whatsapp', 'whitegram', 'beegram', 'teleceres'];
const MEDIA = ['netflix', 'hitv', 'cinemana', 'videostar', 'cinemana5'];
const imgs = {};

/* ── شاشات الآيفون (Canvas) ── */
const PH = { w: 0.74, h: 1.52, r: 0.13, d: 0.05, bev: 0.022 };
const SCR = { w: PH.w - 0.035, h: PH.h - 0.035 };
const CW = 640, CH = Math.round(CW * SCR.h / SCR.w), CR = CW * (PH.r - 0.012) / SCR.w;
const FONT = '"Readex Pro","IBM Plex Sans Arabic",-apple-system,sans-serif';

function screenCanvas() { const c = document.createElement('canvas'); c.width = CW; c.height = CH; return c; }
function frame(ctx, top, bottom) {
  ctx.clearRect(0, 0, CW, CH); ctx.save(); rrPath(ctx, 0, 0, CW, CH, CR); ctx.clip();
  const g = ctx.createLinearGradient(0, 0, CW * .4, CH); g.addColorStop(0, top); g.addColorStop(1, bottom);
  ctx.fillStyle = g; ctx.fillRect(0, 0, CW, CH);
}
function statusBar(ctx, light = true) {
  ctx.fillStyle = light ? '#fff' : '#111'; ctx.font = `600 30px ${FONT}`; ctx.textAlign = 'left'; ctx.direction = 'ltr';
  ctx.fillText('9:41', 64, 66);
  ctx.fillRect(CW - 112, 44, 46, 22); ctx.fillRect(CW - 64, 50, 4, 10);
  ctx.fillStyle = '#000'; rrPath(ctx, CW / 2 - 92, 24, 184, 54, 27); ctx.fill();
}
function icon(ctx, k, x, y, s, label, light = true) {
  ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 6;
  rrPath(ctx, x, y, s, s, s * .225); ctx.fillStyle = '#222'; ctx.fill(); ctx.restore();
  if (imgs[k]) { ctx.save(); rrPath(ctx, x, y, s, s, s * .225); ctx.clip(); ctx.drawImage(imgs[k], x, y, s, s); ctx.restore(); }
  if (label) { ctx.fillStyle = light ? 'rgba(255,255,255,.92)' : '#222'; ctx.font = `500 ${Math.round(s * .19)}px ${FONT}`; ctx.textAlign = 'center'; ctx.direction = 'ltr'; ctx.fillText(LABEL[k], x + s / 2, y + s + s * .3); }
}
function drawHome(c, tint) {
  const ctx = c.getContext('2d');
  frame(ctx, tint[0], tint[1]);
  const glow = ctx.createRadialGradient(CW * .8, CH * .2, 10, CW * .8, CH * .2, CW); glow.addColorStop(0, tint[2]); glow.addColorStop(1, 'transparent');
  ctx.fillStyle = glow; ctx.fillRect(0, 0, CW, CH);
  statusBar(ctx);
  // ودجت المتجر
  ctx.save(); rrPath(ctx, 40, 120, CW - 80, 250, 44); ctx.fillStyle = 'rgba(255,255,255,.14)'; ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,.18)'; ctx.lineWidth = 2; ctx.stroke(); ctx.restore();
  if (imgs.logo) { ctx.save(); rrPath(ctx, CW - 80 - 140 + 20, 150, 120, 120, 28); ctx.clip(); ctx.drawImage(imgs.logo, CW - 200, 150, 120, 120); ctx.restore(); }
  ctx.fillStyle = '#fff'; ctx.direction = 'ltr'; ctx.textAlign = 'left';
  ctx.font = `700 40px ${FONT}`; ctx.fillText('IPA STRONG', 76, 196);
  ctx.font = `500 24px ${FONT}`; ctx.fillStyle = 'rgba(255,255,255,.75)'; ctx.fillText('Library  •  Signed  •  Ready', 76, 238);
  ctx.fillStyle = 'rgba(255,255,255,.95)'; rrPath(ctx, 76, 280, 190, 56, 28); ctx.fill();
  ctx.fillStyle = '#0b1118'; ctx.font = `600 24px ${FONT}`; ctx.textAlign = 'center'; ctx.fillText('Open', 171, 317);
  // شبكة
  const order = [...GAMES.slice(0, 4), ...SOCIAL, ...MEDIA.slice(0, 4), 'toca', 'pes', 'minecraft', 'cinemana5'];
  const s = 112, gap = (CW - 4 * s) / 5;
  order.slice(0, 16).forEach((k, i) => icon(ctx, k, gap + (i % 4) * (s + gap), 420 + Math.floor(i / 4) * (s + 74), s, true));
  // دوك
  ctx.save(); rrPath(ctx, 28, CH - 190, CW - 56, 160, 56); ctx.fillStyle = 'rgba(255,255,255,.2)'; ctx.fill(); ctx.restore();
  ['whatsapp', 'pubg', 'netflix', 'teleceres'].forEach((k, i) => icon(ctx, k, gap + i * (s + gap), CH - 166, s));
  ctx.restore();
}
function drawList(c, title, kicker, keys, tint, accent) {
  const ctx = c.getContext('2d');
  frame(ctx, tint[0], tint[1]);
  statusBar(ctx);
  ctx.fillStyle = 'rgba(255,255,255,.7)'; ctx.font = `600 24px ${FONT}`; ctx.direction = 'rtl'; ctx.textAlign = 'right';
  ctx.fillText(kicker, CW - 52, 156);
  ctx.fillStyle = '#fff'; ctx.font = `700 68px ${FONT}`; ctx.fillText(title, CW - 52, 232);
  // بطاقة مميزة
  const k0 = keys[0];
  ctx.save(); rrPath(ctx, 40, 270, CW - 80, 380, 44); ctx.clip();
  if (imgs[k0]) { ctx.filter = 'blur(26px) saturate(1.4)'; ctx.drawImage(imgs[k0], -60, 160, CW + 120, CW + 120); ctx.filter = 'none'; }
  ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.fillRect(40, 270, CW - 80, 380); ctx.restore();
  icon(ctx, k0, CW / 2 - 100, 320, 200);
  ctx.fillStyle = '#fff'; ctx.font = `700 40px ${FONT}`; ctx.textAlign = 'center'; ctx.direction = 'ltr'; ctx.fillText(LABEL[k0] + ' +', CW / 2, 590);
  // قائمة
  keys.slice(1, 6).forEach((k, i) => {
    const y = 700 + i * 136;
    icon(ctx, k, CW - 52 - 104, y, 104);
    ctx.direction = 'ltr'; ctx.textAlign = 'right'; ctx.fillStyle = '#fff'; ctx.font = `600 32px ${FONT}`;
    ctx.fillText(LABEL[k], CW - 180, y + 46);
    ctx.fillStyle = 'rgba(255,255,255,.6)'; ctx.font = `500 22px ${FONT}`; ctx.direction = 'rtl'; ctx.fillText('نسخة بمميزات إضافية', CW - 180, y + 82);
    ctx.fillStyle = accent; rrPath(ctx, 52, y + 26, 130, 54, 27); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = `700 24px ${FONT}`; ctx.textAlign = 'center'; ctx.fillText('تثبيت', 117, y + 62);
    if (i < 4) { ctx.fillStyle = 'rgba(255,255,255,.12)'; ctx.fillRect(52, y + 120, CW - 104, 2); }
  });
  ctx.restore();
}
function drawBack(color, accent) {
  const c = document.createElement('canvas'); c.width = 320; c.height = Math.round(320 * PH.h / PH.w);
  const ctx = c.getContext('2d'), W = c.width, H = c.height;
  ctx.fillStyle = color; ctx.fillRect(0, 0, W, H);
  const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, 'rgba(255,255,255,.14)'); g.addColorStop(.5, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(0,0,0,.18)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // كاميرا
  ctx.fillStyle = 'rgba(0,0,0,.22)'; rrPath(ctx, W - 150, 24, 126, 126, 34); ctx.fill();
  [[W - 115, 60], [W - 115, 114], [W - 60, 87]].forEach(([x, y]) => { ctx.beginPath(); ctx.arc(x, y, 22, 0, 7); ctx.fillStyle = '#0d0f12'; ctx.fill(); ctx.beginPath(); ctx.arc(x, y, 11, 0, 7); ctx.fillStyle = '#26303d'; ctx.fill(); });
  ctx.fillStyle = accent; ctx.font = `700 34px ${FONT}`; ctx.textAlign = 'center'; ctx.direction = 'ltr'; ctx.fillText('IPA STRONG', W / 2, H / 2 + 12);
  return c;
}

/* ── تصنيع جهاز ── */
const bodyGeo = (() => {
  const g = new THREE.ExtrudeGeometry(rrShape(PH.w - PH.bev * 2, PH.h - PH.bev * 2, PH.r - PH.bev), {
    depth: PH.d, bevelEnabled: true, bevelThickness: PH.bev, bevelSize: PH.bev, bevelSegments: 6, curveSegments: 24
  });
  g.translate(0, 0, -PH.d / 2); return g;
})();
const screenGeo = new THREE.PlaneGeometry(SCR.w, SCR.h);
const backGeo = new THREE.PlaneGeometry(PH.w - 0.02, PH.h - 0.02);
const FZ = PH.d / 2 + PH.bev + 0.0015;
function makePhone(frameColor, backColor, accent, screen) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(bodyGeo, new THREE.MeshStandardMaterial({ color: frameColor, metalness: .85, roughness: .28 }));
  const tex = new THREE.CanvasTexture(screen); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const scr = new THREE.Mesh(screenGeo, new THREE.MeshBasicMaterial({ map: tex, transparent: true, toneMapped: false }));
  scr.position.z = FZ;
  const glass = new THREE.Mesh(screenGeo, new THREE.MeshPhysicalMaterial({ color: 0xffffff, transparent: true, opacity: .08, roughness: 0, metalness: 0, clearcoat: 1 }));
  glass.position.z = FZ + 0.001;
  const btex = new THREE.CanvasTexture(drawBack(backColor, accent)); btex.colorSpace = THREE.SRGBColorSpace;
  const back = new THREE.Mesh(backGeo, new THREE.MeshStandardMaterial({ map: btex, metalness: .3, roughness: .35 }));
  back.position.z = -FZ; back.rotation.y = Math.PI;
  g.add(body, scr, glass, back);
  g.userData = { scr, tex };
  return g;
}

/* ── أيقونات ثلاثية الأبعاد ── */
const TILE = 0.34;
const tileGeo = (() => {
  const g = new THREE.ExtrudeGeometry(rrShape(TILE, TILE, TILE * .225), { depth: .03, bevelEnabled: true, bevelThickness: .018, bevelSize: .018, bevelSegments: 4, curveSegments: 14 });
  g.translate(0, 0, -.015);
  const pos = g.attributes.position, uv = g.attributes.uv, S = TILE + .036;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) / S + .5, pos.getY(i) / S + .5);
  return g;
})();
const tileSide = new THREE.MeshStandardMaterial({ color: 0xf3f3f3, metalness: .1, roughness: .35 });
function makeTile(k) {
  const t = new THREE.Texture(imgs[k]); t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; t.anisotropy = 4;
  const face = new THREE.MeshStandardMaterial({ map: t, roughness: .32, metalness: .05 });
  return new THREE.Mesh(tileGeo, [face, tileSide]);
}

/* ── كيس الباقة ── */
function makeBag() {
  const g = new THREE.Group(), W = 1.35, H = 1.45, D = .62;
  const c = document.createElement('canvas'); c.width = 512; c.height = 550;
  const x = c.getContext('2d');
  x.fillStyle = '#0d1520'; x.fillRect(0, 0, 512, 550);
  const gr = x.createLinearGradient(0, 0, 512, 550); gr.addColorStop(0, 'rgba(79,214,255,.18)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = gr; x.fillRect(0, 0, 512, 550);
  x.fillStyle = '#eaf6fb'; x.textAlign = 'center'; x.direction = 'ltr';
  x.font = `700 74px ${FONT}`; x.fillText('ipa', 256, 290); x.font = `700 92px ${FONT}`; x.fillText('strong', 256, 380);
  x.fillStyle = '#4fd6ff'; x.font = `600 22px ${FONT}`; x.fillText('S I G N E D  ·  R E A D Y', 256, 450);
  const ft = new THREE.CanvasTexture(c); ft.colorSpace = THREE.SRGBColorSpace;
  const paper = new THREE.MeshStandardMaterial({ color: 0x0d1520, roughness: .78, metalness: .05, side: THREE.DoubleSide });
  const front = new THREE.MeshStandardMaterial({ map: ft, roughness: .7, metalness: .05, side: THREE.DoubleSide });
  const hidden = new THREE.MeshBasicMaterial({ visible: false });
  const box = new THREE.Mesh(new THREE.BoxGeometry(W, H, D), [paper, paper, hidden, paper, front, paper]);
  g.add(box);
  const cord = new THREE.MeshStandardMaterial({ color: 0xd9cfc2, roughness: .9 });
  [-.18, .18].forEach(z => {
    const h = new THREE.Mesh(new THREE.TorusGeometry(.3, .016, 10, 40, Math.PI), cord);
    h.position.set(0, H / 2, z); g.add(h);
  });
  return g;
}

/* ── تحميل وبناء ── */
const order = Object.keys(ICONS);
const loaded = await Promise.all([
  loadImg(BASE + 'source-icon.jpeg'),
  ...order.map(k => loadImg(BASE + 'assets/app-icons/' + ICONS[k] + '.png'))
]);
imgs.logo = loaded[0];
order.forEach((k, i) => { if (loaded[i + 1]) imgs[k] = loaded[i + 1]; });
try { await document.fonts.ready; } catch {}

const scrHome = screenCanvas(); drawHome(scrHome, ['#07202d', '#04070c', 'rgba(79,214,255,.55)']);
const scrGames = screenCanvas(); drawList(scrGames, 'ألعاب', 'قسم الألعاب', GAMES, ['#5a0a12', '#170306'], '#e0283c');
const scrSocial = screenCanvas(); drawList(scrSocial, 'تواصل', 'نسخ بلس', SOCIAL.concat(MEDIA.slice(0, 2)), ['#043d33', '#021512'], '#0aa37f');
const scrHome2 = screenCanvas(); drawHome(scrHome2, ['#2a0d33', '#07040c', 'rgba(255,120,200,.45)']);
const scrHome3 = screenCanvas(); drawHome(scrHome3, ['#3a1c05', '#0c0603', 'rgba(255,170,70,.5)']);

const P0 = makePhone(0x2a3240, '#1d2530', '#4fd6ff', scrHome);
const P1 = makePhone(0x9fdff2, '#7fcfe6', '#0b1118', scrHome2);
const P2 = makePhone(0xe8513f, '#e24a3a', '#fff3ea', scrHome3);
const string = new THREE.Mesh(new THREE.CylinderGeometry(.004, .004, 4, 6), new THREE.MeshBasicMaterial({ color: 0x2b2622 }));
string.position.y = PH.h / 2 + 2; P0.add(string);
scene.add(P0, P1, P2);
const screens = { home: scrHome, games: scrGames, social: scrSocial };
let curScreen = 'home';
function setScreen(name) {
  if (name === curScreen) return; curScreen = name;
  P0.userData.tex.image = screens[name]; P0.userData.tex.needsUpdate = true;
}

const bag = makeBag(); scene.add(bag);

// مجموعات الأيقونات
const rand = (() => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
function tileSet(keys, n, spread) {
  return Array.from({ length: n }, (_, i) => {
    const k = keys[i % keys.length]; if (!imgs[k]) return null;
    const m = makeTile(k); scene.add(m);
    const a = rand() * Math.PI * 2, r = spread[0] + rand() * spread[1];
    return {
      m, k,
      tx: Math.cos(a) * r * 1.5, ty: Math.sin(a) * r * .9, tz: -1.6 + rand() * 3.2,
      rx: (rand() - .5) * 2.4, ry: (rand() - .5) * 2.4, rz: (rand() - .5) * 2,
      s: .7 + rand() * .7, ph: rand() * 10, sp: .5 + rand()
    };
  }).filter(Boolean);
}
const burst = tileSet(order, 22, [1.1, 1.6]);
const gamesT = tileSet(GAMES, 12, [1.25, 1.2]);
const socialT = tileSet(SOCIAL.concat(MEDIA), 12, [1.25, 1.2]);
section.classList.add('ready');

/* ── مسارات المشاهد (keyframes) ── */
// [p, x, y, z, rx, ry, rz, scale]
const K0 = [
  [0, 0, .12, 0, 0, 0, 0, .82], [.07, 0, .12, 0, 0, 0, 0, .82],
  [.19, 0, -.16, .25, -.08, -.3, -.24, 1], [.27, 0, -.2, .25, -.06, -.18, -.2, 1],
  [.37, -.95, 0, .6, 0, .4, .06, 1.08], [.43, -.95, .02, .6, 0, .28, .04, 1.05],
  [.50, 0, 0, .55, -.08, -.32, .5, 1.04], [.57, 0, .06, .55, -.05, .1, .58, 1.04],
  [.645, 0, 0, .55, -.05, .3, -.46, 1.04], [.73, 0, .05, .55, -.06, -.05, -.52, 1.04],
  [.83, -1.05, 1.05, .05, .25, .4, .12, .74], [.93, -1.05, -.08, .05, .06, .12, .04, .74], [1, -1.05, -.1, .05, .06, .1, .04, .74]
];
const K1 = [[0, -1.6, -3.4, -.3, 0, .3, .4, 1], [.08, -1.6, -3.4, -.3, 0, .3, .4, 1], [.2, -1.38, -.16, -.35, -.05, .35, .36, 1], [.28, -1.42, -.08, -.35, -.05, .45, .32, 1], [.37, -3.8, 2, -.2, .6, 1.2, 1.3, 1]];
const K2 = [[0, 1.6, -3.6, -.3, 0, -.3, -.1, 1], [.09, 1.6, -3.6, -.3, 0, -.3, -.1, 1], [.21, 1.38, 0, -.35, -.06, -.42, -.14, 1], [.29, 1.4, .06, -.35, -.06, -.55, -.1, 1], [.37, 3.8, 2.4, -.2, .5, -1.2, -1, 1]];
function sample(K, p) {
  if (p <= K[0][0]) return K[0].slice(1);
  for (let i = 1; i < K.length; i++) if (p <= K[i][0]) {
    const a = K[i - 1], b = K[i], t = smooth((p - a[0]) / (b[0] - a[0]));
    return a.slice(1).map((v, j) => lerp(v, b[j + 1], t));
  }
  return K[K.length - 1].slice(1);
}

/* ── الحجم وتكييف الموبايل ── */
let vw = 1, vh = 1, fx = 1, ks = 1, portrait = false;
function resize() {
  const r = stage.getBoundingClientRect(); vw = r.width; vh = r.height;
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, vw < 760 ? 2 : 1.75));
  renderer.setSize(vw, vh, false);
  camera.aspect = vw / vh; camera.updateProjectionMatrix();
  const a = vw / vh; portrait = a < .85;
  fx = clamp(a / 1.75, .38, 1);         // نضغط المسافات الأفقية
  ks = clamp(a / 1.15, .66, 1);          // نصغّر المجسمات على الشاشات الطويلة
}
addEventListener('resize', resize, { passive: true }); resize();

/* ── عناصر الواجهة ── */
const ui = {};
section.querySelectorAll('[data-x]').forEach(el => { ui[el.dataset.x] = el; });
const bgEl = section.querySelector('.x3d-bg');
const BG = [[0, '#f1ece4'], [.27, '#f1ece4'], [.36, '#f4dccb'], [.43, '#f4dccb'], [.49, '#fbd2d0'], [.58, '#fbd2d0'], [.645, '#cfeee5'], [.74, '#cfeee5'], [.82, '#efe9e1'], [1, '#efe9e1']];
const ca = new THREE.Color(), cb = new THREE.Color();
function bgAt(p) {
  for (let i = 1; i < BG.length; i++) if (p <= BG[i][0]) { const t = smooth((p - BG[i - 1][0]) / (BG[i][0] - BG[i - 1][0])); return '#' + ca.set(BG[i - 1][1]).lerp(cb.set(BG[i][1]), t).getHexString(); }
  return BG[BG.length - 1][1];
}
function setO(el, o, extra) {
  if (!el) return; el.style.setProperty('--o', o.toFixed(3));
  if (o < .02) el.setAttribute('data-off', ''); else el.removeAttribute('data-off');
  if (extra) for (const k in extra) el.style.setProperty(k, extra[k]);
}
const win = (p, a, b, c, d) => seg(p, a, b) * (1 - seg(p, c, d));

// عداد التطبيقات من السكربت الأصلي
const countEl = document.getElementById('heroCount'), gamesEl = document.getElementById('heroGames');
const mCount = section.querySelector('[data-count]'), mGames = section.querySelector('[data-games]');
function syncStats() {
  if (countEl && mCount && /[0-9٠-٩]/.test(countEl.textContent)) mCount.textContent = countEl.textContent;
  if (gamesEl && mGames && /[0-9٠-٩]/.test(gamesEl.textContent)) mGames.textContent = gamesEl.textContent;
}
if (countEl) new MutationObserver(syncStats).observe(countEl, { childList: true, characterData: true, subtree: true });
if (gamesEl) new MutationObserver(syncStats).observe(gamesEl, { childList: true, characterData: true, subtree: true });
syncStats();

/* ── التمرير ── */
let target = 0, prog = 0, inView = true, raf = 0;
function readScroll() {
  const r = section.getBoundingClientRect();
  const total = r.height - vh;
  target = clamp(-r.top / Math.max(1, total));
  root.classList.toggle('x3d-in', r.top < 10 && r.bottom > vh * .55);
}
addEventListener('scroll', readScroll, { passive: true }); readScroll();
new IntersectionObserver(es => { inView = es[0].isIntersecting; if (inView && !raf) raf = requestAnimationFrame(tick); }, { rootMargin: '100px' }).observe(section);

function place(obj, v, ex = 0, ey = 0) {
  obj.position.set(v[0] * fx + ex, v[1] + ey, v[2]);
  obj.rotation.set(v[3], v[4], v[5]);
  obj.scale.setScalar(v[6] * ks);
}

const clock = new THREE.Clock();
function tick() {
  raf = 0;
  if (!inView) return;
  const t = clock.getElapsedTime();
  prog += (target - prog) * 0.085;
  if (Math.abs(target - prog) < 1e-4) prog = target;
  const p = prog;

  /* الأجهزة */
  const hang = 1 - seg(p, .05, .14);
  const v0 = sample(K0, p);
  place(P0, v0, Math.sin(t * .9) * .05 * hang, Math.sin(t * 1.3) * .015);
  P0.rotation.y += Math.sin(t * .55) * .7 * hang + Math.sin(t * .8) * .05;
  P0.rotation.z += Math.sin(t * .9) * .05 * hang;
  P0.rotation.x += Math.sin(t * .7) * .02;
  string.visible = hang > .01;
  if (portrait) P0.position.y += lerp(-.18, 0, seg(p, .76, .84)) * (p > .3 ? 1 : 0);

  const show12 = p > .06 && p < .4;
  P1.visible = P2.visible = show12;
  if (show12) {
    place(P1, sample(K1, p), 0, Math.sin(t * 1.1 + 1) * .03); P1.rotation.y += Math.sin(t * .6 + 2) * .06;
    place(P2, sample(K2, p), 0, Math.sin(t * 1.2 + 3) * .03); P2.rotation.y += Math.sin(t * .7 + 1) * .06;
  }
  setScreen(p < .455 ? 'home' : p < .605 ? 'games' : p < .79 ? 'social' : 'home');

  /* الكيس */
  const bIn = seg(p, .76, .87);
  bag.visible = bIn > 0;
  if (bag.visible) {
    bag.position.set(-1.05 * fx, lerp(-4.2, -.74, bIn) + Math.sin(t) * .01 - (portrait ? .18 : 0), -.05);
    bag.rotation.set(.08, lerp(.9, .32, bIn) + Math.sin(t * .5) * .03, lerp(-.3, .02, bIn));
    bag.scale.setScalar(ks * .95);
  }

  /* الأيقونات: انفجار */
  const bE = seg(p, .29, .4), bO = 1 - seg(p, .41, .47);
  for (const o of burst) {
    const on = bE * bO; o.m.visible = on > .002;
    if (!o.m.visible) continue;
    const drift = (p - .35) * 3;
    o.m.position.set(P0.position.x + (o.tx * fx * 1.3 - P0.position.x * .6) * bE, P0.position.y + o.ty * bE + Math.sin(t * o.sp + o.ph) * .05 - drift * o.tz * .3, lerp(P0.position.z, o.tz, bE));
    o.m.rotation.set(o.rx * .45 * bE + Math.sin(t * .5 + o.ph) * .25, o.ry * .45 * bE + Math.sin(t * .4 + o.ph) * .3, o.rz * bE);
    o.m.scale.setScalar(Math.max(.001, on * o.s * ks * 1.5 * (.5 + .5 * bE)));
  }
  /* الأيقونات: مشاهد الأقسام */
  const groupsT = [[gamesT, .43, .5, .59, .655, .52], [socialT, .59, .655, .745, .8, .69]];
  for (const [arr, a, b, c, d, mid] of groupsT) {
    const on = win(p, a, b, c, d);
    for (const o of arr) {
      o.m.visible = on > .002; if (!o.m.visible) continue;
      const par = (p - mid) * (2 + o.tz) * 1.6;
      o.m.position.set(o.tx * fx * 1.35, o.ty * 1.25 - par + Math.sin(t * o.sp + o.ph) * .06, o.tz);
      o.m.rotation.set(o.rx + Math.sin(t * .4 + o.ph) * .3, o.ry + t * .3 * o.sp, o.rz);
      o.m.scale.setScalar(Math.max(.001, on * o.s * ks));
    }
  }

  /* الواجهة */
  bgEl.style.backgroundColor = bgAt(p);
  setO(ui.hint, 1 - seg(p, .02, .06));
  setO(ui.brand, win(p, .1, .17, .27, .32));
  setO(ui.meta, win(p, .14, .2, .27, .32));
  setO(ui.word1, win(p, .07, .18, .38, .44), { '--ty': `${(1 - seg(p, .07, .18)) * 80 - seg(p, .3, .44) * 60}px`, '--sc': (1 + seg(p, .27, .44) * .25).toFixed(3) });
  setO(ui.card, win(p, .33, .38, .43, .47));
  const gW = win(p, .44, .5, .59, .645), sW = win(p, .6, .655, .745, .8);
  setO(ui.word2, gW, { '--ty': `${(.52 - p) * 600}px`, '--sc': (.92 + gW * .08).toFixed(3) });
  setO(ui.word3, sW, { '--ty': `${(.69 - p) * 600}px`, '--sc': (.92 + sW * .08).toFixed(3) });
  setO(ui.games, win(p, .47, .51, .58, .62)); setO(ui.num2, gW);
  setO(ui.social, win(p, .63, .67, .74, .78)); setO(ui.num3, sW);
  setO(ui.bag, seg(p, .84, .91));
  setO(ui.receipt, seg(p, .89, .97));
  section.style.setProperty('--p', p.toFixed(4));

  renderer.render(scene, camera);
  raf = requestAnimationFrame(tick);
}
raf = requestAnimationFrame(tick);
