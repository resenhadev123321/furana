/* Furana — Quadro de Investigação (integrado). Persistência em /api/investigacao. */
(() => {
  const T = window.Trabalho;
  const root = () => document.getElementById('v-inv');
  const $ = s => root()?.querySelector(s) || document.querySelector(s);
  const $$ = s => [...(root()?.querySelectorAll(s) || document.querySelectorAll(s))];

  const KEY = 'quadro-investigacao-v1';
  let S = { cards: [], links: [] };
  let sel = null, tmp = null, z = 1, timer = null, forceFile = false;
  // pan & zoom
  let scale = 1, panX = 0, panY = 0, panning = false, panStart = null;

  const uid = () => Math.random().toString(36).slice(2, 9);
  const byId = id => S.cards.find(c => c.id === id);

  const TPL = {
    nota: { n: 'Nota', f: [['b', 'Escreva sua nota…']] },
    foto: { n: 'Foto', f: [['cap', 'Legenda ou nome']] },
    site: { n: 'Site', f: [['t', 'Título do site'], ['u', 'https://…']] },
    email: { n: 'E-mail', f: [['de', 'De: remetente'], ['s', 'Assunto'], ['b', 'Mensagem…']] },
    arquivo: { n: 'Arquivo', f: [['name', 'Nome do arquivo'], ['size', 'Tamanho'], ['note', 'Observações…']] },
  };

  async function carregar() {
    try {
      const r = await fetch('/api/investigacao');
      if (r.ok) { const j = await r.json(); if (j && Array.isArray(j.cards) && Array.isArray(j.links)) S = j; }
    } catch {}
    if (!S.cards.length) {
      S = { cards: [{ id: uid(), t: 'nota', r: 0, d: { b: 'Caso nº 001\nComece por aqui: crie cartões na barra acima e ligue-os com os alfinetes.' }, x: 120, y: 120 }], links: [] };
    }
    renderAll();
  }

  function salvar() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      fetch('/api/investigacao', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(S) }).catch(() => {});
    }, 300);
  }

  function mk(c) {
    const el = document.createElement('div');
    el.className = 'inv-card ' + c.t;
    el.dataset.id = c.id;
    el.style.cssText = `left:${c.x}px;top:${c.y}px;transform:rotate(${c.r}deg)`;
    el.innerHTML = '<div class="inv-pin" title="Arraste para ligar"></div><button class="inv-del" title="Remover cartão">✕</button><div class="inv-hd"></div>'
      + (c.t === 'foto' ? '<img draggable="false" alt="">' : '')
      + TPL[c.t].f.map(([k, p]) => `<div class="inv-f inv-f-${k}" contenteditable="plaintext-only" data-k="${k}"></div>`).join('')
      + (c.t === 'site' ? '<a class="inv-go">abrir site</a>' : '');
    el.querySelector('.inv-hd').textContent = TPL[c.t].n;
    if (c.t === 'foto' && c.d.img) el.querySelector('img').src = c.d.img;
    TPL[c.t].f.forEach(([k, p]) => { const f = el.querySelector('.inv-f-' + k); f.dataset.ph = p; f.textContent = c.d[k] || ''; });
    root().querySelector('#inv-board').appendChild(el);
    return el;
  }

  function add(t, d = {}, x, y) {
    const w = root().querySelector('#inv-wrap');
  // Quadro "infinito": novos cartões aparecem no centro da vista atual (coordenadas locais).
  const cx = (w.clientWidth / 2 - panX) / scale;
  const cy = (w.clientHeight / 2 - panY) / scale;
  const c = { id: uid(), t, r: +(Math.random() * 4 - 2).toFixed(1), d,
      x: Math.round(x ?? (cx - 100 + Math.random() * 80 - 40)),
      y: Math.round(y ?? (cy - 90 + Math.random() * 80 - 40)) };
    S.cards.push(c); mk(c); draw(); salvar(); return c;
  }

  function pt(id) { const c = byId(id), el = root().querySelector(`[data-id="${id}"]`); return [c.x + el.offsetWidth / 2, c.y + 1]; }
  function path(a, b) { const d = Math.hypot(b[0] - a[0], b[1] - a[1]), sag = Math.min(90, d * .18) + 15; return `M${a[0]} ${a[1]}Q${(a[0] + b[0]) / 2} ${(a[1] + b[1]) / 2 + sag} ${b[0]} ${b[1]}`; }
  function draw() {
    const svg = root().querySelector('#inv-svg');
    let h = '';
    for (const l of S.links) {
      if (!byId(l.a) || !byId(l.b)) continue;
      const d = path(pt(l.a), pt(l.b));
      h += `<g data-l="${l.id}"><path class="inv-hit" d="${d}"/><path class="inv-str${sel === l.id ? ' sel' : ''}" d="${d}"/></g>`;
    }
    if (tmp) h += `<path class="inv-str tmp" d="${path(pt(tmp.a), [tmp.x, tmp.y])}"/>`;
    svg.innerHTML = h;
    const cut = root().querySelector('#inv-cut'); if (cut) cut.disabled = !sel;
  }
  function renderAll() {
    const board = root().querySelector('#inv-board');
    board.querySelectorAll('.inv-card').forEach(e => e.remove());
    S.cards.forEach(mk); sel = null; draw();
    applyTransform();
  }
  function applyTransform() {
    const board = root()?.querySelector('#inv-board');
    if (board) board.style.transform = `translate(${panX}px, ${panY}px) scale(${scale})`;
  }
  function rel(e) {
    const b = root().querySelector('#inv-board').getBoundingClientRect();
    // converte pixels renderizados (com pan+zoom) para coordenadas locais do quadro
    return [(e.clientX - b.left) / scale, (e.clientY - b.top) / scale];
  }

  function bindEvents() {
    const board = root().querySelector('#inv-board');
    const wrap = root().querySelector('#inv-wrap');
    const svg = root().querySelector('#inv-svg');

    board.addEventListener('pointerdown', e => {
      if (e.target.closest('#inv-svg')) return;
      const el = e.target.closest('.inv-card');
      if (!el) { if (sel) { sel = null; draw(); } return; }
      const c = byId(el.dataset.id);
      if (e.target.closest('.inv-pin')) {
        e.preventDefault(); const pin = e.target.closest('.inv-pin'); pin.setPointerCapture(e.pointerId);
        tmp = { a: c.id, x: 0, y: 0 };
        const mv = ev => { [tmp.x, tmp.y] = rel(ev); draw(); };
        const up = ev => { pin.removeEventListener('pointermove', mv); pin.removeEventListener('pointerup', up);
          const t = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.inv-card');
          if (t && t.dataset.id !== c.id && !S.links.some(l => (l.a === c.id && l.b === t.dataset.id) || (l.b === c.id && l.a === t.dataset.id)))
            S.links.push({ id: uid(), a: c.id, b: t.dataset.id });
          tmp = null; draw(); salvar(); };
        pin.addEventListener('pointermove', mv); pin.addEventListener('pointerup', up); mv(e); return;
      }
      if (e.target.closest('.inv-f,.inv-del,.inv-go')) return;
      el.style.zIndex = ++z; el.setPointerCapture(e.pointerId);
      const [px, py] = rel(e), ox = px - c.x, oy = py - c.y;
      const mv = ev => { const [x, y] = rel(ev); c.x = Math.max(0, Math.min(19800, x - ox)); c.y = Math.max(0, Math.min(14800, y - oy)); el.style.left = c.x + 'px'; el.style.top = c.y + 'px'; draw(); };
      const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); salvar(); };
      el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up);
    });
    board.addEventListener('click', e => {
      const g = e.target.closest('#inv-svg g');
      if (g) { sel = g.dataset.l; draw(); return; }
      const el = e.target.closest('.inv-card'); if (!el) return;
      const c = byId(el.dataset.id);
      if (e.target.closest('.inv-del')) {
        S.cards = S.cards.filter(x => x !== c); S.links = S.links.filter(l => l.a !== c.id && l.b !== c.id); el.remove(); draw(); salvar();
      } else if (e.target.closest('.inv-go')) {
        let u = (c.d.u || '').trim(); if (!u) return; if (!/^https?:\/\//i.test(u)) u = 'https://' + u; window.open(u, '_blank', 'noopener');
      }
    });
    board.addEventListener('input', e => {
      const f = e.target.closest('.inv-f'); if (!f) return;
      byId(f.closest('.inv-card').dataset.id).d[f.dataset.k] = f.innerText; salvar();
    });
    const cut = root().querySelector('#inv-cut');
    if (cut) cut.onclick = () => { if (!sel) return; S.links = S.links.filter(l => l.id !== sel); sel = null; draw(); salvar(); };
    document.addEventListener('keydown', e => {
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel && !e.target.closest('[contenteditable],textarea,input')) { e.preventDefault(); if (!sel) return; S.links = S.links.filter(l => l.id !== sel); sel = null; draw(); salvar(); }
    });

    // Zoom com a roda do mouse (centralizado no cursor)
    wrap.addEventListener('wheel', e => {
      e.preventDefault();
      const rect = wrap.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const localX = (mx - panX) / scale;
      const localY = (my - panY) / scale;
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      const newScale = Math.min(4, Math.max(0.25, scale * factor));
      panX = mx - localX * newScale;
      panY = my - localY * newScale;
      scale = newScale;
      applyTransform();
    }, { passive: false });

    // Mover o quadro clicando e arrastando em área vazia
    wrap.addEventListener('mousedown', e => {
      if (e.target.closest('.inv-card, .inv-pin, button, input, textarea, [contenteditable]')) return;
      panning = true;
      panStart = { x: e.clientX - panX, y: e.clientY - panY };
      wrap.style.cursor = 'grabbing';
      e.preventDefault();
    });
    window.addEventListener('mousemove', e => {
      if (!panning) return;
      panX = e.clientX - panStart.x;
      panY = e.clientY - panStart.y;
      applyTransform();
    });
    window.addEventListener('mouseup', () => {
      if (panning) { panning = false; wrap.style.cursor = 'grab'; }
    });

    wrap.addEventListener('dragover', e => e.preventDefault());
    wrap.addEventListener('drop', async e => {
      e.preventDefault(); const [x, y] = rel(e); let i = 0;
      for (const f of e.dataTransfer.files) await addFile(f, x - 100 + i * 30, y - 60 + i++ * 30);
      const u = e.dataTransfer.getData('text/uri-list');
      if (!e.dataTransfer.files.length && /^https?:\/\//i.test(u)) add('site', { u: u.split('\n')[0], t: '' }, x - 100, y - 60);
    });
    document.addEventListener('paste', async e => {
      if (e.target.closest('[contenteditable],textarea,input')) return;
      for (const f of e.clipboardData.files) await addFile(f);
      const t = (e.clipboardData.getData('text') || '').trim();
      if (!e.clipboardData.files.length && /^https?:\/\/\S+$/i.test(t)) add('site', { u: t, t: '' });
    });

    root().querySelectorAll('[data-inv-add]').forEach(b => b.onclick = () => add(b.dataset.invAdd));

    const bf = root().querySelector('#inv-bf'); const pick = root().querySelector('#inv-pick');
    if (bf && pick) bf.onclick = () => { forceFile = false; pick.accept = 'image/*'; pick.click(); };
    const ba = root().querySelector('#inv-ba');
    if (ba && pick) ba.onclick = () => { forceFile = true; pick.accept = ''; pick.click(); };
    if (pick) pick.onchange = async () => { for (const f of pick.files) await addFile(f, undefined, undefined, forceFile); pick.value = ''; };

    const io = root().querySelector('#inv-io'); const dlg = root().querySelector('#inv-dlg');
    if (io && dlg) io.onclick = () => { root().querySelector('#inv-ta').value = JSON.stringify(S); root().querySelector('#inv-msg').textContent = ''; dlg.showModal(); };
    const cl = root().querySelector('#inv-cl');
    if (cl && dlg) cl.onclick = () => dlg.close();
    const imp = root().querySelector('#inv-imp');
    if (imp && dlg) imp.onclick = () => {
      try { const o = JSON.parse(root().querySelector('#inv-ta').value); if (!Array.isArray(o.cards) || !Array.isArray(o.links)) throw 0;
        S = { cards: o.cards, links: o.links }; renderAll(); salvar(); dlg.close(); }
      catch (e) { root().querySelector('#inv-msg').textContent = 'Texto inválido: cole o conteúdo exportado inteiro.'; }
    };
    let armed = null;
    const clr = root().querySelector('#inv-clr');
    if (clr) clr.onclick = function () {
      if (!armed) { armed = setTimeout(() => { armed = 0; this.textContent = 'Limpar quadro'; }, 3000); this.textContent = 'Clique de novo para confirmar'; return; }
      clearTimeout(armed); armed = 0; this.textContent = 'Limpar quadro'; S = { cards: [], links: [] }; renderAll(); salvar();
    };
  }

  const fmt = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
  const shrink = f => new Promise(r => { const fr = new FileReader(); fr.onload = () => { const i = new Image(); i.onload = () => { const k = Math.min(1, 480 / Math.max(i.width, i.height)), c = document.createElement('canvas'); c.width = Math.round(i.width * k); c.height = Math.round(i.height * k); c.getContext('2d').drawImage(i, 0, 0, c.width, c.height); r(c.toDataURL('image/jpeg', .8)); }; i.src = fr.result; }; fr.readAsDataURL(f); });
  async function addFile(f, x, y, asFile) {
    if (f.type.startsWith('image/') && !asFile) add('foto', { img: await shrink(f), cap: f.name.replace(/\.[^.]+$/, '') }, x, y);
    else add('arquivo', { name: f.name, size: fmt(f.size), note: '' }, x, y);
  }

  // Injeta o HTML do quadro na vista quando ela for exibida
  function montarHTML() {
    const v = root();
    if (!v || v.dataset.montado === '1') return;
    v.dataset.montado = '1';
    v.innerHTML = `
      <div id="inv-bar">
        <b>Quadro de Investigação</b>
        <button data-inv-add="nota">Nota</button>
        <button id="inv-bf">Foto</button>
        <button data-inv-add="site">Site</button>
        <button data-inv-add="email">E-mail</button>
        <button id="inv-ba">Arquivo</button>
        <button id="inv-cut" disabled>Cortar fio</button>
        <button id="inv-io">Exportar / importar</button>
        <button id="inv-clr">Limpar quadro</button>
        <span id="inv-hint">Arraste o alfinete vermelho de um cartão até outro para ligá-los. Clique num fio para selecioná-lo. Solte imagens e arquivos no quadro ou cole um link (Ctrl+V).</span>
      </div>
      <div id="inv-wrap"><div id="inv-board"><svg id="inv-svg"></svg></div></div>
      <input id="inv-pick" type="file" multiple hidden>
      <dialog id="inv-dlg">
        <p>Copie o texto abaixo para guardar seu quadro, ou cole um quadro salvo e clique em Carregar.</p>
        <textarea id="inv-ta" spellcheck="false"></textarea>
        <button id="inv-imp">Carregar</button><button id="inv-cl">Fechar</button>
        <span id="inv-msg"></span>
      </dialog>`;
    bindEvents();
    applyTransform();
  }

  // Registra a vista
  T.vistas.inv = {
    mostrar() { montarHTML(); carregar(); },
    desenhar() { montarHTML(); },
  };
})();
