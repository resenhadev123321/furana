/* Furana: quadro de tarefas (kanban), notas e ações da Furana para os dois */
(() => {
  const T = window.Trabalho, DB = T.DB;
  const COLS = [['fazer', 'A fazer'], ['andando', 'Em andamento'], ['feito', 'Feito']];
  const PR = { alta: 0, media: 1, baixa: 2 };
  const STATUS = { fazer: 'fazer', andando: 'andando', feito: 'feito', fazendo: 'andando', 'em andamento': 'andando', concluida: 'feito', concluido: 'feito', pendente: 'fazer' };
  const status = v => STATUS[T.sem(v)] || null;
  const prio = v => { const x = T.sem(v); return x.startsWith('alt') ? 'alta' : x.startsWith('bai') ? 'baixa' : x ? 'media' : null; };
  const dd = k => `${k.slice(8, 10)}/${k.slice(5, 7)}`;
  const prazoInfo = t => {
    if (!t.prazo) return null;
    const dif = Math.round((new Date(t.prazo + 'T00:00') - new Date(T.hojeStr() + 'T00:00')) / 864e5);
    if (t.status === 'feito') return { txt: dd(t.prazo), cls: '' };
    return dif < 0 ? { txt: `atrasada ${-dif}d`, cls: 'atras' } : dif === 0 ? { txt: 'hoje', cls: 'hoje' } : dif === 1 ? { txt: 'amanhã', cls: '' } : { txt: dd(t.prazo), cls: '' };
  };

  /* ---------- quadro ---------- */
  function desenharKb() {
    $('#kb').innerHTML = COLS.map(([s, nome]) => {
      const L = DB.tarefas.filter(t => t.status === s).sort((a, b) => (PR[a.prioridade] ?? 1) - (PR[b.prioridade] ?? 1) || (a.prazo || '9').localeCompare(b.prazo || '9'));
      return `<section class="col-k" data-s="${s}"><header>${nome}<i>${L.length}</i><button data-novo="${s}" aria-label="Nova tarefa em ${nome}">+</button></header>`
        + (L.map(t => { const p = prazoInfo(t);
          return `<div class="cartao" draggable="true" data-id="${t.id}" tabindex="0"><b>${esc(t.titulo)}</b><span class="meta"><i class="pr ${t.prioridade || 'media'}" title="Prioridade ${t.prioridade || 'media'}"></i>${p ? `<span class="prazo ${p.cls}">${p.txt}</span>` : ''}</span></div>`; }).join('')
          || '<p class="vz">Arraste cartões para cá.</p>') + '</section>';
    }).join('');
  }
  const kb = $('#kb');
  kb.addEventListener('dragstart', e => { const c = e.target.closest('.cartao'); if (!c) return; e.dataTransfer.setData('text/plain', c.dataset.id); e.dataTransfer.effectAllowed = 'move'; c.classList.add('arrasta'); });
  kb.addEventListener('dragend', () => $$('#kb .arrasta,#kb .sobre').forEach(x => x.classList.remove('arrasta', 'sobre')));
  kb.addEventListener('dragover', e => { const c = e.target.closest('.col-k'); if (c) { e.preventDefault(); $$('#kb .sobre').forEach(x => x !== c && x.classList.remove('sobre')); c.classList.add('sobre'); } });
  kb.addEventListener('drop', e => { const c = e.target.closest('.col-k'); if (!c) return; e.preventDefault(); T.tarefa.mover(e.dataTransfer.getData('text/plain'), c.dataset.s); });
  kb.addEventListener('click', e => {
    const n = e.target.closest('[data-novo]'); if (n) return abrirTarefa(null, n.dataset.novo);
    const c = e.target.closest('.cartao'); if (c) abrirTarefa(DB.tarefas.find(t => t.id === c.dataset.id));
  });
  kb.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.classList?.contains('cartao')) e.target.click(); });
  $('#tar-novo').onclick = () => abrirTarefa(null, 'fazer');

  /* ---------- diálogo da tarefa ---------- */
  const dlg = $('#dlg-tar'), f = $('#f-tar');
  let editando = null;
  function abrirTarefa(t, st = 'fazer') {
    editando = t || null; $('#dlg-tar-t').textContent = t ? 'Editar tarefa' : 'Nova tarefa';
    f.titulo.value = t?.titulo || ''; f.status.value = t?.status || st; f.prazo.value = t?.prazo || ''; f.prioridade.value = t?.prioridade || 'media';
    $('#tar-del').hidden = !t; $('#tar-del').textContent = 'Excluir'; $('#tar-del').dataset.arm = '';
    dlg.returnValue = ''; dlg.showModal(); f.titulo.focus();
  }
  $('#tar-del').onclick = e => {
    const b = e.currentTarget; if (!b.dataset.arm) { b.dataset.arm = '1'; b.textContent = 'Confirmar exclusão'; return; }
    T.tarefa.remover(editando.id); dlg.close('del');
  };
  dlg.addEventListener('close', () => {
    if (dlg.returnValue !== 'ok') return;
    const w = { titulo: f.titulo.value.trim() || 'Sem título', status: f.status.value, prazo: f.prazo.value, prioridade: f.prioridade.value };
    editando ? T.tarefa.editar(editando.id, w) : T.tarefa.criar(w);
  });

  /* ---------- API das tarefas ---------- */
  T.tarefa = {
    criar(w) {
      const t = { id: T.id('t'), titulo: String(w.titulo || 'Sem título').trim().slice(0, 140), status: status(w.status) || 'fazer', prioridade: prio(w.prioridade) || 'media', prazo: /^\d{4}-\d{2}-\d{2}/.test(w.prazo || '') ? w.prazo.slice(0, 10) : '' };
      DB.tarefas.push(t); T.mudou(); T.toast('Tarefa criada', t.titulo + (t.prazo ? ` · prazo ${dd(t.prazo)}` : ''), 'tar'); feed('pn', 'Tarefas', 'criou ' + t.titulo); return t;
    },
    editar(id, w) {
      const t = DB.tarefas.find(x => x.id === id); if (!t) throw new Error('tarefa não encontrada');
      if (w.titulo != null) t.titulo = String(w.titulo).trim().slice(0, 140) || t.titulo;
      if (w.status != null && status(w.status)) t.status = status(w.status);
      if (w.prioridade != null && prio(w.prioridade)) t.prioridade = prio(w.prioridade);
      if (w.prazo !== undefined) t.prazo = /^\d{4}-\d{2}-\d{2}/.test(w.prazo || '') ? w.prazo.slice(0, 10) : '';
      delete t.exemplo; T.mudou(); feed('pn', 'Tarefas', 'atualizou ' + t.titulo); return t;
    },
    mover(id, st) {
      const t = DB.tarefas.find(x => x.id === id); if (!t || !status(st) || t.status === status(st)) return;
      t.status = status(st); delete t.exemplo; T.mudou(); feed('pn', 'Tarefas', `${t.titulo}: ${COLS.find(c => c[0] === t.status)[1]}`);
      if (t.status === 'feito') { T.toast('Tarefa concluída', t.titulo); if (!busy && !speaking) { face('orgulhosa'); relax(); } }
    },
    remover(id) {
      const i = DB.tarefas.findIndex(x => x.id === id); if (i < 0) throw new Error('tarefa não encontrada');
      const [t] = DB.tarefas.splice(i, 1); T.mudou(); T.toast('Tarefa removida', t.titulo); feed('pn', 'Tarefas', 'removeu ' + t.titulo);
    },
    achar(w) {
      const id = String(w.id || '').replace('#', ''); if (id) return DB.tarefas.find(t => t.id === id) || null;
      const x = T.sem(w.titulo); if (!x) return null;
      return DB.tarefas.filter(t => T.sem(t.titulo).includes(x)).sort((a, b) => (a.status === 'feito') - (b.status === 'feito'))[0] || null;
    },
    acao(w) {
      const a = T.sem(w.acao || 'criar');
      if (a === 'criar' || a === 'adicionar') return this.criar(w);
      const t = this.achar(w); if (!t) throw new Error('não achei essa tarefa');
      if (/remov|apag|exclu/.test(a)) return this.remover(t.id);
      if (/conclu|finaliz|feit/.test(a)) return this.mover(t.id, 'feito');
      if (a === 'mover' && w.status) return this.mover(t.id, w.status);
      return this.editar(t.id, w);
    },
  };

  /* ---------- notas ---------- */
  const nt = { sel: null };
  const atualNota = () => DB.notas.find(n => n.id === nt.sel) || DB.notas[0];
  function desenharNotas() {
    const a = atualNota(); nt.sel = a?.id || null;
    $('#nt-itens').innerHTML = DB.notas.slice().sort((x, y) => (y.em || 0) - (x.em || 0)).map(n =>
      `<button class="nota-i${n.id === nt.sel ? ' sel' : ''}" data-id="${n.id}"><b>${esc(n.titulo || 'Sem título')}</b><small>${esc((n.texto || '').replace(/\s+/g, ' ').slice(0, 70) || 'vazia')}${(n.midia || []).length ? ` · ${n.midia.length} anexo${n.midia.length > 1 ? 's' : ''}` : ''}</small></button>`).join('') || '<p class="vz">Nenhuma nota. Peça: “Furana, anote que…”.</p>';
    $('#nt-ed').innerHTML = a ? `<input id="nt-tit" value="${esc(a.titulo || '')}" placeholder="Título" maxlength="120"><textarea id="nt-txt" placeholder="Escreva aqui. Fica salvo sozinho.">${esc(a.texto || '')}</textarea>`
      + `<div class="midia vazia" id="nt-midia"></div><div class="bar"><button class="btn" id="nt-anexar" type="button">+ Imagem/vídeo</button><input type="file" id="nt-arq" accept="image/*,video/*" multiple hidden><span class="vz">Editada ${new Date(a.em || Date.now()).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</span><span class="esp"></span><button class="btn" id="nt-copiar">Copiar</button><button class="btn perigo" id="nt-del">Excluir nota</button></div>`
      : '<p class="vz">Selecione ou crie uma nota.</p>';
    if (a) Midia.ligar($('#nt-midia'), a.midia ||= [], () => T.mudou());
  }
  $('#nt-nova').onclick = () => { const n = { id: T.id('o'), titulo: 'Nova nota', texto: '', em: Date.now() }; DB.notas.push(n); nt.sel = n.id; T.mudou(); $('#nt-tit')?.select(); };
  $('#nt-itens').addEventListener('click', e => { const b = e.target.closest('.nota-i'); if (b) { nt.sel = b.dataset.id; desenharNotas(); } });
  $('#nt-ed').addEventListener('input', e => {  // grava enquanto digita, sem refazer a tela
    const a = atualNota(); if (!a) return;
    if (e.target.id === 'nt-tit') a.titulo = e.target.value; if (e.target.id === 'nt-txt') a.texto = e.target.value;
    a.em = Date.now(); delete a.exemplo; T.salvar();
  });
  $('#nt-ed').addEventListener('focusout', () => {  // atualiza só o texto do item da lista (sem recriá-lo, para não perder o clique)
    const a = atualNota(), el = $('.nota-i.sel'); if (!a || !el) return;
    el.querySelector('b').textContent = a.titulo || 'Sem título'; el.querySelector('small').textContent = (a.texto || '').replace(/\s+/g, ' ').slice(0, 70) || 'vazia';
  });
  const temArquivos = e => [...(e.dataTransfer?.types || [])].includes('Files');
  $('#nt-ed').addEventListener('paste', e => {
    const a = atualNota(); if (!a) return;
    if (Midia.arquivos(e).length) Midia.receber(e, a.midia ||= [], () => T.mudou()); // imagem/vídeo colada vira anexo
  });
  $('#nt-ed').addEventListener('dragover', e => { if (temArquivos(e)) { e.preventDefault(); $('#nt-ed').classList.add('sobre'); } });
  $('#nt-ed').addEventListener('dragleave', () => $('#nt-ed').classList.remove('sobre'));
  $('#nt-ed').addEventListener('drop', e => {
    $('#nt-ed').classList.remove('sobre'); const a = atualNota(); if (!a) return;
    if (temArquivos(e) || Midia.arquivos(e).length) { e.preventDefault(); Midia.receber(e, a.midia ||= [], () => T.mudou()); }
  });
  $('#nt-ed').addEventListener('click', e => {
    const a = atualNota();
    if (e.target.id === 'nt-anexar' && a) Midia.abrirSeletor($('#nt-arq'), a.midia ||= [], () => T.mudou());
    if (e.target.id === 'nt-copiar' && a) navigator.clipboard?.writeText(`${a.titulo}\n\n${a.texto}`).then(() => T.toast('Nota copiada', a.titulo));
    if (e.target.id === 'nt-del' && a) {
      const b = e.target; if (!b.dataset.arm) { b.dataset.arm = '1'; b.textContent = 'Confirmar exclusão'; return; }
      T.notaApagada(a.id); DB.notas = DB.notas.filter(n => n.id !== a.id); nt.sel = null; T.mudou();
    }
  });
  T.nota = {
    acao(w) {
      const a = T.sem(w.acao || 'criar'), texto = String(w.texto ?? '').slice(0, 8000), tit = String(w.titulo || '').slice(0, 120);
      const alvo = DB.notas.find(n => n.id === String(w.id || '').replace('#', '')) || (a === 'adicionar' && tit ? DB.notas.find(n => T.sem(n.titulo) === T.sem(tit)) : null);
      if (alvo && a === 'adicionar') { alvo.texto = (alvo.texto ? alvo.texto + '\n' : '') + texto; alvo.em = Date.now(); delete alvo.exemplo; nt.sel = alvo.id; T.mudou(); T.toast('Nota atualizada', alvo.titulo, 'notas'); feed('pn', 'Notas', 'atualizou ' + alvo.titulo); return; }
      const n = { id: T.id('o'), titulo: tit || 'Anotação', texto, em: Date.now() }; DB.notas.push(n); nt.sel = n.id;
      T.mudou(); T.toast('Nota criada', n.titulo, 'notas'); feed('pn', 'Notas', 'criou ' + n.titulo);
    },
  };

  T.abrirNota = id => { // chamado pelo painel do mapa mental (“Abrir em Notas”)
    if (!DB.notas.some(n => n.id === id)) return;
    nt.sel = id; T.aba('notas'); desenharNotas();
    setTimeout(() => $('#nt-tit')?.focus(), 60);
  };

  T.vistas.tar = { desenhar: desenharKb };
  T.vistas.notas = { desenhar: desenharNotas };
})();
