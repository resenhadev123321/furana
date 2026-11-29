/* Furana: calendário (mês e semana), eventos, janelas livres e ações vindas da Furana */
(() => {
  const T = window.Trabalho, DB = T.DB, pad = T.pad;
  const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const DSEM = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  const DLONGO = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
  const cal = { modo: 'mes', ref: new Date(), sel: new Date() };
  const calDe = id => DB.calendarios.find(c => c.id === id) || DB.calendarios[0] || { cor: '#b9a2ff', nome: '' };
  const visivel = e => calDe(e.cal).on !== false;
  const mins = s => +s.slice(11, 13) * 60 + +s.slice(14, 16);
  const hm2 = m => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
  const maiusc = s => s.charAt(0).toUpperCase() + s.slice(1);
  const local = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };

  T.eventosDoDia = (d, todos = false) => {
    const k = T.ymd(d);
    return DB.eventos.filter(e => (todos || visivel(e)) && e.inicio.slice(0, 10) <= k && (e.fim || e.inicio).slice(0, 10) >= k)
      .sort((a, b) => (b.dia ? 1 : 0) - (a.dia ? 1 : 0) || a.inicio.localeCompare(b.inicio));
  };
  T.janelaLivre = (d, de = 8, ate = 20) => {  // minutos livres entre 08h e 20h e a maior janela contínua
    const k = T.ymd(d), ini = de * 60, fim = ate * 60;
    const oc = T.eventosDoDia(d, true).filter(e => !e.dia).map(e => {
      const a = e.inicio.slice(0, 10) < k ? 0 : mins(e.inicio), b = (e.fim || e.inicio).slice(0, 10) > k ? 1440 : mins(e.fim || e.inicio);
      return [Math.max(ini, a), Math.min(fim, b)];
    }).filter(x => x[1] > x[0]).sort((x, y) => x[0] - y[0]);
    let cur = ini, total = 0, melhor = [0, 0, 0];
    const gap = (a, b) => { if (b > a) { total += b - a; if (b - a > melhor[2]) melhor = [a, b, b - a]; } };
    for (const [a, b] of oc) { gap(cur, a); cur = Math.max(cur, b); }
    gap(cur, fim);
    return { total, melhor };
  };
  T.livreTxt = d => {
    const { total, melhor } = T.janelaLivre(d);
    return total ? `Livre das 08h às 20h: ${Math.floor(total / 60)}h${pad(total % 60)}. Maior janela: ${hm2(melhor[0])} às ${hm2(melhor[1])}.` : 'Dia cheio entre 08h e 20h.';
  };

  /* ---------- eventos: criar, editar, remover ---------- */
  const dataHora = s => {
    s = String(s ?? '').trim().replace(' ', 'T');
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return { d: s, h: null };
    const m = s.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/); return m ? { d: m[1], h: `${m[2]}:${m[3]}` } : null;
  };
  const calId = v => { const x = T.sem(v), c = DB.calendarios.find(c => T.sem(c.id) === x || T.sem(c.nome) === x); return c ? c.id : null; };
  function normEv(w, base = {}) {
    const e = { ...base };
    if (w.titulo != null) e.titulo = String(w.titulo).trim().slice(0, 120) || 'Sem título';
    if (w.cal != null) e.cal = calId(w.cal) || base.cal || 'pessoal';
    if (w.local != null) e.local = String(w.local).slice(0, 120);
    if (w.lembrete !== undefined) { const n = Number(w.lembrete); e.lembrete = w.lembrete === null || w.lembrete === '' || !(n > 0) ? null : n; }
    if (w.inicio != null || w.dia != null) {
      const i = dataHora(w.inicio ?? base.inicio); if (!i) throw new Error('data de início inválida');
      const dia = w.dia != null ? !!w.dia : (w.inicio != null && i.h === null) || !!base.dia;
      if (dia) { const f = dataHora(w.fim); e.dia = true; e.inicio = `${i.d}T00:00`; e.fim = `${f ? f.d : i.d}T23:59`; }
      else {
        e.dia = false; e.inicio = `${i.d}T${i.h || '09:00'}`;
        const f = w.fim != null ? dataHora(w.fim) : null; let fim = f ? `${f.d}T${f.h || i.h || '10:00'}` : null;
        if (!fim || fim <= e.inicio) { const x = new Date(e.inicio); x.setHours(x.getHours() + 1); fim = T.iso(x); }
        e.fim = fim;
      }
    }
    return e;
  }
  const rot = e => `${e.titulo}, ${e.inicio.slice(8, 10)}/${e.inicio.slice(5, 7)}${e.dia ? '' : ' às ' + e.inicio.slice(11, 16)}`;
  const conflito = e => e.dia ? null : DB.eventos.find(o => o.id !== e.id && !o.dia && o.inicio < e.fim && (o.fim || o.inicio) > e.inicio) || null;

  T.evento = {
    criar(w) {
      const e = { id: T.id('e'), cal: DB.calendarios[0].id, titulo: 'Sem título', local: '', lembrete: DB.config.antecedencia, ...normEv(w) };
      if (!e.inicio) throw new Error('faltou a data do evento');
      DB.eventos.push(e); const c = conflito(e); cal.sel = local(e.inicio.slice(0, 10)); cal.ref = new Date(cal.sel);
      T.mudou(); T.toast('Evento criado', rot(e) + (c ? `. Atenção: conflita com “${c.titulo}”.` : ''), 'est'); feed('pn', 'Calendário', 'criou ' + rot(e)); return e;
    },
    editar(id, w) {
      const e = DB.eventos.find(x => x.id === id); if (!e) throw new Error('evento não encontrado');
      if (w.inicio != null && w.fim == null && !e.dia) {  // mudou só o início: mantém a duração
        const dur = +new Date(e.fim) - +new Date(e.inicio), i = dataHora(w.inicio);
        if (i) w = { ...w, fim: T.iso(new Date(+new Date(`${i.d}T${i.h || e.inicio.slice(11, 16)}`) + dur)) };
      }
      Object.assign(e, normEv(w, e)); delete e.exemplo; T.mudou();
      T.toast('Evento atualizado', rot(e), 'est'); feed('pn', 'Calendário', 'atualizou ' + rot(e)); return e;
    },
    remover(id) {
      const i = DB.eventos.findIndex(x => x.id === id); if (i < 0) throw new Error('evento não encontrado');
      const [e] = DB.eventos.splice(i, 1); T.mudou(); T.toast('Evento removido', rot(e)); feed('pn', 'Calendário', 'removeu ' + rot(e));
    },
    achar(w) {
      const id = String(w.id || '').replace('#', ''); if (id) return DB.eventos.find(e => e.id === id) || null;
      const t = T.sem(w.titulo); if (!t) return null; const agora = T.iso(new Date());
      return DB.eventos.filter(e => T.sem(e.titulo).includes(t))
        .sort((a, b) => (a.inicio >= agora ? 0 : 1) - (b.inicio >= agora ? 0 : 1) || a.inicio.localeCompare(b.inicio))[0] || null;
    },
    acao(w) {
      const a = T.sem(w.acao || 'criar');
      if (a === 'criar' || a === 'adicionar') return this.criar(w);
      const e = this.achar(w); if (!e) throw new Error('não achei esse evento');
      return /remov|apag|exclu|cancel/.test(a) ? this.remover(e.id) : this.editar(e.id, w);
    },
  };

  /* ---------- desenho ---------- */
  const chip = e => `<span class="chip" data-e="${e.id}" style="--c:${calDe(e.cal).cor}" title="${esc(e.titulo)}">${e.dia ? '' : e.inicio.slice(11, 16) + ' '}${esc(e.titulo)}</span>`;
  const horario = e => e.dia ? 'dia todo' : `${e.inicio.slice(11, 16)}–${(e.fim || e.inicio).slice(11, 16)}`;
  function gradeMes() {
    const r = cal.ref, p = new Date(r.getFullYear(), r.getMonth(), 1), ini = new Date(p.getFullYear(), p.getMonth(), 1 - p.getDay());
    const hoje = T.hojeStr(), sel = T.ymd(cal.sel);
    let h = DSEM.map(d => `<div class="cab">${d}</div>`).join('');
    for (let i = 0; i < 42; i++) {
      const d = new Date(ini.getFullYear(), ini.getMonth(), ini.getDate() + i), k = T.ymd(d), es = T.eventosDoDia(d);
      h += `<div class="dia${d.getMonth() !== r.getMonth() ? ' fora' : ''}${k === hoje ? ' hoje' : ''}${k === sel ? ' sel' : ''}" data-d="${k}"><b>${d.getDate()}</b>${es.slice(0, 3).map(chip).join('')}${es.length > 3 ? `<span class="mais">+${es.length - 3} mais</span>` : ''}</div>`;
    }
    return `<div class="mes">${h}</div>`;
  }
  function gradeSemana() {
    const r = cal.ref, ini = new Date(r.getFullYear(), r.getMonth(), r.getDate() - r.getDay()), hoje = T.hojeStr(), sel = T.ymd(cal.sel);
    let h = '';
    for (let i = 0; i < 7; i++) {
      const d = new Date(ini.getFullYear(), ini.getMonth(), ini.getDate() + i), k = T.ymd(d), es = T.eventosDoDia(d);
      h += `<div class="col-s${k === hoje ? ' hoje' : ''}${k === sel ? ' sel' : ''}" data-d="${k}"><div class="cs-h"><small>${DSEM[i]}</small><b>${d.getDate()}</b></div>`
        + (es.map(e => `<button class="ev3" data-e="${e.id}" style="--c:${calDe(e.cal).cor}"><time>${horario(e)}</time><b>${esc(e.titulo)}</b>${e.local ? `<small>${esc(e.local)}</small>` : ''}</button>`).join('') || '<p class="vz">livre</p>') + '</div>';
    }
    return `<div class="semana">${h}</div>`;
  }
  function painelDia() {
    const d = cal.sel, es = T.eventosDoDia(d);
    $('#cal-dia').innerHTML = `<h3>${maiusc(DLONGO[d.getDay()])}, ${d.getDate()} de ${MESES[d.getMonth()]}</h3>`
      + (es.length ? es.map(e => `<button class="ev2" data-e="${e.id}" style="--c:${calDe(e.cal).cor}"><time>${e.dia ? 'dia todo' : e.inicio.slice(11, 16)}</time><span><b>${esc(e.titulo)}</b><small>${esc(calDe(e.cal).nome)}${e.local ? ' · ' + esc(e.local) : ''}</small></span></button>`).join('')
        : '<p class="vz">Nada marcado. Peça à Furana (“marque dentista amanhã às 10h”) ou use o botão.</p>')
      + `<p class="livre">${T.livreTxt(d)}</p><button class="btn pri" data-novo>+ Evento neste dia</button>`;
  }
  function desenhar() {
    if (!$('#cal-grade')) return; // calendário não montado nesta página
    const r = cal.ref;
    if (cal.modo === 'mes') $('#cal-tit').textContent = `${maiusc(MESES[r.getMonth()])} de ${r.getFullYear()}`;
    else {
      const a = new Date(r.getFullYear(), r.getMonth(), r.getDate() - r.getDay()), b = new Date(a.getFullYear(), a.getMonth(), a.getDate() + 6);
      $('#cal-tit').textContent = `${a.getDate()} ${MESES[a.getMonth()].slice(0, 3)} – ${b.getDate()} ${MESES[b.getMonth()].slice(0, 3)} ${b.getFullYear()}`;
    }
    $('#cal-leg').innerHTML = DB.calendarios.map(c => `<button class="leg${c.on === false ? ' off' : ''}" data-c-id="${c.id}" style="--c:${c.cor}" aria-pressed="${c.on !== false}"><i></i>${esc(c.nome)}</button>`).join('');
    $('#cal-grade').innerHTML = cal.modo === 'mes' ? gradeMes() : gradeSemana();
    painelDia(); $('#cal-ex').hidden = !DB.exemplo;
    $$('#v-cal [data-modo]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.modo === cal.modo)));
  }

  /* ---------- diálogo do evento ---------- */
  const dlg = $('#dlg-ev'), f = $('#f-ev');
  let editando = null;
  function abrirEvento(e, dataStr) {
    editando = e || null; const h = new Date();
    $('#dlg-ev-t').textContent = e ? 'Editar evento' : 'Novo evento';
    f.cal.innerHTML = DB.calendarios.map(c => `<option value="${c.id}">${esc(c.nome)}</option>`).join('');
    f.titulo.value = e?.titulo || ''; f.cal.value = e?.cal || DB.calendarios[0].id; f.data.value = e ? e.inicio.slice(0, 10) : dataStr;
    f.dia.checked = !!e?.dia;
    f.ini.value = e && !e.dia ? e.inicio.slice(11, 16) : `${pad(Math.min(h.getHours() + 1, 22))}:00`;
    f.fim.value = e && !e.dia ? (e.fim || e.inicio).slice(11, 16) : `${pad(Math.min(h.getHours() + 2, 23))}:00`;
    f.local.value = e?.local || ''; f.lembrete.value = e ? (e.lembrete == null ? '' : String(e.lembrete)) : String(DB.config.antecedencia);
    f.ini.disabled = f.fim.disabled = f.dia.checked;
    $('#ev-del').hidden = !e; $('#ev-del').textContent = 'Excluir'; $('#ev-del').dataset.arm = '';
    dlg.returnValue = ''; dlg.showModal(); f.titulo.focus();
  }
  f.dia.onchange = () => { f.ini.disabled = f.fim.disabled = f.dia.checked; };
  $('#ev-del').onclick = e => {
    const b = e.currentTarget; if (!b.dataset.arm) { b.dataset.arm = '1'; b.textContent = 'Confirmar exclusão'; return; }
    T.evento.remover(editando.id); dlg.close('del');
  };
  dlg.addEventListener('close', () => {
    if (dlg.returnValue !== 'ok') return;
    const dia = f.dia.checked, d = f.data.value;
    const w = { titulo: f.titulo.value.trim() || 'Sem título', cal: f.cal.value, local: f.local.value.trim(), lembrete: f.lembrete.value === '' ? null : +f.lembrete.value,
      dia, inicio: `${d}T${dia ? '00:00' : f.ini.value || '09:00'}`, fim: `${d}T${dia ? '23:59' : f.fim.value || '10:00'}` };
    editando ? T.evento.editar(editando.id, w) : T.evento.criar(w);
  });

  /* ---------- cliques ---------- */
  $('#v-cal')?.addEventListener('click', e => {
    const nav = e.target.closest('[data-c]');
    if (nav) {
      const n = +nav.dataset.c;
      if (n === 0) { cal.ref = new Date(); cal.sel = new Date(); }
      else { cal.ref = cal.modo === 'mes' ? new Date(cal.ref.getFullYear(), cal.ref.getMonth() + n, 1) : new Date(cal.ref.getFullYear(), cal.ref.getMonth(), cal.ref.getDate() + 7 * n); cal.sel = new Date(cal.ref); }
      return desenhar();
    }
    const m = e.target.closest('[data-modo]'); if (m) { cal.modo = m.dataset.modo; return desenhar(); }
    const l = e.target.closest('[data-c-id]');
    if (l) { const c = DB.calendarios.find(x => x.id === l.dataset.cId); c.on = c.on === false; T.salvar(); return T.redesenhar(); }
    const ev = e.target.closest('[data-e]'); if (ev) { const x = DB.eventos.find(q => q.id === ev.dataset.e); if (x) abrirEvento(x); return; }
    if (e.target.closest('[data-novo]') || e.target.closest('#ev-novo')) return abrirEvento(null, T.ymd(cal.sel));
    if (e.target.closest('#ex-rem')) return T.removerExemplos();
    const d = e.target.closest('[data-d]'); if (d) { cal.sel = local(d.dataset.d); desenhar(); }
  });
  $('#v-cal')?.addEventListener('dblclick', e => { const d = e.target.closest('[data-d]'); if (d && !e.target.closest('[data-e]')) abrirEvento(null, d.dataset.d); });

  T.vistas.cal = { desenhar };
})();
