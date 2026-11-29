/* Furana: estatísticas de agenda, tarefas, uso da Furana e conteúdo */
(() => {
  const T = window.Trabalho, DB = T.DB, pad = T.pad;
  const DSEM = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  const dmais = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const dec = n => n.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
  const horas = e => e.dia ? 0 : Math.max(0, (new Date(e.fim || e.inicio) - new Date(e.inicio)) / 36e5);
  const fmtH = h => h >= 10 ? Math.round(h) + 'h' : dec(h) + 'h';
  const nos = n => 1 + (n.f || []).reduce((s, f) => s + nos(f), 0);
  const colunas = (vals, rot, cor) => {
    const mx = Math.max(1, ...vals);
    return `<div class="col-g">${vals.map((v, i) => `<div title="${rot[i]}: ${v}"><i style="height:${Math.max(2, v / mx * 100)}%${cor ? ';background:' + cor : ''}"></i><small>${rot[i]}</small></div>`).join('')}</div>`;
  };
  const barrasH = linhas => {
    const mx = Math.max(1, ...linhas.map(l => l.v));
    return `<div class="hb">${linhas.map(l => `<div><span>${esc(l.nome)}</span><u><i style="width:${l.v / mx * 100}%;--c:${l.cor}"></i></u><b>${l.txt}</b></div>`).join('')}</div>`;
  };

  function desenhar() {
    const agora = new Date(), hoje = dmais(agora, 0), hojeK = T.ymd(hoje), E = DB.eventos;
    const semIni = dmais(hoje, -hoje.getDay()), semFim = dmais(semIni, 7), mesIni = new Date(hoje.getFullYear(), hoje.getMonth(), 1), mesFim = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 1);
    const entre = (a, b) => E.filter(e => +new Date(e.inicio) >= +a && +new Date(e.inicio) < +b);
    const evSem = entre(semIni, semFim), evMes = entre(mesIni, mesFim), nHoje = entre(hoje, dmais(hoje, 1)).length;
    const porDia = Array.from({ length: 7 }, (_, i) => entre(dmais(semIni, i), dmais(semIni, i + 1)).length), maxN = Math.max(...porDia);
    const prox = E.filter(e => !e.dia && new Date(e.inicio) >= agora).sort((a, b) => a.inicio.localeCompare(b.inicio))[0];
    const prox14 = Array.from({ length: 14 }, (_, i) => entre(dmais(hoje, i), dmais(hoje, i + 1)).length), rot14 = Array.from({ length: 14 }, (_, i) => pad(dmais(hoje, i).getDate()));
    const porCal = DB.calendarios.map(c => { const l = evMes.filter(e => e.cal === c.id); return { nome: c.nome, cor: c.cor, n: l.length, h: l.reduce((s, e) => s + horas(e), 0) }; });
    const tf = DB.tarefas, abertas = tf.filter(t => t.status !== 'feito'), feitas = tf.length - abertas.length, pct = tf.length ? Math.round(feitas / tf.length * 100) : 0;
    const atras = abertas.filter(t => t.prazo && t.prazo < hojeK).length, venceHoje = abertas.filter(t => t.prazo === hojeK).length;
    const prs = ['alta', 'media', 'baixa'].map(p => ({ nome: p === 'media' ? 'média' : p, v: abertas.filter(t => (t.prioridade || 'media') === p).length, cor: { alta: '#ff3b4e', media: '#ffd479', baixa: '#1fe08a' }[p] }));
    const livre = T.janelaLivre(hoje), dias = Array.from({ length: 14 }, (_, i) => T.ymd(dmais(hoje, i - 13)));
    const usoMsgs = dias.map(k => DB.uso[k]?.msgs || 0), usoAll = Object.values(DB.uso);
    const msgs = usoAll.reduce((s, u) => s + u.msgs, 0), tok = usoAll.reduce((s, u) => s + u.tok, 0), custo = usoAll.reduce((s, u) => s + u.custo, 0), seg = usoAll.reduce((s, u) => s + u.seg, 0);
    const palavras = DB.notas.reduce((s, n) => s + ((n.texto || '').trim() ? n.texto.trim().split(/\s+/).length : 0), 0);
    const quando = e => `${e.inicio.slice(8, 10)}/${e.inicio.slice(5, 7)} ${e.inicio.slice(11, 16)}`;

    $('#est').innerHTML = (DB.exemplo ? '<p class="exemplo" style="grid-column:1/-1">Os números incluem dados de exemplo. <button class="btn" id="est-ex">Remover exemplos</button></p>' : '')
      + `<section class="card"><h3>Agenda</h3>
        <div class="tres"><div><div class="lb">Hoje</div><div class="nm" style="color:var(--vd)">${nHoje}</div></div><div><div class="lb">Esta semana</div><div class="nm">${evSem.length}</div></div><div><div class="lb">Este mês</div><div class="nm">${evMes.length}</div></div></div>
        <div class="linha"><span>Horas agendadas na semana</span><b>${fmtH(evSem.reduce((s, e) => s + horas(e), 0))}</b></div>
        <div class="linha"><span>Dia mais cheio da semana</span><b>${maxN ? `${DSEM[porDia.indexOf(maxN)]} (${maxN})` : '—'}</b></div>
        <div class="linha"><span>Próximo compromisso</span><b>${prox ? `${esc(prox.titulo)} · ${quando(prox)}` : 'nada marcado'}</b></div></section>`
      + `<section class="card"><h3>Próximos 14 dias</h3>${colunas(prox14, rot14)}<div class="linha"><span>Eventos no período</span><b>${prox14.reduce((a, b) => a + b, 0)}</b></div></section>`
      + `<section class="card"><h3>Por calendário (este mês)</h3>${porCal.length ? barrasH(porCal.map(c => ({ nome: c.nome, cor: c.cor, v: c.h || c.n, txt: `${c.n} · ${fmtH(c.h)}` }))) : '<p class="vz">Sem calendários.</p>'}</section>`
      + `<section class="card"><h3>Hoje: tempo livre</h3><div class="nm">${Math.floor(livre.total / 60)}h${pad(livre.total % 60)}</div><p class="vz">${esc(T.livreTxt(hoje))}</p></section>`
      + `<section class="card"><h3>Tarefas</h3><div class="duas"><div class="anel" style="--p:${pct}%"><b>${pct}%</b></div><div style="flex:1;display:grid;gap:6px">
        <div class="linha"><span>Abertas</span><b>${abertas.length}</b></div><div class="linha"><span>Concluídas</span><b>${feitas}</b></div>
        <div class="linha"><span>Atrasadas</span><b style="color:${atras ? 'var(--vm)' : 'inherit'}">${atras}</b></div><div class="linha"><span>Vencem hoje</span><b style="color:${venceHoje ? 'var(--am)' : 'inherit'}">${venceHoje}</b></div></div></div>
        ${abertas.length ? barrasH(prs.map(p => ({ ...p, txt: p.v }))) : ''}</section>`
      + `<section class="card"><h3>Uso da Furana (14 dias)</h3>${colunas(usoMsgs, dias.map(k => k.slice(8)), '#1fe08a')}
        <div class="linha"><span>Mensagens</span><b>${msgs}</b></div><div class="linha"><span>Tokens</span><b>${tok >= 1000 ? dec(tok / 1000) + 'k' : tok}</b></div>
        <div class="linha"><span>Custo</span><b>US$ ${custo.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b></div>
        <div class="linha"><span>Tempo médio de resposta</span><b>${msgs ? dec(seg / msgs) + ' s' : '—'}</b></div></section>`
      + `<section class="card"><h3>Conteúdo</h3><div class="tres"><div><div class="lb">Mapas</div><div class="nm">${DB.mapas.length}</div></div><div><div class="lb">Nós</div><div class="nm">${DB.mapas.reduce((s, m) => s + nos(m.raiz), 0)}</div></div><div><div class="lb">Notas</div><div class="nm">${DB.notas.length}</div></div></div>
        <div class="linha"><span>Palavras em notas</span><b>${palavras}</b></div><div class="linha"><span>Eventos cadastrados</span><b>${E.length}</b></div><div class="linha"><span>Tarefas cadastradas</span><b>${tf.length}</b></div></section>`;
  }
  $('#est').addEventListener('click', e => { if (e.target.id === 'est-ex') T.removerExemplos(); });
  setInterval(() => { if ($('#palco').dataset.aba === 'est') desenhar(); }, 30000);
  T.vistas.est = { desenhar() { desenhar(); T.vistas.cal?.desenhar?.(); } };
})();
