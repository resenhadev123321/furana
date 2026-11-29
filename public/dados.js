/* Furana: dados e abas. Armazenamento, notificações, uso e roteador das ações que o modelo manda. */
window.Trabalho = { vistas: {} };
(() => {
  const T = window.Trabalho, MIN = 6e4;
  const pad = n => String(n).padStart(2, '0');
  T.pad = pad;
  T.ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  T.hm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  T.iso = d => `${T.ymd(d)}T${T.hm(d)}`;
  T.hojeStr = () => T.ymd(new Date());
  T.id = p => p + Math.random().toString(36).slice(2, 7);
  T.sem = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const DB = T.DB = {
    v: 1, calendarios: [], eventos: [], tarefas: [], mapas: [], notas: [], notificacoes: [], notificados: {}, uso: {},
    config: { lembretes: true, antecedencia: 10, voz: true, navegador: false, popup: true }, exemplo: false,
  };
  const Tr = () => tratamento.charAt(0).toUpperCase() + tratamento.slice(1);
  const ABAS = [['furana', window.nomeAssistente || localStorage.getItem('furana-nome-assistente') || 'Furana'], ['mapa', 'Mapa mental'], ['tar', 'Tarefas'], ['notas', 'Notas'], ['inv', 'Investigação'], ['nucleo', 'Núcleo'], ['est', 'Estatísticas'], ['cfg', 'Configurações']];
  addEventListener('furana:nome', e => {
    const n = e?.detail?.nome || window.nomeAssistente || 'Furana';
    ABAS[0][1] = n;
    const btn = $('#abas .aba[data-a="furana"]');
    if (btn) {
      const ic = btn.querySelector('i');
      btn.textContent = n;
      if (ic) btn.append(ic);
    }
  });

  /* ---------- primeira execução: começa zerado (só os 4 calendários; nenhum evento, tarefa, mapa ou nota de exemplo) ---------- */
  function semear() {
    Object.assign(DB, { calendarios: [
      { id: 'pessoal', nome: 'Pessoal', cor: '#b9a2ff', on: true }, { id: 'trabalho', nome: 'Trabalho', cor: '#ffd479', on: true },
      { id: 'estudos', nome: 'Estudos', cor: '#1fe08a', on: true }, { id: 'saude', nome: 'Saúde', cor: '#ff8fb1', on: true }], exemplo: false });
  }

  /* ---------- persistência (arquivo data/furana.json, via servidor) ---------- */
  let salvarT;
  T.salvar = () => {
    clearTimeout(salvarT);
    salvarT = setTimeout(async () => {
      try {
        const r = await fetch('/api/dados', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(DB) });
        if (!r.ok) throw new Error(r.status); aviso('dados', '');
      } catch { aviso('dados', 'Não consegui salvar a agenda, as tarefas e os mapas. O server.js está rodando?'); }
    }, 500);
  };
  T.mudou = () => { T.salvar(); T.redesenhar(); };
  T.carregar = async () => {
    try {
      const j = await (await fetch('/api/dados')).json();
      if (j && j.v === 1 && Array.isArray(j.calendarios) && j.calendarios.length) {
        Object.assign(DB, j);
        const antes = ['eventos', 'tarefas', 'mapas', 'notas'].reduce((s, k) => s + DB[k].length, 0);
        ['eventos', 'tarefas', 'mapas', 'notas'].forEach(k => { DB[k] = DB[k].filter(x => !x.exemplo); });
        if (DB.exemplo || antes !== ['eventos', 'tarefas', 'mapas', 'notas'].reduce((s, k) => s + DB[k].length, 0)) { DB.exemplo = false; T.salvar(); }
      } else { semear(); T.salvar(); }
    } catch { semear(); aviso('dados', 'Seus dados só valem nesta sessão: o servidor não respondeu.'); }
    DB.config = { lembretes: true, antecedencia: 10, voz: true, navegador: false, popup: true, ...DB.config };
    DB.mapas.forEach(m => T.numerar(m.raiz));
  };
  T.backup = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(DB, null, 2)], { type: 'application/json' }));
    a.download = `furana-dados-${T.hojeStr()}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };
  T.removerExemplos = () => {
    if (!DB.exemplo && !['eventos', 'tarefas', 'mapas', 'notas'].some(k => DB[k].some(x => x.exemplo))) return T.toast('Exemplos', 'Não há dados de exemplo para remover.');
    if (!confirm('Remover todos os eventos, tarefas, mapas e notas de exemplo?')) return;
    ['eventos', 'tarefas', 'mapas', 'notas'].forEach(k => { DB[k] = DB[k].filter(x => !x.exemplo); });
    DB.exemplo = false; T.mudou(); T.toast('Exemplos removidos', 'Sua agenda e seus quadros estão limpos.');
  };

  /* ---------- Obsidian: notas nos dois sentidos (o servidor grava Furana → cofre; aqui entra o que mudou no cofre) ---------- */
  const seguro = t => { let s = String(t || '').replace(/[\\/:*?"<>|#^\[\]]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, 80); if (!s) s = 'Sem título'; if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s)) s += '_'; return s; };
  T.obsidianSync = async () => {
    let j; try { j = await (await fetch('/api/obsidian/notas')).json(); } catch { return; }
    if (!j || !j.conectado) return;
    const apagadas = new Set(DB.notasApagadas || []), emEdicao = document.activeElement && document.activeElement.closest && document.activeElement.closest('#nt-ed') ? document.querySelector('.nota-i.sel')?.dataset.id : null;
    let mudou = false;
    for (const f of j.notas) {
      if (f.id && apagadas.has(f.id)) continue;
      let n = f.id ? DB.notas.find(x => x.id === f.id) : DB.notas.find(x => seguro(x.titulo).toLowerCase() === f.nome.toLowerCase());
      if (!n) { // nota nova criada no Obsidian (ou cofre de outra instalação)
        if (!f.id) { DB.notas.push({ id: T.id('o'), titulo: f.nome, texto: f.texto, em: f.mtime, tituloArq: f.nome }); mudou = true; }
        else { DB.notas.push({ id: f.id, titulo: f.nome, texto: f.texto, em: f.mtime, tituloArq: f.nome }); mudou = true; }
        continue;
      }
      if (!f.id) continue; // arquivo sem id que combina com uma nota daqui: o servidor vai marcar
      if (n.id === emEdicao) continue; // não mexe na nota que você está digitando
      if (f.texto !== (n.texto || '') && f.mtime > (n.em || 0) + 1500) { n.texto = f.texto; n.em = f.mtime; delete n.exemplo; mudou = true; } // editada no Obsidian depois
      if (seguro(n.titulo).toLowerCase() !== f.nome.toLowerCase() && f.nome !== n.tituloArq) { n.titulo = f.nome; mudou = true; }            // renomeada no Obsidian
      if (n.tituloArq !== f.nome) { n.tituloArq = f.nome; mudou = true; }
    }
    if (mudou) T.mudou();
  };
  T.notaApagada = id => { (DB.notasApagadas ||= []).push(id); if (DB.notasApagadas.length > 300) DB.notasApagadas.shift(); }; // o servidor leva o arquivo para Furana/Excluídas

  /* ---------- abas ---------- */
  T.aba = a => {
    if (a === 'cal') a = 'est'; // a aba Estatísticas não mostra mais o calendário (avisos antigos ainda apontam para 'cal')
    const p = $('#palco'); p.dataset.aba = a; $('#notif').hidden = true;
    $$('.aba').forEach(b => b.setAttribute('aria-selected', String(b.dataset.a === a)));
    T.vistas[a]?.mostrar?.(); T.redesenhar();
  };
  T.redesenhar = () => {
    const a = $('#palco').dataset.aba; T.vistas[a]?.desenhar?.();
    const set = (k, n) => { const i = $(`.aba[data-a=${k}] i`); if (i) { i.hidden = !n; i.textContent = n; } };
    set('tar', DB.tarefas.filter(t => t.status !== 'feito').length);
    set('mapa', DB.mapas.length); set('notas', DB.notas.length); T.tick();
  };

  /* ---------- aviso rápido e notificações ---------- */
  let toastT;
  T.toast = (titulo, texto = '', aba = '') => {
    const el = $('#toast'); el.innerHTML = `<b>${esc(titulo)}</b><span>${esc(texto)}</span>`; el.dataset.aba = aba; el.hidden = false;
    el.classList.add('vis');
    clearTimeout(toastT); toastT = setTimeout(() => { el.classList.remove('vis'); el.hidden = true; }, 7000);
  };
  const filaVoz = [];
  const rel = t => { const m = Math.round((Date.now() - t) / MIN); return m < 1 ? 'agora' : m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} h` : new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }); };
  T.notificar = (tipo, titulo, texto, opc = {}) => {
    const n = { id: T.id('n'), t: Date.now(), tipo, titulo, texto, lida: false, aba: opc.aba };
    DB.notificacoes.unshift(n); DB.notificacoes.length = Math.min(DB.notificacoes.length, 100);
    T.salvar(); sino(); T.toast(titulo, texto, opc.aba);
    if (DB.config.navegador && 'Notification' in window && Notification.permission === 'granted' && document.hidden)
      new Notification(titulo, { body: texto, icon: 'orb.png' });
    if (opc.voz && DB.config.voz) filaVoz.push({ emo: opc.emo || 'surpresa', text: opc.voz });
    return n;
  };
  async function flushVoz() {  // a Furana fala o aviso quando não está ocupada
    if (!filaVoz.length || !awake || busy || speaking || mode !== 'voice') return;
    const v = filaVoz.shift(); stopRec(); await say([v]); state('idle'); relax(); listen();
  }
  function sino() {
    const n = DB.notificacoes.filter(x => !x.lida).length, b = $('#sino-n'); b.hidden = !n; b.textContent = n > 9 ? '9+' : n;
    if (!$('#notif').hidden) lista();
  }
  function lista() {
    $('#nf-lista').innerHTML = DB.notificacoes.length ? DB.notificacoes.map(n => `<button class="nf ${n.lida ? '' : 'nova'} t-${n.tipo}" data-id="${n.id}"><span class="pt"></span><span class="tx"><b>${esc(n.titulo)}</b><small>${esc(n.texto || '')}</small></span><time>${rel(n.t)}</time></button>`).join('')
      : '<p class="vz">Nenhuma notificação ainda. Lembretes de eventos e tarefas aparecem aqui.</p>';
    $('#cf-lemb').checked = DB.config.lembretes; $('#cf-voz').checked = DB.config.voz; $('#cf-pop').checked = DB.config.popup !== false; $('#cf-ant').value = String(DB.config.antecedencia);
    const p = 'Notification' in window ? Notification.permission : 'denied';
    $('#cf-nav').textContent = DB.config.navegador && p === 'granted' ? 'Avisos do navegador: ligados' : p === 'denied' ? 'Avisos do navegador: bloqueados' : 'Ativar avisos do navegador';
  }
  function ligarNotif() {
    $('#sino').onclick = e => { e.stopPropagation(); const p = $('#notif'); p.hidden = !p.hidden; $('#sino').setAttribute('aria-expanded', String(!p.hidden)); if (!p.hidden) lista(); };
    addEventListener('click', e => { if (!e.target.closest('#notif,#sino')) $('#notif').hidden = true; });
    addEventListener('keydown', e => { if (e.key === 'Escape') $('#notif').hidden = true; });
    $('#nf-lista').onclick = e => {
      const b = e.target.closest('.nf'); const n = b && DB.notificacoes.find(x => x.id === b.dataset.id); if (!n) return;
      n.lida = true; T.salvar(); sino(); if (n.aba) { $('#notif').hidden = true; T.aba(n.aba); }
    };
    $('#nf-lidas').onclick = () => { DB.notificacoes.forEach(n => { n.lida = true; }); T.salvar(); sino(); };
    $('#nf-limpar').onclick = () => { DB.notificacoes = []; T.salvar(); sino(); };
    $('#cf-lemb').onchange = e => { DB.config.lembretes = e.target.checked; T.salvar(); };
    $('#cf-voz').onchange = e => { DB.config.voz = e.target.checked; T.salvar(); };
    $('#cf-pop').onchange = e => { DB.config.popup = e.target.checked; T.salvar(); };
    $('#cf-ant').onchange = e => { DB.config.antecedencia = +e.target.value; T.salvar(); };
    $('#cf-nav').onclick = async () => {
      if (!('Notification' in window)) return T.toast('Navegador', 'Este navegador não oferece notificações.');
      DB.config.navegador = (await Notification.requestPermission()) === 'granted'; T.salvar(); lista();
    };
    $('#cf-teste').onclick = () => {
      T.notificar('sistema', 'Teste de notificação', 'Se você viu e ouviu isto, está tudo certo.', { voz: 'Teste de notificação. Está tudo certo.', emo: 'alegre' });
      const ant = DB.config.antecedencia || 10;
      T.popupEvento({ id: '', titulo: 'Teste de lembrete', cal: DB.calendarios[0]?.id, local: 'Exemplo', inicio: new Date(Date.now() + ant * MIN).toISOString() }, ant);
    };
    $('#toast').onclick = e => { const a = e.currentTarget.dataset.aba; e.currentTarget.classList.remove('vis'); e.currentTarget.hidden = true; if (a) T.aba(a); };
    // popup de lembrete: fechar, soneca de 5 min e atalho para a agenda
    $('#lem-ok').onclick = fecharLembrete;
    $('#lem-abrir').onclick = () => { fecharLembrete(); T.aba('est'); };
    $('#lem-soneca').onclick = () => {
      const e = DB.eventos.find(x => x.id === $('#lembrete').dataset.id);
      fecharLembrete(); clearTimeout(sonecaT);
      if (!e) return;
      const ini = +new Date(e.inicio); if (Date.now() >= ini) return;
      sonecaT = setTimeout(() => {
        if (DB.config.lembretes) T.popupEvento(e, Math.max(1, Math.round((ini - Date.now()) / MIN)));
      }, 5 * MIN);
      T.toast('Soneca', 'Volto a avisar em 5 minutos.');
    };
    addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#lembrete').hidden) fecharLembrete(); });
  }

  /* ---------- popup de lembrete: aparece quando falta o tempo X marcado no evento ---------- */
  let contaT = null, sonecaT = null;
  const fecharLembrete = () => {
    const cx = $('#lembrete'); if (cx) cx.hidden = true;
    clearInterval(contaT); contaT = null;
  };
  T.popupEvento = (e, m = 0) => {
    const cx = $('#lembrete'); if (!cx || !e) return;
    const cal = DB.calendarios.find(c => c.id === e.cal) || {};
    cx.style.setProperty('--c', cal.cor || '#b9a2ff');
    cx.dataset.id = e.id || '';
    const ini = +new Date(e.inicio), fim = e.fim ? +new Date(e.fim) : 0;
    $('#lem-cal').textContent = cal.nome || 'Agenda';
    $('#lem-quando').textContent = `${T.hm(new Date(ini))}${fim ? '–' + T.hm(new Date(fim)) : ''}${e.local ? ' · ' + e.local : ''}`;
    $('#lem-t').textContent = e.titulo;
    $('#lem-x').textContent = m > 0 ? `Faltam ${m} min para o seu compromisso.` : 'Seu compromisso está começando.';
    const conta = () => {
      const falta = ini - Date.now();
      if (!(falta > 0)) { $('#lem-conta').innerHTML = 'AGORA<small>começou</small>'; clearInterval(contaT); contaT = null; return; }
      const s = Math.floor(falta / 1000), hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
      $('#lem-conta').innerHTML = `${hh ? hh + 'h ' : ''}${pad(mm)}:${pad(ss)}<small>para começar</small>`;
    };
    conta(); clearInterval(contaT); contaT = setInterval(conta, 1000);
    cx.hidden = false; $('#lem-ok').focus();
  };

  /* ---------- lembretes automáticos (eventos e tarefas) ---------- */
  T.lembretes = () => {
    if (!DB.config.lembretes) return;
    const agora = Date.now();
    for (const e of DB.eventos) {
      if (e.dia || !e.inicio) continue;
      const ini = +new Date(e.inicio), ant = (e.lembrete ?? 0) * MIN, kp = `${e.id}:${e.inicio}:p`, ki = `${e.id}:${e.inicio}:i`;
      if (ant > 0 && agora >= ini - ant && agora < ini && !DB.notificados[kp]) {
        DB.notificados[kp] = agora; const m = Math.max(1, Math.round((ini - agora) / MIN));
        T.notificar('evento', e.titulo, `Começa em ${m} min${e.local ? ' · ' + e.local : ''}`, { aba: 'est', voz: `${Tr()}, ${e.titulo} começa em ${m} minutos.`, emo: 'surpresa' });
        if (DB.config.popup && awake) T.popupEvento(e, m);
      }
      if (agora >= ini && agora < ini + 2 * MIN && !DB.notificados[ki]) {
        DB.notificados[ki] = agora;
        T.notificar('evento', 'Agora: ' + e.titulo, e.local || 'Está na hora.', { aba: 'est', voz: `${Tr()}, é hora de ${e.titulo}.`, emo: 'alegre' });
      }
    }
    const h = new Date(), kd = 'tarefas:' + T.ymd(h);
    if (h.getHours() >= 8 && !DB.notificados[kd]) {
      DB.notificados[kd] = Date.now();
      const hoje = T.ymd(h), ab = DB.tarefas.filter(t => t.status !== 'feito' && t.prazo);
      const hj = ab.filter(t => t.prazo === hoje).length, at = ab.filter(t => t.prazo < hoje).length;
      if (hj || at) {
        const partes = [hj && `${hj} vence${hj > 1 ? 'm' : ''} hoje`, at && `${at} atrasada${at > 1 ? 's' : ''}`].filter(Boolean);
        T.notificar('tarefa', 'Tarefas de hoje', partes.join(' · '), { aba: 'tar', voz: `${Tr()}, nas tarefas: ${partes.join(' e ')}.`, emo: at ? 'nervosa' : 'determinada' });
      } else T.salvar();
    }
    for (const k in DB.notificados) if (agora - DB.notificados[k] > 8 * 864e5) delete DB.notificados[k];
  };

  /* ---------- uso da Furana (histórico por dia) e tile "próximo compromisso" ---------- */
  T.uso = (seg, u) => {
    const r = DB.uso[T.hojeStr()] ||= { msgs: 0, tok: 0, custo: 0, seg: 0 };
    r.msgs++; r.tok += u?.tokens || 0; r.custo += u?.custo || 0; r.seg += seg; T.salvar();
  };
  T.tick = () => {
    const el = $('#k-prox'); if (!el) return;
    const agora = Date.now(), L = DB.eventos.filter(e => !e.dia).map(e => ({ e, a: +new Date(e.inicio), b: +new Date(e.fim || e.inicio) }))
      .filter(x => x.b > agora).sort((x, y) => x.a - y.a), p = L[0];
    if (!p) { el.textContent = 'Nada marcado'; $('#k-prox-t').textContent = 'Peça: “marque uma reunião”'; $('#prox').style.borderLeftColor = ''; return; }
    const d = new Date(p.a), falta = Math.round((p.a - agora) / MIN), hojeK = T.hojeStr();
    const amanha = T.ymd(new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate() + 1));
    el.textContent = p.e.titulo; $('#prox').style.borderLeftColor = (DB.calendarios.find(c => c.id === p.e.cal) || {}).cor || '#b9a2ff';
    $('#k-prox-t').textContent = p.a <= agora ? 'acontecendo agora' : falta < 60 ? `em ${falta} min`
      : T.ymd(d) === hojeK ? `hoje às ${T.hm(d)}` : T.ymd(d) === amanha ? `amanhã às ${T.hm(d)}`
      : `${d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' })} às ${T.hm(d)}`;
  };

  /* ---------- ações vindas da Furana (blocos ```ui) ---------- */
  T.acao = w => {
    const f = { evento: T.evento, tarefa: T.tarefa, mapa: T.mapa, nota: T.nota }[w.type];
    if (!f) return false;
    try { f.acao(w); } catch (e) { feed('sis', 'Aviso', 'Não consegui aplicar o pedido: ' + e.message); }
    return true;
  };

  /* ---------- início ---------- */
  async function iniciar() {
    ABAS[0][1] = window.nomeAssistente || localStorage.getItem('furana-nome-assistente') || 'Furana';
    $('#abas').innerHTML = ABAS.map(([k, n]) => `<button class="aba" role="tab" data-a="${k}" aria-selected="${k === 'furana'}">${n}<i hidden></i></button>`).join('');
    if (typeof window.aplicarNomeAssistente === 'function') window.aplicarNomeAssistente(ABAS[0][1]);
    $('#abas').onclick = e => { const b = e.target.closest('.aba'); if (b) T.aba(b.dataset.a); };
    $('#abas').onkeydown = e => {
      if (!/^Arrow(Left|Right)$/.test(e.key)) return;
      const l = ABAS.map(a => a[0]), i = l.indexOf($('#palco').dataset.aba), j = (i + (e.key === 'ArrowRight' ? 1 : l.length - 1)) % l.length;
      T.aba(l[j]); $(`.aba[data-a=${l[j]}]`).focus();
    };
    // o avatar pequeno das outras abas acompanha a legenda da aba principal
    new MutationObserver(() => { const t = $('#legenda').textContent; $('#mini-cap').textContent = t; $('#mini-cap').hidden = !t; })
      .observe($('#legenda'), { childList: true, characterData: true, subtree: true });
    ligarNotif(); await T.carregar(); sino(); T.redesenhar();
    T.obsidianSync(); setInterval(T.obsidianSync, 8000); addEventListener('focus', () => T.obsidianSync());
    setInterval(T.lembretes, 15000); setInterval(flushVoz, 3000); setTimeout(T.lembretes, 1500);
  }
  T.vistas.inv = { mostrar() {}, desenhar() {} };
  document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', iniciar) : iniciar();
})();
