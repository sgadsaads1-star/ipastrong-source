(() => {
  'use strict';
  const start = async () => {
    const library = document.querySelector('#library');
    if (!library || document.querySelector('#switch-games')) return;
    try {
      const response = await fetch('./nintendo-switch-games.json', { cache: 'no-cache' });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const data = await response.json();
      if (!Array.isArray(data.games) || !data.games.length) return;
      const style = document.createElement('style');
      style.textContent = `
        #switch-games{padding:clamp(42px,6vw,76px) 0;background:linear-gradient(145deg,rgba(12,30,47,.035),transparent 65%)}
        #switch-games .sw-head{display:flex;align-items:end;justify-content:space-between;gap:18px;margin-bottom:26px}
        #switch-games .sw-kick{display:inline-flex;align-items:center;gap:8px;color:var(--accent,var(--ink-2));font-size:12px;font-weight:700;letter-spacing:.04em}
        #switch-games .sw-kick:before{content:'';width:22px;height:2px;background:currentColor;border-radius:2px}
        #switch-games .sw-title{margin:8px 0;font-size:clamp(25px,4vw,38px);font-weight:700;letter-spacing:-.04em}
        #switch-games .sw-sub{margin:0;color:var(--ink-3);font-size:14px}
        #switch-games .sw-count{white-space:nowrap;color:var(--ink-3);font-size:13px}
        #switch-games .sw-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,270px),1fr));gap:13px}
        #switch-games .sw-card{display:flex;flex-direction:column;min-width:0;padding:19px;border:1px solid var(--line,rgba(0,0,0,.09));border-radius:18px;background:var(--surface,rgba(255,255,255,.7));box-shadow:0 8px 28px rgba(0,0,0,.035);transition:transform .2s,border-color .2s}
        #switch-games .sw-card:hover{transform:translateY(-3px);border-color:var(--accent,var(--ink-3))}
        #switch-games .sw-top{display:flex;align-items:center;gap:13px;margin-bottom:15px}
        #switch-games .sw-icon{display:grid;place-items:center;flex:0 0 48px;width:48px;height:48px;border-radius:14px;background:linear-gradient(145deg,#e9f4ff,#dce9fa);color:#234d77;font-size:22px}
        #switch-games .sw-name{margin:0;font-size:15px;font-weight:700;line-height:1.5}
        #switch-games .sw-version{display:block;margin-top:3px;color:var(--ink-3);font-size:12px}
        #switch-games .sw-actions{display:flex;gap:8px;margin-top:auto;padding-top:6px}
        #switch-games .sw-actions a,#switch-games .sw-actions button{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:40px;padding:0 13px;border:1px solid var(--line,rgba(0,0,0,.1));border-radius:11px;background:transparent;color:inherit;text-decoration:none;font:inherit;font-size:12px;font-weight:700;cursor:pointer}
        #switch-games .sw-actions a{flex:1;background:var(--accent,var(--ink));color:white;border-color:transparent}
        #switch-games .sw-actions button:hover{background:rgba(120,130,140,.1)}
        @media(max-width:600px){#switch-games .sw-head{align-items:start;flex-direction:column}#switch-games .sw-card{padding:15px}}
      `;
      document.head.append(style);
      const section = document.createElement('section');
      section.id = 'switch-games';
      section.className = 'sec';
      section.setAttribute('aria-labelledby','switch-games-title');
      const wrap = document.createElement('div'); wrap.className = 'wrap';
      const head = document.createElement('div'); head.className = 'sw-head';
      const intro = document.createElement('div');
      const kick = document.createElement('span'); kick.className = 'sw-kick'; kick.textContent = 'IPA STRONG · GAMING';
      const title = document.createElement('h2'); title.className = 'sw-title'; title.id = 'switch-games-title'; title.textContent = 'ألعاب Nintendo Switch';
      const sub = document.createElement('p'); sub.className = 'sw-sub'; sub.textContent = 'مجموعة ألعاب مستقلة بروابطها المباشرة.';
      intro.append(kick,title,sub);
      const count = document.createElement('span'); count.className = 'sw-count'; count.textContent = data.games.length.toLocaleString('ar-IQ') + ' لعبة';
      head.append(intro,count);
      const grid = document.createElement('div'); grid.className = 'sw-grid';
      data.games.forEach(game => {
        const card = document.createElement('article'); card.className = 'sw-card';
        const top = document.createElement('div'); top.className = 'sw-top';
        const ico = document.createElement('span'); ico.className = 'sw-icon'; ico.textContent = '▶';
        const info = document.createElement('div');
        const name = document.createElement('h3'); name.className = 'sw-name'; name.textContent = game.name;
        const version = document.createElement('span'); version.className = 'sw-version'; version.textContent = 'الإصدار ' + game.version;
        info.append(name,version); top.append(ico,info);
        const actions = document.createElement('div'); actions.className = 'sw-actions';
        const open = document.createElement('a'); open.href = game.downloadURL; open.target = '_blank'; open.rel = 'noopener noreferrer'; open.textContent = 'فتح رابط اللعبة';
        const copy = document.createElement('button'); copy.type = 'button'; copy.textContent = 'نسخ الرابط';
        copy.addEventListener('click', async () => { try { await navigator.clipboard.writeText(game.downloadURL); copy.textContent = 'تم النسخ'; setTimeout(() => copy.textContent = 'نسخ الرابط',1600); } catch { copy.textContent = 'تعذّر النسخ'; } });
        actions.append(open,copy); card.append(top,actions); grid.append(card);
      });
      wrap.append(head,grid); section.append(wrap);
      library.parentNode.insertBefore(section,library);
    } catch (error) { console.error('Nintendo Switch games section:', error); }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once:true }); else start();
})();
