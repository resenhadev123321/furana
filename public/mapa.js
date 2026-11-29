/* Furana: mapa mental (editor em SVG) e criação de mapas pela Furana */
(() => {
  const T = window.Trabalho, DB = T.DB;
  const PAL = ['#ffd479', '#1fe08a', '#ff8fb1', '#7fb8ff', '#ff6a00', '#c8a2ff'];
  const LH = 44, GAP = 64, NH = 32;
  const mm = { id: null, sel: null, x: 40, y: 0, k: 1, ajustado: null };
  const atual = () => DB.mapas.find(m => m.id === mm.id) || DB.mapas[0];
  const cont = n => 1 + n.f.reduce((s, f) => s + cont(f), 0);
  T.numerar = n => { n.id ||= T.id('n'); n.f = Array.isArray(n.f) ? n.f : []; n.f.forEach(T.numerar); return n; };
  const achar = (n, id, pai = null) => n.id === id ? { n, pai } : n.f.reduce((r, f) => r || achar(f, id, n), null);
  const larg = n => Math.max(84, Math.min(250, Math.min(n.t.length, 36) * 7.3 + 32));

  function layout(raiz) {  // árvore na horizontal: cada folha ocupa uma linha, o pai fica no meio dos filhos
    const nos = []; let y = 0;
    const rec = (n, nivel, x, cor, pai) => {
      const o = { n, nivel, x, w: larg(n), cor, pai, y: 0 }; nos.push(o);
      if (n.r || !n.f.length) { o.y = y; y += LH; return o; }
      const fs = n.f.map((f, i) => rec(f, nivel + 1, x + o.w + GAP, nivel === 0 ? PAL[i % PAL.length] : cor, o));
      o.y = (fs[0].y + fs[fs.length - 1].y) / 2; return o;
    };
    rec(raiz, 0, 0, '#b9a2ff', null); return nos;
  }
  function marcacao(nos, sel) {  // o mesmo desenho serve para a tela e para exportar
    const lig = nos.filter(o => o.pai).map(o => {
      const x1 = o.pai.x + o.pai.w, y1 = o.pai.y, x2 = o.x, y2 = o.y, m = (x1 + x2) / 2;
      return `<path d="M${x1} ${y1}C${m} ${y1} ${m} ${y2} ${x2} ${y2}" fill="none" stroke="${o.cor}" stroke-width="${o.nivel === 1 ? 3 : 2}" opacity=".85"/>`;
    }).join('');
    const cx = nos.map(o => {
      const n = o.n, t = n.t.length > 36 ? n.t.slice(0, 35) + '…' : n.t;
      const [fill, stroke, cor] = o.nivel === 0 ? ['#b9a2ff', '#b9a2ff', '#120d26'] : o.nivel === 1 ? [o.cor, o.cor, '#120d26'] : ['#14141c', o.cor, '#f4f4f7'];
      const nt = n.nota ? DB.notas.find(x => x.id === n.nota) : null; // a nota vinculada manda no conteúdo
      const corpo = nt ? String(nt.texto || '') : String(n.texto || '');
      const temConteudo = !!corpo.trim() || !!nt, anexos = (n.midia || []).length + (nt?.midia || []).length;
      const dica = [n.t, corpo.slice(0, 300), nt ? `(nota: ${nt.titulo})` : '', anexos ? `(${anexos} anexo${anexos > 1 ? 's' : ''})` : ''].filter(Boolean).join('\n');
      return `<g class="no" data-id="${n.id}" transform="translate(${o.x} ${o.y - NH / 2})"><title>${esc(dica)}</title>`
        + (n.id === sel ? `<rect class="selr" x="-4" y="-4" width="${o.w + 8}" height="${NH + 8}" rx="13" fill="none" stroke="#fff" stroke-width="2"/>` : '')
        + `<rect width="${o.w}" height="${NH}" rx="10" fill="${fill}" stroke="${stroke}" stroke-width="2"/>`
        + `<text x="${o.w / 2}" y="${NH / 2 + 4.5}" text-anchor="middle" font-family="Inter,Arial,sans-serif" font-size="12.5" font-weight="600" fill="${cor}">${esc(t)}</text>`
        + (temConteudo ? `<rect x="7" y="${NH - 4.5}" width="${Math.max(8, o.w - 14)}" height="3" rx="1.5" fill="#1fe08a" opacity=".95"/>` : '')
        + (anexos ? `<g transform="translate(${o.w - 1} -1)"><circle r="9.5" fill="#23232e" stroke="#1fe08a" stroke-width="2"/><text y="3.6" text-anchor="middle" font-family="Inter,Arial,sans-serif" font-size="9.5" font-weight="700" fill="#f4f4f7">${anexos}</text></g>` : '')
        + (n.r && n.f.length ? `<g transform="translate(${o.w + 2} ${NH / 2})"><circle r="10" fill="#23232e" stroke="${o.cor}" stroke-width="2"/><text y="4" text-anchor="middle" font-family="Inter,Arial,sans-serif" font-size="10" font-weight="700" fill="#f4f4f7">+${cont(n) - 1}</text></g>` : '')
        + '</g>';
    }).join('');
    return lig + cx;
  }
  const caixa = nos => ({ x1: Math.max(...nos.map(o => o.x + o.w)), y0: Math.min(...nos.map(o => o.y)) - NH, y1: Math.max(...nos.map(o => o.y)) + NH });
  const mover = () => $('#mm-g')?.setAttribute('transform', `translate(${mm.x} ${mm.y}) scale(${mm.k})`);

  function grafo() { // só o desenho do mapa: usado também enquanto você digita no painel
    const m = atual(), svg = $('#mm-svg');
    if (!m) { svg.innerHTML = ''; return; }
    const nos = layout(m.raiz); if (!nos.some(o => o.n.id === mm.sel)) mm.sel = m.raiz.id;
    svg.innerHTML = `<g id="mm-g" transform="translate(${mm.x} ${mm.y}) scale(${mm.k})">${marcacao(nos, mm.sel)}</g>`;
  }
  function desenhar() {
    const m = atual();
    $('#mm-sel').innerHTML = DB.mapas.map(x => `<option value="${x.id}"${m && x.id === m.id ? ' selected' : ''}>${esc(x.raiz.t)}</option>`).join('');
    $('#mm-vazio').hidden = !!m; $$('#v-mapa [data-mm]').forEach(b => { if (b.dataset.mm !== 'ajustar') b.disabled = !m; });
    $('#mm-novo').disabled = false;
    if (!m) { $('#mm-svg').innerHTML = ''; pintar(); return; }
    mm.id = m.id; grafo(); pintar();
  }
  function ajustar() {
    const m = atual(), cv = $('#mm-cv'); if (!m) return; const r = cv.getBoundingClientRect(); if (r.width < 60) return;
    const { x1, y0, y1 } = caixa(layout(m.raiz));
    mm.k = Math.min(1.3, (r.width - 80) / x1, (r.height - 60) / (y1 - y0));
    mm.x = (r.width - x1 * mm.k) / 2; mm.y = (r.height - (y1 - y0) * mm.k) / 2 - y0 * mm.k; mm.ajustado = m.id; desenhar();
  }
  function selecionar(id) {  // só troca o realce: não refaz o desenho (o duplo clique continua funcionando)
    mm.sel = id; $$('#mm-svg .selr').forEach(x => x.remove());
    const g = $(`#mm-svg .no[data-id="${id}"]`);
    if (g) g.insertAdjacentHTML('afterbegin', `<rect class="selr" x="-4" y="-4" width="${+g.querySelector('rect').getAttribute('width') + 8}" height="${NH + 8}" rx="13" fill="none" stroke="#fff" stroke-width="2"/>`);
    pintar();
  }

  /* ---------- edição ---------- */
  const cv = $('#mm-cv');
  const novoNo = () => ({ id: T.id('n'), t: 'Nova ideia', f: [] });
  function renomear(id) {
    const g = $(`#mm-svg .no[data-id="${id}"]`), m = atual(), a = m && achar(m.raiz, id); if (!g || !a) return;
    const r = g.querySelector('rect:not(.selr)').getBoundingClientRect(), c = cv.getBoundingClientRect();
    const i = document.createElement('input'); i.className = 'edita'; i.value = a.n.t; i.maxLength = 80;
    Object.assign(i.style, { left: r.left - c.left - 6 + 'px', top: r.top - c.top - 3 + 'px', width: Math.max(r.width + 12, 150) + 'px', height: r.height + 6 + 'px' });
    cv.append(i); i.focus(); i.select();
    let fechado = false;  // remover o campo dispara "blur": sem esta trava o fechamento rodava duas vezes
    const fim = ok => {
      if (fechado) return; fechado = true; i.onblur = null;
      if (ok && i.value.trim()) { a.n.t = i.value.trim().slice(0, 80); delete m.exemplo; }
      i.remove(); T.mudou(); cv.focus();
    };
    i.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') fim(true); else if (e.key === 'Escape') fim(false); };
    i.onblur = () => fim(true);
  }
  function filho() {
    const m = atual(); if (!m) return; const { n } = achar(m.raiz, mm.sel) || { n: m.raiz }, c = novoNo();
    n.f.push(c); n.r = false; mm.sel = c.id; delete m.exemplo; T.mudou(); renomear(c.id);
  }
  function irmao() {
    const m = atual(); if (!m) return; const a = achar(m.raiz, mm.sel); if (!a || !a.pai) return filho();
    const c = novoNo(); a.pai.f.splice(a.pai.f.indexOf(a.n) + 1, 0, c); mm.sel = c.id; delete m.exemplo; T.mudou(); renomear(c.id);
  }
  function apagar() {
    const m = atual(); if (!m) return; const a = achar(m.raiz, mm.sel); if (!a) return;
    if (!a.pai) return T.toast('Ideia central', 'Ela não pode ser apagada. Use “Excluir mapa”.');
    a.pai.f.splice(a.pai.f.indexOf(a.n), 1); mm.sel = a.pai.id; delete m.exemplo; T.mudou();
  }
  function recolher() { const m = atual(), a = m && achar(m.raiz, mm.sel); if (a && a.n.f.length) { a.n.r = !a.n.r; delete m.exemplo; T.mudou(); } }
  function novoMapa() {
    const m = { id: T.id('m'), raiz: { id: T.id('n'), t: 'Ideia central', f: [] } }; DB.mapas.push(m); mm.id = m.id; mm.sel = m.raiz.id;
    T.mudou(); ajustar(); renomear(m.raiz.id);
  }
  let armado = 0;
  function excluirMapa() {
    const b = $('[data-mm=excluir]'); if (!armado) { armado = 1; b.textContent = 'Confirmar exclusão'; setTimeout(() => { armado = 0; b.textContent = 'Excluir mapa'; }, 3000); return; }
    armado = 0; b.textContent = 'Excluir mapa'; DB.mapas = DB.mapas.filter(x => x.id !== mm.id); mm.id = null; mm.sel = null; T.mudou();
  }
  const outline = (n, nivel = 0) => { // título + conteúdo + anexos, para colar em qualquer lugar
    const ind = '  '.repeat(nivel);
    let s = `${ind}- ${n.t}\n`;
    if (n.texto && String(n.texto).trim()) for (const l of String(n.texto).split('\n')) s += `${ind}    ${l}\n`;
    if (n.nota) { const nt = DB.notas.find(x => x.id === n.nota); if (nt) s += `${ind}    (nota: ${nt.titulo})\n`; }
    if ((n.midia || []).length) s += `${ind}    (${n.midia.length} anexo${n.midia.length > 1 ? 's' : ''})\n`;
    return s + n.f.map(f => outline(f, nivel + 1)).join('');
  };
  function exportar() {
    const m = atual(); if (!m) return; const nos = layout(m.raiz), { x1, y0, y1 } = caixa(nos);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-30 ${y0 - 30} ${x1 + 60} ${y1 - y0 + 60}" width="${Math.round(x1 + 60)}" height="${Math.round(y1 - y0 + 60)}"><rect x="-30" y="${y0 - 30}" width="100%" height="100%" fill="#0a0a0e"/>${marcacao(nos, null)}</svg>`;
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    a.download = `mapa-${T.sem(m.raiz.t).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'mental'}.svg`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  const acoes = { filho, irmao, renomear: () => renomear(mm.sel), recolher, apagar, ajustar, excluir: excluirMapa, exportar,
    painel: () => { painelAberto = !painelAberto; pintar(true); },
    copiar: () => { const m = atual(); if (m) navigator.clipboard?.writeText(outline(m.raiz)).then(() => T.toast('Mapa copiado', 'O texto do mapa está na área de transferência.')); } };
  $('#v-mapa').addEventListener('click', e => { const b = e.target.closest('[data-mm]'); if (b && !b.disabled) acoes[b.dataset.mm]?.(); });
  $('#mm-novo').onclick = novoMapa;
  $('#mm-sel').onchange = e => { mm.id = e.target.value; mm.sel = null; desenhar(); ajustar(); };

  /* ---------- painel de conteúdo do nó ---------- */
  const painelEl = $('#mm-painel');
  let painelAberto = true, pv = { chave: '', qtd: -1, notas: '' };

  function alvo() {  // o que o painel edita: a nota vinculada (se houver) ou o próprio nó
    const m = atual(); if (!m) return null;
    const a = achar(m.raiz, mm.sel) || { n: m.raiz };
    if (a.n.nota && !DB.notas.some(x => x.id === a.n.nota)) delete a.n.nota; // a nota foi excluída: desvincula
    return { m, n: a.n, nota: a.n.nota ? DB.notas.find(x => x.id === a.n.nota) : null };
  }
  const listaDe = a => a.nota ? (a.nota.midia ||= []) : (a.n.midia ||= []);
  const anexosMudaram = () => { T.mudou(); pv.qtd = -1; grafo(); }; // o contador do nó acompanha na hora

  function pintar(forcar) {
    const m = atual();
    painelEl.classList.toggle('oculto', !painelAberto || !m);
    const bt = $('[data-mm=painel]'); if (bt) bt.setAttribute('aria-pressed', String(painelAberto));
    if (!m) return;
    const a = alvo(), n = a.n, nota = a.nota, foco = document.activeElement, dentro = !!(foco && painelEl.contains(foco));
    $('#mp-onde').textContent = n === m.raiz ? 'Ideia central' : 'Nó selecionado';
    if (forcar || !dentro) { $('#mp-tit').value = n.t; $('#mp-txt').value = nota ? (nota.texto || '') : (n.texto || ''); }
    $('#mp-txt').placeholder = nota ? `Conteúdo da nota “${nota.titulo}”. Salva sozinho.` : 'Escreva aqui o conteúdo deste nó. Salva sozinho.';

    const assinatura = DB.notas.map(x => x.id).join(',') + '|' + (nota ? nota.id : '');
    if (pv.notas !== assinatura) {
      $('#mp-nota').innerHTML = '<option value="">— nenhuma —</option>' + DB.notas.slice()
        .sort((x, y) => String(x.titulo || '').localeCompare(String(y.titulo || ''), 'pt-BR'))
        .map(x => `<option value="${x.id}">${esc(x.titulo || 'Sem título')}</option>`).join('');
      pv.notas = assinatura;
    }
    $('#mp-nota').value = nota ? nota.id : '';
    $('#mp-criar').hidden = !!nota; $('#mp-abrir').hidden = !nota;

    const lista = listaDe(a), chave = n.id + '|' + (nota ? nota.id : '');
    if (pv.chave !== chave || pv.qtd !== lista.length) {
      Midia.ligar($('#mp-midia'), lista, anexosMudaram);
      pv.chave = chave; pv.qtd = lista.length;
    }
  }

  $('#mp-tit').addEventListener('input', e => {
    const a = alvo(); if (!a) return;
    a.n.t = e.target.value.slice(0, 80) || '…'; delete a.m.exemplo;
    T.salvar(); grafo(); // o grafo acompanha o título sem tocar no painel (o cursor fica onde está)
  });
  $('#mp-txt').addEventListener('input', e => {
    const a = alvo(); if (!a) return;
    const antes = String(a.nota ? a.nota.texto || '' : a.n.texto || '');
    if (a.nota) { a.nota.texto = e.target.value; a.nota.em = Date.now(); delete a.nota.exemplo; }
    else a.n.texto = e.target.value;
    delete a.m.exemplo; T.salvar();
    if (!antes.trim() !== !e.target.value.trim()) grafo(); // liga/desliga a tarja verde do nó
  });
  $('#mp-nota').addEventListener('change', e => {
    const a = alvo(); if (!a) return;
    if (!e.target.value) delete a.n.nota;
    else {
      const nt = DB.notas.find(x => x.id === e.target.value);
      if (nt) {
        if (!String(nt.texto || '').trim() && String(a.n.texto || '').trim()) nt.texto = a.n.texto; // aproveita o texto do nó
        a.n.nota = nt.id;
      }
    }
    delete a.m.exemplo; pv.chave = ''; T.mudou();
  });
  $('#mp-criar').onclick = () => {
    const a = alvo(); if (!a) return;
    const nt = { id: T.id('o'), titulo: a.n.t || 'Nota do mapa', texto: a.n.texto || '', em: Date.now() };
    DB.notas.push(nt); a.n.nota = nt.id; delete a.m.exemplo; pv.chave = ''; pv.notas = '';
    T.mudou(); T.toast('Nota criada', nt.titulo, 'notas');
  };
  $('#mp-abrir').onclick = () => { const a = alvo(); if (a?.nota) T.abrirNota?.(a.nota.id); };
  $('#mp-anexar').onclick = () => { const a = alvo(); if (a) Midia.abrirSeletor($('#mp-arq'), listaDe(a), anexosMudaram); };
  $('#mp-recolher').onclick = () => { painelAberto = false; pintar(true); };

  const temArquivos = ev => [...(ev.dataTransfer?.types || [])].includes('Files');
  const anexarAqui = ev => { const a = alvo(); if (a) Midia.receber(ev, listaDe(a), anexosMudaram); };
  for (const el of [painelEl, cv]) {
    el.addEventListener('paste', ev => { if (Midia.arquivos(ev).length) anexarAqui(ev); });
    el.addEventListener('dragover', ev => { if (temArquivos(ev)) { ev.preventDefault(); el.classList.add('sobre'); } });
    el.addEventListener('dragleave', () => el.classList.remove('sobre'));
    el.addEventListener('drop', ev => { el.classList.remove('sobre'); if (temArquivos(ev) || Midia.arquivos(ev).length) { ev.preventDefault(); anexarAqui(ev); } });
  }

  /* ---------- mouse e teclado ---------- */
  let arr = null;
  cv.addEventListener('pointerdown', e => {
    if (e.target.closest('input')) return;
    const g = e.target.closest('.no'); if (g) { selecionar(g.dataset.id); cv.focus(); return; }
    arr = { x: e.clientX, y: e.clientY, ox: mm.x, oy: mm.y }; cv.setPointerCapture(e.pointerId); cv.style.cursor = 'grabbing';
  });
  cv.addEventListener('pointermove', e => { if (arr) { mm.x = arr.ox + e.clientX - arr.x; mm.y = arr.oy + e.clientY - arr.y; mover(); } });
  cv.addEventListener('pointerup', () => { arr = null; cv.style.cursor = ''; });
  cv.addEventListener('wheel', e => {
    e.preventDefault(); const r = cv.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
    const k2 = Math.max(.3, Math.min(2.5, mm.k * (e.deltaY < 0 ? 1.1 : .9)));
    mm.x = px - (px - mm.x) * k2 / mm.k; mm.y = py - (py - mm.y) * k2 / mm.k; mm.k = k2; mover();
  }, { passive: false });
  cv.addEventListener('dblclick', e => { const g = e.target.closest('.no'); if (g) renomear(g.dataset.id); });
  cv.addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT') return;
    const f = { Tab: filho, Enter: irmao, Delete: apagar, Backspace: apagar, F2: () => renomear(mm.sel), ' ': recolher }[e.key];
    if (f) { e.preventDefault(); f(); }
  });

  /* ---------- criação e ampliação pela Furana ---------- */
  function limpar(n, nivel, cota) {  // aceita variações do modelo (texto/filhos) e limita tamanho
    const t = String(n?.t ?? n?.titulo ?? n?.nome ?? n?.label ?? n?.title ?? n?.topico ?? n?.texto ?? '').trim().slice(0, 60) || '…';
    const o = { t, f: [] }; cota.n++;
    // texto explicativo: aceita vários nomes que o modelo pode usar
    const corpo = String(n?.texto ?? n?.conteudo ?? n?.descricao ?? n?.detalhe ?? n?.detalhes ?? n?.explicacao ?? n?.explicação ?? n?.content ?? n?.description ?? n?.note ?? n?.body ?? n?.resumo ?? n?.summary ?? '').trim().slice(0, 6000);
    // imagens: aceita URL (string) ou lista de URLs/objetos; vira anexo do nó
    const imgs = n?.midia ?? n?.imagem ?? n?.imagens ?? n?.image ?? n?.images ?? n?.img ?? n?.foto ?? n?.fotos ?? n?.anexos ?? n?.attachments ?? null;
    const lista = Array.isArray(imgs) ? imgs : (imgs ? [imgs] : []);
    const anexos = [];
    for (const it of lista) {
      if (typeof it === 'string' && /^https?:\/\//i.test(it.trim())) {
        anexos.push({ tipo: 'imagem', url: it.trim(), nome: (it.split('/').pop() || 'imagem').slice(0, 60) });
      } else if (it && typeof it === 'object' && it.url) {
        anexos.push({ tipo: it.tipo || 'imagem', url: it.url, nome: it.nome || it.name || 'anexo', id: it.id });
      }
    }
    if (anexos.length) o.midia = anexos;
    // evita duplicar o título no corpo; guarda a explicação também como nota vinculada ao nó
    if (corpo && corpo !== t) {
      o.texto = corpo;
      try {
        const nt = { id: T.id('o'), titulo: t || 'Nota do mapa', texto: corpo, em: Date.now() };
        if (anexos.length) nt.midia = anexos.slice();
        DB.notas.push(nt);
        o.nota = nt.id;
      } catch (e) {}
    }
    const fs = n?.f ?? n?.filhos ?? n?.children ?? n?.ramos ?? n?.branches ?? [];
    if (nivel < 4 && Array.isArray(fs)) for (const f of fs) { if (cota.n >= 40) break; o.f.push(limpar(f, nivel + 1, cota)); }
    return o;
  }
  const textoDe = n => T.sem(n.t);
  const buscar = (n, t) => textoDe(n) === t ? n : n.f.reduce((r, f) => r || buscar(f, t), null);
  T.mapa = {
    acao(w) {
      const id = String(w.id || '').replace('#', '');
      if (T.sem(w.acao) === 'adicionar') {
        const m = DB.mapas.find(x => x.id === id) || DB.mapas.find(x => T.sem(x.raiz.t) === T.sem(w.mapa)) || atual(); if (!m) throw new Error('não achei o mapa');
        const pai = (w.pai && buscar(m.raiz, T.sem(w.pai))) || m.raiz, cota = { n: 0 };
        (w.filhos || []).slice(0, 12).forEach(f => pai.f.push(limpar(f, 2, cota))); pai.r = false; delete m.exemplo; T.numerar(m.raiz); mm.id = m.id;
        T.mudou(); T.toast('Mapa ampliado', `“${pai.t}” ganhou novos ramos.`, 'mapa'); feed('pn', 'Mapa mental', 'ampliou ' + m.raiz.t); return;
      }
      const raiz = limpar(w.raiz || { t: w.titulo, f: w.filhos }, 0, { n: 0 }); if (w.titulo && !(w.raiz && (w.raiz.t || w.raiz.texto))) raiz.t = String(w.titulo).slice(0, 60);
      T.numerar(raiz); const m = { id: T.id('m'), raiz }; DB.mapas.push(m); mm.id = m.id; mm.sel = raiz.id; mm.ajustado = null;
      T.mudou(); feed('pn', 'Mapa mental', 'criou ' + raiz.t); T.aba('mapa');
    },
  };
  T.vistas.mapa = { desenhar, mostrar() { setTimeout(() => { if (mm.ajustado !== atual()?.id) ajustar(); pintar(); }, 40); } };
})();
