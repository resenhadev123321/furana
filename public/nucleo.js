/* Furana — aba Núcleo: agentes, execuções, memória, projetos, sugestões, padrões, previsão e segurança. */
(() => {
  const T = window.Trabalho;
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const dt = ts => ts ? new Date(ts).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
  const dur = ms => !ms ? '—' : ms < 60000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60000)} min`;
  const pct = n => `${Math.round((Number(n) || 0) * 100)}%`;
  const money = n => `US$ ${(Number(n) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
  const CATS = { curto: 'Curto prazo', longo: 'Longo prazo', projeto: 'Projetos', preferencia: 'Preferências', decisao: 'Decisões', contexto: 'Contexto' };
  const CLASSE_EXEC = { rascunho: 'neutro', planejando: 'info', executando: 'info', pausada: 'espera', validando: 'info', concluida: 'ok', concluida_com_ressalvas: 'espera', falhou: 'erro', cancelada: 'neutro' };
  const CLASSE_TAREFA = { pendente: 'neutro', executando: 'info', aguardando_aprovacao: 'espera', concluida: 'ok', falhou: 'erro', bloqueada: 'erro', cancelada: 'neutro' };
  const ABAS = [['visao', 'Visão geral'], ['exec', 'Execuções'], ['memoria', 'Memória'], ['projetos', 'Projetos'], ['sugestoes', 'Sugestões'], ['padroes', 'Padrões'], ['previsao', 'Previsão'], ['seguranca', 'Segurança']];
  const S = {
    visao: 'visao', est: null, estEm: 0, exec: null, execDetalhe: null, projetosLista: [],
    memoria: null, busca: null, projetos: null, projetoAberto: null, projetoDetalhe: null,
    proativo: null, clone: null, previsao: null, seg: null,
  };

  const api = async (caminho, { method = 'GET', body = null } = {}) => {
    const r = await fetch('/api/core' + caminho, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `Falha ${r.status}`);
    return j;
  };
  const aviso = (m) => { try { T.toast('Núcleo', String(m || '').slice(0, 300)); } catch { alert(m); } };
  const badge = (texto, classe = 'neutro') => `<span class="nu-badge ${classe}">${esc(String(texto || '').replace(/_/g, ' '))}</span>`;
  const tag = t => `<span class="nu-tag">${esc(t)}</span>`;

  async function atualizarStatus() {
    const el = $('#nu-status');
    if (!el) return;
    try {
      const est = S.est && Date.now() - S.estEm < 6000 ? S.est : await api('/estado');
      S.est = est; S.estEm = Date.now();
      const s = est.seguranca, ex = est.execucoes;
      el.innerHTML = `<span class="nu-chip">Autonomia <b>${s.autonomia.id}/4</b> · ${esc(s.autonomia.nome)}</span>`
        + `<span class="nu-chip ${ex.ativas.length ? 'vd' : ''}">Ativas <b>${ex.ativas.length}</b></span>`
        + `<span class="nu-chip ${s.aprovacoesPendentes ? 'am' : ''}">Aprovações <b>${s.aprovacoesPendentes}</b></span>`
        + `<span class="nu-chip">Memória <b>${est.memoria.total}</b></span>`
        + `<span class="nu-chip ${est.proativo.pendentes ? 'am' : ''}">Sugestões <b>${est.proativo.pendentes}</b></span>`;
    } catch { /* o status é secundário: a aba continua utilizável */ }
  }

  /* ---------- visão geral ---------- */
  function vVisao(est) {
    const s = est.seguranca, m = est.modelos, mem = est.memoria, pr = est.projetos, ex = est.execucoes, pro = est.proativo, cl = est.clone, pv = est.previsao?.ultima;
    const topModelos = (m.catalogo || []).slice(0, 6).map(x => `<div class="nu-linha"><span>${esc(x.nome || x.id)}${x.preferido ? ' · preferido' : ''}${x.disponivel ? '' : ' · bloqueado'}</span><b>${Math.round(x.score || 0)}</b></div>`).join('');
    return `
      <div class="nu-grade">
        <article class="nu-card"><h3>Autonomia</h3><div class="nu-num">${s.autonomia.id}/4</div><div class="nu-sub">${esc(s.autonomia.nome)}<br>${esc(s.autonomia.descricao)}</div></article>
        <article class="nu-card"><h3>Execuções</h3><div class="nu-num">${ex.estatisticas.total}</div><div class="nu-linha"><span>Sucesso</span><b>${ex.estatisticas.taxaSucesso}%</b></div><div class="nu-linha"><span>Duração média</span><b>${dur(ex.estatisticas.duracaoMediaMs)}</b></div><div class="nu-linha"><span>Ativas agora</span><b>${ex.ativas.length}</b></div></article>
        <article class="nu-card"><h3>Memória</h3><div class="nu-num">${mem.total}</div><div class="nu-sub">${Object.entries(mem.porCategoria || {}).filter(([, n]) => n).map(([k, n]) => `${esc(CATS[k] || k)}: ${n}`).join(' · ') || 'Nada registrado ainda.'}</div><div class="nu-linha"><span>Vetores</span><b>${mem.embeddings?.vetores || 0}</b></div></article>
        <article class="nu-card"><h3>Projetos</h3><div class="nu-num">${pr.total}</div><div class="nu-linha"><span>Ativos</span><b>${pr.porStatus?.ativo || 0}</b></div><div class="nu-linha"><span>Tarefas abertas</span><b>${pr.tarefas?.abertas || 0}</b></div><div class="nu-linha"><span>Atrasadas</span><b>${pr.tarefas?.atrasadas || 0}</b></div></article>
        <article class="nu-card"><h3>Sugestões</h3><div class="nu-num">${pro.pendentes}</div><div class="nu-linha"><span>Relatórios</span><b>${pro.relatorios}</b></div><div class="nu-linha"><span>Última análise</span><b>${dt(pro.ultimaAnalise)}</b></div><div class="nu-linha"><span>Aceitas</span><b>${pro.meta?.aceitas || 0}</b></div></article>
        <article class="nu-card"><h3>Padrões</h3><div class="nu-num">${cl.porStatus?.confirmado || 0}</div><div class="nu-sub">${cl.porStatus?.sugerido || 0} sugerido(s), ${cl.porStatus?.ignorado || 0} ignorado(s).</div><div class="nu-linha"><span>Total observado</span><b>${cl.total}</b></div></article>
        <article class="nu-card"><h3>Previsão</h3>${pv ? `<div class="nu-num">${pct(pv.carga?.riscoGeral)}</div><div class="nu-sub">risco de carga · confiança ${pct(pv.confiancaGeral)}</div><div class="nu-linha"><span>Tarefas abertas</span><b>${pv.carga?.tarefasAbertas ?? 0}</b></div><div class="nu-linha"><span>Custo 30 dias</span><b>${pv.custos ? money(pv.custos.previsao30dias) : '—'}</b></div>` : '<p class="nu-vazio">Nenhuma previsão gerada ainda. Abra a aba Previsão.</p>'}</article>
        <article class="nu-card"><h3>Modelos</h3><div class="nu-num">${m.totalModelos}</div><div class="nu-linha"><span>Tokens totais</span><b>${m.usoTotal?.tokens || 0}</b></div><div class="nu-linha"><span>Custo total</span><b>${money(m.usoTotal?.custo || 0)}</b></div><div class="nu-linha"><span>Bloqueados</span><b>${Object.keys(m.bloqueios || {}).length}</b></div></article>
      </div>
      <section class="nu-card"><h3>Agentes do núcleo</h3><div class="nu-agentes">${(est.agentes || []).map(a => `<div class="nu-agente"><b>${a.emoji || '•'} ${esc(a.nome)}</b><p>${esc(a.descricao)}</p><small>${(a.especialidades || []).map(esc).join(' · ')}${a.disponivelNoOpenCode === false ? ' · usando o agente principal com este papel' : ''}</small></div>`).join('')}</div></section>
      <div class="nu-grid2">
        <section class="nu-card"><h3>Modelos por pontuação</h3>${topModelos || '<p class="nu-vazio">Nenhum modelo no catálogo.</p>'}</section>
        <section class="nu-card"><h3>Segurança</h3><div class="nu-linha"><span>Aprovações pendentes</span><b>${s.aprovacoesPendentes}</b></div><div class="nu-linha"><span>Auto-autorizadas</span><b>${(s.autonomia.autoAutorizado || []).length}</b></div><div class="nu-linha"><span>Último hash da auditoria</span><b style="font-size:10.5px">${esc(String(s.auditoria?.ultimoHash || '—').slice(0, 16))}</b></div><button class="btn" type="button" data-nu-aba="seguranca">Abrir segurança</button></section>
      </div>`;
  }

  /* ---------- execuções ---------- */
  function vExec() {
    const d = S.exec || { execucoes: [], estatisticas: {} }, st = d.estatisticas || {};
    const projs = S.projetosLista || [];
    const form = `<form class="nu-form" id="nu-form-exec">
      <h3>Nova execução</h3>
      <label>Objetivo<textarea name="objetivo" required minlength="5" maxlength="4000" placeholder="O que o núcleo deve realizar? Descreva o resultado esperado."></textarea></label>
      <div class="nu-l2">
        <label>Projeto<select name="projetoId"><option value="">Sem projeto</option>${projs.map(p => `<option value="${esc(p.id)}">${esc(p.nome)}</option>`).join('')}</select></label>
        <label>Máximo de tarefas<input name="maxTarefas" type="number" min="1" max="12" value="6"></label>
        <label>Modelo (opcional)<input name="modelo" placeholder="automático pelo tipo de tarefa"></label>
      </div>
      <div class="nu-acoes"><button class="btn pri" type="submit">Criar e executar</button><span class="nu-sub">Tarefas independentes rodam em paralelo. Ações sensíveis pedem autorização.</span></div>
    </form>`;
    const stats = `<div class="nu-grade">
      <article class="nu-card"><h3>Total</h3><div class="nu-num">${st.total || 0}</div></article>
      <article class="nu-card"><h3>Sucesso</h3><div class="nu-num">${st.taxaSucesso || 0}%</div></article>
      <article class="nu-card"><h3>Duração média</h3><div class="nu-num" style="font-size:20px">${dur(st.duracaoMediaMs)}</div></article>
      <article class="nu-card"><h3>Tokens</h3><div class="nu-num" style="font-size:20px">${st.tokensTotais || 0}</div><div class="nu-sub">${money(st.custoTotal || 0)}</div></article>
    </div>`;
    const lista = (d.execucoes || []).map(e => {
      const t = e.tarefas || {};
      const acoes = [];
      if (['rascunho', 'planejando', 'executando', 'pausada'].includes(e.status)) acoes.push(`<button class="btn" type="button" data-exec-acao="pausar" data-id="${e.id}">Pausar</button>`);
      if (e.status === 'pausada') acoes.push(`<button class="btn" type="button" data-exec-acao="retomar" data-id="${e.id}">Retomar</button>`);
      if (!['concluida', 'concluida_com_ressalvas', 'cancelada'].includes(e.status)) acoes.push(`<button class="btn perigo" type="button" data-exec-acao="cancelar" data-id="${e.id}">Cancelar</button>`);
      return `<article class="nu-item ${e.status === 'falhou' ? 'alta' : ''}">
        <div class="nu-item-topo"><b>${esc(e.objetivo)}</b>${badge(e.status, CLASSE_EXEC[e.status] || 'neutro')}</div>
        <div class="nu-prog"><i style="width:${Math.max(0, Math.min(100, e.progresso || 0))}%"></i></div>
        <small>${t.concluidas || 0}/${t.total || 0} tarefas · ${e.progresso || 0}% · ${dt(e.criadoEm)}${e.erro ? ' · ' + esc(e.erro) : ''}</small>
        <div class="nu-acoes"><button class="btn" type="button" data-exec-abrir="${e.id}">Detalhes</button>${acoes.join('')}</div>
      </article>`;
    }).join('') || '<p class="nu-vazio">Nenhuma execução ainda. Crie a primeira acima.</p>';
    return `${form}${stats}<section class="nu-card"><h3>Execuções recentes</h3><div class="nu-lista">${lista}</div></section>${detalheExec()}`;
  }

  function detalheExec() {
    const e = S.execDetalhe;
    if (!e) return '';
    const tarefas = (e.tarefas || []).map(t => `<div class="nu-tarefa"><span>${badge(t.status, CLASSE_TAREFA[t.status] || 'neutro')}</span><div><b>${esc(t.titulo)}</b> <small>· ${esc(t.agente)}${t.erro ? ' · ' + esc(t.erro) : ''}</small>${t.resultado ? `<details><summary>Resultado</summary><pre>${esc(t.resultado)}</pre></details>` : ''}</div><small>${t.tentativas ? t.tentativas + ' tentativa(s)' : ''}</small></div>`).join('');
    const v = e.validacao;
    return `<section class="nu-det">
      <div class="nu-item-topo"><h4>${esc(e.objetivo)}</h4>${badge(e.status, CLASSE_EXEC[e.status] || 'neutro')}</div>
      <div class="nu-linha"><span>Progresso</span><b>${e.progresso || 0}% · ${(e.tarefas || []).filter(t => t.status === 'concluida').length}/${(e.tarefas || []).length}</b></div>
      <div class="nu-prog"><i style="width:${e.progresso || 0}%"></i></div>
      ${e.plano?.resumo ? `<p class="nu-sub">${esc(e.plano.resumo)}</p>` : ''}
      <div class="nu-tarefas">${tarefas || '<p class="nu-vazio">Sem tarefas registradas.</p>'}</div>
      ${v ? `<div class="nu-linha"><span>Validação</span><b>${v.ok === true ? 'aprovado' : v.ok === false ? 'com problemas' : 'inconclusivo'} · confiança ${pct(v.confianca)}</b></div>${(v.problemas || []).length ? `<p class="nu-sub">Problemas: ${esc(v.problemas.join('; '))}</p>` : ''}` : ''}
      ${e.relatorio ? `<details><summary>Relatório completo</summary><pre>${esc(e.relatorio)}</pre></details>` : ''}
      <div class="nu-acoes"><button class="btn" type="button" data-exec-fechar="1">Fechar detalhes</button></div>
    </section>`;
  }

  /* ---------- memória ---------- */
  function vMemoria() {
    const m = S.memoria || { total: 0, itens: [] };
    const projs = S.projetosLista || [];
    const resultados = S.busca ? `<section class="nu-card"><h3>Busca: ${esc(S.busca.q)}</h3><div class="nu-lista">${(S.busca.resultados || []).map(memItem).join('') || '<p class="nu-vazio">Nada encontrado.</p>'}</div></section>` : '';
    const form = `<form class="nu-form" id="nu-form-mem">
      <h3>Registrar memória</h3>
      <div class="nu-l2">
        <label>Título<input name="titulo" maxlength="160" placeholder="Resumo curto"></label>
        <label>Categoria<select name="categoria">${Object.entries(CATS).map(([k, n]) => `<option value="${k}" ${k === 'longo' ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
        <label>Projeto<select name="projetoId"><option value="">Sem projeto</option>${projs.map(p => `<option value="${esc(p.id)}">${esc(p.nome)}</option>`).join('')}</select></label>
      </div>
      <label>Texto<textarea name="texto" maxlength="8000" placeholder="O que deve ser lembrado?"></textarea></label>
      <div class="nu-l2"><label>Tags (separadas por vírgula)<input name="tags" placeholder="preferência, trabalho"></label><label>Importância (0 a 1)<input name="importancia" type="number" min="0" max="1" step="0.05" value="0.6"></label></div>
      <div class="nu-acoes"><button class="btn pri" type="submit">Salvar memória</button></div>
    </form>`;
    const busca = `<form class="nu-form" id="nu-form-busca"><div class="nu-l2"><label>Buscar na memória<input name="q" placeholder="palavras-chave ou pergunta"></label><label>Categoria<select name="categoria"><option value="">Todas</option>${Object.entries(CATS).map(([k, n]) => `<option value="${k}">${esc(n)}</option>`).join('')}</select></label></div><div class="nu-acoes"><button class="btn" type="submit">Buscar</button>${S.busca ? '<button class="btn" type="button" data-mem-limpar="1">Limpar busca</button>' : ''}<button class="btn" type="button" data-mem-retencao="1">Aplicar retenção</button></div></form>`;
    return `<div class="nu-grade"><article class="nu-card"><h3>Total</h3><div class="nu-num">${m.total}</div><div class="nu-sub">${Object.entries(m.porCategoria || {}).filter(([, n]) => n).map(([k, n]) => `${esc(CATS[k] || k)}: ${n}`).join(' · ') || 'Nada registrado.'}</div></article><article class="nu-card"><h3>Embeddings</h3><div class="nu-num">${m.embeddings?.vetores || 0}</div><div class="nu-sub">${m.embeddings?.ativo ? 'busca semântica ativa' : 'busca lexical (sem vetores)'}${m.embeddings?.modelo ? ' · ' + esc(m.embeddings.modelo) : ''}</div></article><article class="nu-card"><h3>Expirados</h3><div class="nu-num">${m.expirados || 0}</div><div class="nu-sub">Retenção: curto ${m.config?.retencaoCurtoDias || 7} dias · contexto ${m.config?.retencaoContextoDias || 60} dias.</div></article></div>${form}${busca}${resultados}<section class="nu-card"><h3>Memórias recentes</h3><div class="nu-lista">${(m.itens || []).map(memItem).join('') || '<p class="nu-vazio">Nenhuma memória registrada.</p>'}</div></section>`;
  }

  function memItem(m) {
    return `<article class="nu-item"><div class="nu-item-topo"><b>${esc(m.titulo || '(sem título)')}</b>${badge(CATS[m.categoria] || m.categoria, 'info')}</div>${m.texto ? `<p>${esc(String(m.texto).slice(0, 700))}${String(m.texto).length > 700 ? '…' : ''}</p>` : ''}<small>${dt(m.atualizadoEm || m.criadoEm)} · importância ${pct(m.importancia)}${m.projetoId ? ' · projeto ' + esc(m.projetoId) : ''}</small>${(m.tags || []).length ? `<div class="nu-tags">${m.tags.map(tag).join('')}</div>` : ''}<div class="nu-acoes">${m.categoria !== 'longo' ? `<button class="btn" type="button" data-mem-promover="${m.id}">Fixar no longo prazo</button>` : ''}<button class="btn perigo" type="button" data-mem-del="${m.id}">Excluir</button></div></article>`;
  }

  /* ---------- projetos ---------- */
  function vProjetos() {
    const lista = S.projetos || { projetos: [] };
    const form = `<form class="nu-form" id="nu-form-proj"><h3>Novo projeto</h3><div class="nu-l2"><label>Nome<input name="nome" required maxlength="120"></label><label>Pasta (opcional)<input name="pasta" placeholder="/caminho/do/projeto"></label></div><label>Objetivo<textarea name="objetivo" maxlength="2000" placeholder="O que este projeto precisa alcançar?"></textarea></label><div class="nu-acoes"><button class="btn pri" type="submit">Criar projeto</button><span class="nu-sub">A pasta é apenas lida: o núcleo nunca altera arquivos por conta própria.</span></div></form>`;
    const itens = (lista.projetos || []).map(p => `<article class="nu-item"><div class="nu-item-topo"><b>${esc(p.nome)}</b>${badge(p.status, p.status === 'ativo' ? 'ok' : p.status === 'pausado' ? 'espera' : 'neutro')}</div>${p.objetivo ? `<p>${esc(String(p.objetivo).slice(0, 300))}</p>` : ''}<small>${p.tarefas?.feitas || 0}/${p.tarefas?.total || 0} tarefas · ${p.tarefas?.abertas || 0} abertas · ${p.tarefas?.atrasadas || 0} atrasadas${p.pasta ? ' · ' + esc(p.pasta) : ''}</small><div class="nu-acoes"><button class="btn" type="button" data-proj-abrir="${p.id}">Abrir</button><button class="btn" type="button" data-proj-sync="${p.id}">Sincronizar pasta</button><select data-proj-status="${p.id}" aria-label="Status do projeto">${['ativo', 'pausado', 'concluido', 'arquivado'].map(s => `<option value="${s}" ${p.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select><button class="btn perigo" type="button" data-proj-remover="${p.id}">Excluir</button></div></article>`).join('') || '<p class="nu-vazio">Nenhum projeto ainda.</p>';
    return `${form}<section class="nu-card"><h3>Projetos</h3><div class="nu-lista">${itens}</div></section>${detalheProjeto()}`;
  }

  function detalheProjeto() {
    const p = S.projetoDetalhe;
    if (!p) return '';
    const tarefas = (p.tarefas || []).map(t => `<div class="nu-tarefa"><span>${badge(t.status, t.status === 'feito' ? 'ok' : t.status === 'andando' ? 'info' : 'neutro')}</span><div><b>${esc(t.titulo)}</b> <small>· ${esc(t.prioridade || 'media')}${t.prazo ? ' · ' + esc(t.prazo) : ''}</small></div><span><button class="btn" type="button" data-tarefa-toggle="${t.id}">${t.status === 'feito' ? 'Reabrir' : 'Concluir'}</button> <button class="btn perigo" type="button" data-tarefa-del="${t.id}">×</button></span></div>`).join('');
    return `<section class="nu-det"><div class="nu-item-topo"><h4>${esc(p.nome)}</h4>${badge(p.status, p.status === 'ativo' ? 'ok' : 'neutro')}</div>${p.objetivo ? `<p class="nu-sub">${esc(p.objetivo)}</p>` : ''}<div class="nu-linha"><span>Pasta</span><b>${esc(p.pasta || '—')}</b></div><div class="nu-linha"><span>Arquivos</span><b>${p.arquivos?.total || 0}${p.arquivos?.git?.branch ? ' · git ' + esc(p.arquivos.git.branch) : ''}</b></div><div class="nu-linha"><span>Memórias / sessões</span><b>${(p.memorias || []).length} / ${(p.sessoes || []).length}</b></div><div class="nu-tarefas">${tarefas || '<p class="nu-vazio">Nenhuma tarefa neste projeto.</p>'}</div><form class="nu-form" id="nu-form-tarefa" data-projeto="${esc(p.id)}"><div class="nu-l2"><label>Tarefa<input name="titulo" required maxlength="160"></label><label>Prioridade<select name="prioridade"><option value="media">média</option><option value="alta">alta</option><option value="baixa">baixa</option></select></label><label>Prazo<input name="prazo" type="date"></label></div><div class="nu-acoes"><button class="btn pri" type="submit">Adicionar tarefa</button><button class="btn" type="button" data-proj-fechar="1">Fechar</button></div></form></section>`;
  }

  /* ---------- sugestões ---------- */
  function vSugestoes() {
    const p = S.proativo || { sugestoes: [], relatorios: [] };
    const lista = (p.sugestoes || []).map(s => `<article class="nu-item ${s.prioridade}"><div class="nu-item-topo"><b>${esc(s.titulo)}</b>${badge(s.prioridade, s.prioridade === 'alta' ? 'erro' : s.prioridade === 'baixa' ? 'ok' : 'espera')}</div><p>${esc(s.descricao)}</p>${(s.evidencias || []).length ? `<small>Evidências: ${s.evidencias.map(e => esc(e.descricao || e.tipo || '')).filter(Boolean).join(' · ')}</small>` : ''}<small>${dt(s.criadoEm)} · ${s.ocorrencias || 1} ocorrência(s) · nível ${s.nivel || 2}</small><div class="nu-acoes"><button class="btn pri" type="button" data-sug-aceitar="${s.id}">Aceitar</button><button class="btn" type="button" data-sug-dispensar="${s.id}">Dispensar</button></div></article>`).join('') || '<p class="nu-vazio">Nenhuma sugestão pendente. O motor analisa a agenda, as tarefas, os projetos e as execuções periodicamente.</p>';
    const rels = (p.relatorios || []).map(r => `<details><summary>${esc(r.tipo)} · ${dt(r.criadoEm)}</summary><pre>${esc(r.texto)}</pre></details>`).join('') || '<p class="nu-vazio">Nenhum relatório gerado.</p>';
    return `<div class="nu-barra"><button class="btn pri" type="button" data-sug-analisar="1">Analisar agora</button><button class="btn" type="button" data-sug-relatorio="1">Gerar relatório</button><span class="nu-sub">Sugestões nunca executam nada sozinhas: você decide o que fazer com elas.</span></div><section class="nu-card"><h3>Pendentes (${(p.sugestoes || []).length})</h3><div class="nu-lista">${lista}</div></section><section class="nu-card"><h3>Relatórios</h3>${rels}</section>`;
  }

  /* ---------- padrões ---------- */
  function vPadroes() {
    const c = S.clone || { padroes: [] };
    const lista = (c.padroes || []).map(p => `<article class="nu-item"><div class="nu-item-topo"><b>${esc(p.titulo)}</b>${badge(p.status, p.status === 'confirmado' ? 'ok' : p.status === 'ignorado' ? 'neutro' : 'espera')}</div><p>${esc(p.descricao)}</p><small>Confiança ${pct(p.confianca)} · ${p.ocorrencias || 0} ocorrência(s) · ${dt(p.ultimoVisto || p.atualizadoEm)}</small>${(p.evidencias || []).length ? `<details><summary>Evidências</summary><pre>${esc((p.evidencias || []).map(e => e.descricao || '').filter(Boolean).join('\n'))}</pre></details>` : ''}<div class="nu-acoes">${p.status !== 'confirmado' ? `<button class="btn pri" type="button" data-pad-confirmar="${p.id}">Confirmar</button>` : ''}${p.status !== 'ignorado' ? `<button class="btn" type="button" data-pad-ignorar="${p.id}">Ignorar</button>` : ''}<button class="btn perigo" type="button" data-pad-remover="${p.id}">Excluir</button></div></article>`).join('') || '<p class="nu-vazio">Nenhum padrão observado ainda. O aprendizado só considera padrões repetidos e você confirma antes de qualquer uso.</p>';
    return `<div class="nu-barra"><button class="btn pri" type="button" data-pad-analisar="1">Aprender agora</button><span class="nu-sub">Só padrões confirmados entram no contexto do chat.</span></div><section class="nu-card"><h3>Padrões observados (${(c.padroes || []).length})</h3><div class="nu-lista">${lista}</div></section>`;
  }

  /* ---------- previsão ---------- */
  function vPrevisao() {
    const p = S.previsao || {};
    const u = p.ultima;
    const form = `<form class="nu-form" id="nu-form-previsao"><div class="nu-l2"><label>Período (dias)<input name="dias" type="number" min="1" max="60" value="${u?.periodoDias || 14}"></label><label>Jornada configurada<input value="${(p.config?.horaInicio ?? 9)}h–${(p.config?.horaFim ?? 18)}h · ${(p.config?.duracaoMediaMin ?? 60)} min/tarefa" disabled></label></div><div class="nu-acoes"><button class="btn pri" type="submit">Gerar previsão</button><span class="nu-sub">Sem histórico suficiente, a resposta é explícita em vez de um número inventado.</span></div></form>`;
    if (!u) return `${form}<section class="nu-card"><p class="nu-vazio">Nenhuma previsão gerada ainda.</p></section>`;
    const c = u.carga || {};
    const riscoTarefas = (u.tarefas || []).filter(t => t.risco != null).slice(0, 12).map(t => `<div class="nu-tarefa"><span>${badge(`${Math.round((t.risco || 0) * 100)}%`, t.risco >= 0.6 ? 'erro' : t.risco >= 0.25 ? 'espera' : 'ok')}</span><div><b>${esc(t.titulo)}</b> <small>· ${esc(t.projetoNome || 'tarefas')} · prazo ${esc(t.prazo || '—')} · ${t.minutosEstimados} min estimados</small></div><small>${esc(t.motivo || '')}</small></div>`).join('');
    const projs = (u.projetos || []).map(x => `<div class="nu-tarefa"><span>${badge(x.diasRestantes != null ? x.diasRestantes + 'd' : 'sem base', x.diasRestantes != null ? 'info' : 'neutro')}</span><div><b>${esc(x.nome)}</b> <small>· ${x.tarefasAbertas} aberta(s) · ${x.concluidas14d} concluída(s) em 14d${x.velocidadeTarefasDia != null ? ' · ' + x.velocidadeTarefasDia + ' tarefa/dia' : ''}</small></div><small>confiança ${pct(x.confianca)}</small></div>`).join('') || '<p class="nu-vazio">Nenhum projeto com histórico suficiente.</p>';
    const gargalos = (u.gargalos || []).map(g => `<div class="nu-item ${g.impacto === 'alto' ? 'alta' : 'media'}"><div class="nu-item-topo"><b>${esc(g.titulo)}</b>${badge(g.impacto || 'medio', g.impacto === 'alto' ? 'erro' : 'espera')}</div><p>${esc(g.detalhe)}</p></div>`).join('') || '<p class="nu-vazio">Nenhum gargalo evidente.</p>';
    const tend = (u.tendencias || []).map(t => `<div class="nu-linha"><span>${esc(t.tipo)}</span><b>${esc(t.direcao)} · confiança ${pct(t.confianca)}</b></div>`).join('') || '<p class="nu-vazio">Sem dados suficientes para tendências.</p>';
    const cen = (u.cenarios || []).map(x => `<div class="nu-item"><div class="nu-item-topo"><b>${esc(x.nome)}</b>${x.diasParaZerar != null ? badge(`${x.diasParaZerar} dia(s)`, 'info') : x.diasParaZerarAtrasadas != null ? badge(`${x.diasParaZerarAtrasadas} dia(s) p/ atrasadas`, 'info') : ''}</div><p>${esc(x.premissa)}</p><small>confiança ${pct(x.confianca)}</small></div>`).join('');
    return `${form}<div class="nu-grade">
      <article class="nu-card"><h3>Risco geral</h3><div class="nu-num">${pct(c.riscoGeral)}</div><div class="nu-sub">confiança ${pct(c.confianca)} · ${esc(c.base || '')}</div></article>
      <article class="nu-card"><h3>Tarefas abertas</h3><div class="nu-num">${c.tarefasAbertas || 0}</div><div class="nu-linha"><span>Atrasadas</span><b>${c.atrasadas || 0}</b></div><div class="nu-linha"><span>Para hoje</span><b>${c.paraHoje || 0}</b></div><div class="nu-linha"><span>Sem prazo</span><b>${c.semPrazo || 0}</b></div></article>
      <article class="nu-card"><h3>Carga × tempo</h3><div class="nu-linha"><span>Demanda 7 dias</span><b>${c.demanda7DiasMin || 0} min</b></div><div class="nu-linha"><span>Disponível 7 dias</span><b>${c.disponivel7DiasMin || 0} min</b></div><div class="nu-linha"><span>Demanda total</span><b>${c.demandaTotalMin || 0} min</b></div></article>
      <article class="nu-card"><h3>Custos</h3>${u.custos ? `<div class="nu-linha"><span>14 dias</span><b>${money(u.custos.custo)}</b></div><div class="nu-linha"><span>Média diária</span><b>${money(u.custos.mediaDiaria)}</b></div><div class="nu-linha"><span>Projeção 30 dias</span><b>${money(u.custos.previsao30dias)}</b></div><div class="nu-linha"><span>Confiança</span><b>${pct(u.custos.confianca)}</b></div>` : '<p class="nu-vazio">Sem dados de custo.</p>'}</article>
    </div>
    <div class="nu-grid2">
      <section class="nu-card"><h3>Tarefas com risco</h3><div class="nu-tarefas">${riscoTarefas || '<p class="nu-vazio">Nenhuma tarefa com prazo e risco calculável.</p>'}</div></section>
      <section class="nu-card"><h3>Projetos</h3><div class="nu-tarefas">${projs}</div></section>
      <section class="nu-card"><h3>Gargalos</h3><div class="nu-lista">${gargalos}</div></section>
      <section class="nu-card"><h3>Tendências</h3>${tend}</section>
    </div>
    <section class="nu-card"><h3>Cenários</h3><div class="nu-lista">${cen || '<p class="nu-vazio">Sem tarefas abertas para simular.</p>'}</div></section>
    <section class="nu-card"><details><summary>Bases e limitações</summary><pre>${esc([...(u.bases || []), '', 'Limitações:', ...(u.limitacoes || [])].join('\n'))}</pre></details></section>`;
  }

  /* ---------- segurança ---------- */
  function vSeguranca() {
    const s = S.seg || S.est?.seguranca;
    if (!s) return '<p class="nu-vazio">Carregando segurança…</p>';
    const aprov = (s.aprovacoes || []).filter(a => a.status === 'pendente').map(a => `<article class="nu-item alta"><div class="nu-item-topo"><b>${esc(a.acao)} · ${esc(a.agente)}</b>${badge('aguardando', 'espera')}</div><p>${esc(a.recurso?.tarefa || a.recurso?.descricao || '')}</p><small>${dt(a.criadoEm)} · expira ${dt(a.expiraEm)}</small><div class="nu-acoes"><button class="btn pri" type="button" data-aprov-ok="${a.id}">Autorizar</button><button class="btn perigo" type="button" data-aprov-no="${a.id}">Negar</button></div></article>`).join('') || '<p class="nu-vazio">Nenhuma aprovação pendente.</p>';
    const audit = (s.auditoria || []).map(l => `<div class="nu-tabela"><div class="nu-tr"><span>${esc(l.acao)} · ${esc(l.ator)}</span><b>${esc(l.resultado || 'ok')} · ${dt(l.em)}</b></div></div>`).join('') || '<p class="nu-vazio">Nenhum registro de auditoria.</p>';
    const permissoes = Object.entries(s.permissoes || {}).map(([agente, p]) => `<div class="nu-linha"><span>${esc(agente)}</span><b>${Object.keys(p || {}).join(', ') || '—'}</b></div>`).join('');
    const v = s.verificacao;
    return `<section class="nu-card"><h3>Autonomia</h3><div class="nu-linha"><span>Nível atual</span><b>${s.autonomia.id}/4 · ${esc(s.autonomia.nome)}</b></div><select class="nu-select-nivel" data-nu-autonomia>${(s.niveis || []).map(n => `<option value="${n.id}" ${n.id === s.autonomia.id ? 'selected' : ''}>${n.id} · ${esc(n.nome)}</option>`).join('')}</select><p class="nu-sub">${esc(s.autonomia.descricao)}</p><div class="nu-tags">${(s.autonomia.autoAutorizado || []).map(tag).join('') || '<span class="nu-sub">Nenhuma ação auto-autorizada.</span>'}</div></section>
      <section class="nu-card"><h3>Aprovações pendentes</h3><div class="nu-lista">${aprov}</div></section>
      <section class="nu-card"><h3>Auditoria</h3><div class="nu-linha"><span>Cadeia de hashes</span><b>${v ? (v.ok ? 'íntegra' : 'quebrada em ' + v.quebradoEm) : '—'}</b></div>${v ? badge(v.ok ? 'verificada' : 'falha de integridade', v.ok ? 'ok' : 'erro') : ''}<details><summary>Últimos registros</summary><div style="max-height:300px;overflow:auto">${audit}</div></details></section>
      <section class="nu-card"><details><summary>Permissões por agente</summary>${permissoes}</details></section>`;
  }

  /* ---------- orquestração de renderização ---------- */
  function render() {
    if (S.visao === 'visao') return vVisao(S.est);
    if (S.visao === 'exec') return vExec();
    if (S.visao === 'memoria') return vMemoria();
    if (S.visao === 'projetos') return vProjetos();
    if (S.visao === 'sugestoes') return vSugestoes();
    if (S.visao === 'padroes') return vPadroes();
    if (S.visao === 'previsao') return vPrevisao();
    if (S.visao === 'seguranca') return vSeguranca();
    return '';
  }

  async function desenhar() {
    const corpo = $('#nu-corpo');
    if (!corpo) return;
    $$('#nu-abas [data-nu-aba]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.nuAba === S.visao)));
    try {
      const v = S.visao;
      if (v === 'visao') {
        S.est = await api('/estado'); S.estEm = Date.now();
      } else if (v === 'exec') {
        const [d, p] = await Promise.all([api('/execucoes?limite=30'), api('/projetos?limite=100')]);
        S.exec = d; S.projetosLista = p.projetos || [];
        if (S.execDetalhe) {
          try { S.execDetalhe = await api('/execucoes/' + S.execDetalhe.id); }
          catch { S.execDetalhe = null; }
        }
      } else if (v === 'memoria') {
        const [d, p] = await Promise.all([api('/memoria?limite=50'), api('/projetos?limite=100')]);
        S.memoria = d; S.projetosLista = p.projetos || [];
      } else if (v === 'projetos') {
        S.projetos = await api('/projetos?limite=100');
        if (S.projetoAberto) {
          try { S.projetoDetalhe = (await api('/projetos/' + S.projetoAberto)).projeto; }
          catch { S.projetoAberto = null; S.projetoDetalhe = null; }
        }
      } else if (v === 'sugestoes') {
        S.proativo = await api('/proativo?status=pendente&limite=50');
      } else if (v === 'padroes') {
        S.clone = await api('/clone?limite=100');
      } else if (v === 'previsao') {
        S.previsao = await api('/previsao');
      } else if (v === 'seguranca') {
        S.seg = await api('/seguranca?limite=80');
      }
      corpo.innerHTML = render();
      atualizarStatus();
    } catch (e) {
      corpo.innerHTML = `<div class="nu-alerta">${esc(e.message || e)}</div>`;
    }
  }

  /* ---------- ações ---------- */
  async function post(caminho, corpo, mensagem) {
    try {
      await api(caminho, { method: 'POST', body: corpo });
      if (mensagem) aviso(mensagem);
      await desenhar();
    } catch (e) { aviso(e.message || e); }
  }

  async function patch(caminho, corpo, mensagem) {
    try {
      await api(caminho, { method: 'PATCH', body: corpo });
      if (mensagem) aviso(mensagem);
      await desenhar();
    } catch (e) { aviso(e.message || e); }
  }

  async function remover(caminho, mensagem) {
    try {
      await api(caminho, { method: 'DELETE' });
      if (mensagem) aviso(mensagem);
      await desenhar();
    } catch (e) { aviso(e.message || e); }
  }

  const raiz = $('#v-nucleo');
  if (!raiz) return;

  raiz.addEventListener('click', async e => {
    const aba = e.target.closest('[data-nu-aba]');
    if (aba) { S.visao = aba.dataset.nuAba; S.busca = null; S.execDetalhe = null; await desenhar(); return; }
    if (e.target.closest('[data-nu="atualizar"]')) return desenhar();
    if (e.target.closest('[data-nu="nova-execucao"]')) {
      S.visao = 'exec'; await desenhar();
      setTimeout(() => $('#nu-form-exec textarea')?.focus(), 80);
      return;
    }
    const abrir = e.target.closest('[data-exec-abrir]');
    if (abrir) { try { S.execDetalhe = await api('/execucoes/' + abrir.dataset.execAbrir); $('#nu-corpo').innerHTML = render(); } catch (err) { aviso(err.message); } return; }
    if (e.target.closest('[data-exec-fechar]')) { S.execDetalhe = null; $('#nu-corpo').innerHTML = render(); return; }
    const execAcao = e.target.closest('[data-exec-acao]');
    if (execAcao) {
      const id = execAcao.dataset.id, acao = execAcao.dataset.execAcao;
      return post(`/execucoes/${id}/${acao}`, {}, `Execução: ${acao}.`);
    }
    const memPromover = e.target.closest('[data-mem-promover]');
    if (memPromover) return post(`/memoria/${memPromover.dataset.memPromover}/promover`, { categoria: 'longo' }, 'Memória fixada no longo prazo.');
    const memDel = e.target.closest('[data-mem-del]');
    if (memDel && confirm('Excluir esta memória?')) return remover(`/memoria/${memDel.dataset.memDel}`, 'Memória excluída.');
    if (e.target.closest('[data-mem-retencao]')) return post('/memoria/retencao', {}, 'Retenção aplicada.');
    if (e.target.closest('[data-mem-limpar]')) { S.busca = null; await desenhar(); return; }
    const projAbrir = e.target.closest('[data-proj-abrir]');
    if (projAbrir) { S.projetoAberto = projAbrir.dataset.projAbrir; await desenhar(); return; }
    if (e.target.closest('[data-proj-fechar]')) { S.projetoAberto = null; S.projetoDetalhe = null; await desenhar(); return; }
    const projSync = e.target.closest('[data-proj-sync]');
    if (projSync) {
      try { await api(`/projetos/${projSync.dataset.projSync}/sincronizar`, { method: 'POST', body: {} }); aviso('Pasta sincronizada.'); await desenhar(); }
      catch (err) { aviso(err.message); }
      return;
    }
    const projRemover = e.target.closest('[data-proj-remover]');
    if (projRemover && confirm('Excluir este projeto? As tarefas e vínculos internos serão removidos; os arquivos da pasta não são tocados.')) {
      try { await api(`/projetos/${projRemover.dataset.projRemover}`, { method: 'DELETE', body: { confirmar: true } }); aviso('Projeto excluído.'); S.projetoAberto = null; S.projetoDetalhe = null; await desenhar(); }
      catch (err) { aviso(err.message); }
      return;
    }
    const tToggle = e.target.closest('[data-tarefa-toggle]');
    if (tToggle && S.projetoDetalhe) {
      const t = (S.projetoDetalhe.tarefas || []).find(x => x.id === tToggle.dataset.tarefaToggle);
      return patch(`/projetos/${S.projetoDetalhe.id}/tarefas/${t.id}`, { status: t.status === 'feito' ? 'fazer' : 'feito' }, 'Tarefa atualizada.');
    }
    const tDel = e.target.closest('[data-tarefa-del]');
    if (tDel && S.projetoDetalhe && confirm('Excluir esta tarefa do projeto?')) return remover(`/projetos/${S.projetoDetalhe.id}/tarefas/${tDel.dataset.tarefaDel}`, 'Tarefa excluída.');
    const sugAceitar = e.target.closest('[data-sug-aceitar]');
    if (sugAceitar) return post(`/proativo/sugestoes/${sugAceitar.dataset.sugAceitar}/decidir`, { status: 'aceita' }, 'Sugestão aceita.');
    const sugDispensar = e.target.closest('[data-sug-dispensar]');
    if (sugDispensar) return post(`/proativo/sugestoes/${sugDispensar.dataset.sugDispensar}/decidir`, { status: 'dispensada' }, 'Sugestão dispensada.');
    if (e.target.closest('[data-sug-analisar]')) return post('/proativo/analisar', {}, 'Análise concluída.');
    if (e.target.closest('[data-sug-relatorio]')) return post('/proativo/relatorio', { tipo: 'manual' }, 'Relatório gerado.');
    const padConfirmar = e.target.closest('[data-pad-confirmar]');
    if (padConfirmar) return post(`/clone/${padConfirmar.dataset.padConfirmar}/decidir`, { status: 'confirmado' }, 'Padrão confirmado.');
    const padIgnorar = e.target.closest('[data-pad-ignorar]');
    if (padIgnorar) return post(`/clone/${padIgnorar.dataset.padIgnorar}/decidir`, { status: 'ignorado' }, 'Padrão ignorado.');
    const padRemover = e.target.closest('[data-pad-remover]');
    if (padRemover && confirm('Excluir este padrão?')) return remover(`/clone/${padRemover.dataset.padRemover}`, 'Padrão excluído.');
    if (e.target.closest('[data-pad-analisar]')) return post('/clone/analisar', {}, 'Aprendizado concluído.');
    const aprovOk = e.target.closest('[data-aprov-ok]');
    if (aprovOk) return post(`/aprovacoes/${aprovOk.dataset.aprovOk}`, { aprovado: true }, 'Ação autorizada.');
    const aprovNo = e.target.closest('[data-aprov-no]');
    if (aprovNo) return post(`/aprovacoes/${aprovNo.dataset.aprovNo}`, { aprovado: false }, 'Ação negada.');
  });

  raiz.addEventListener('change', async e => {
    const nivel = e.target.closest('[data-nu-autonomia]');
    if (nivel) {
      try { await api('/seguranca/autonomia', { method: 'POST', body: { nivel: Number(nivel.value) } }); aviso('Autonomia atualizada.'); await desenhar(); }
      catch (err) { aviso(err.message); }
      return;
    }
    const status = e.target.closest('[data-proj-status]');
    if (status) {
      try { await api(`/projetos/${status.dataset.projStatus}`, { method: 'PATCH', body: { status: status.value } }); aviso('Status do projeto atualizado.'); await desenhar(); }
      catch (err) { aviso(err.message); }
    }
  });

  raiz.addEventListener('submit', async e => {
    const f = e.target;
    e.preventDefault();
    try {
      if (f.id === 'nu-form-exec') {
        const fd = new FormData(f);
        const r = await api('/execucoes', { method: 'POST', body: { objetivo: fd.get('objetivo'), projetoId: fd.get('projetoId') || null, modelo: fd.get('modelo') || null, maxTarefas: Number(fd.get('maxTarefas')) || 6 } });
        aviso('Execução criada.');
        S.execDetalhe = r.id ? await api('/execucoes/' + r.id) : null;
        await desenhar();
      } else if (f.id === 'nu-form-mem') {
        const fd = new FormData(f);
        await api('/memoria', { method: 'POST', body: {
          titulo: fd.get('titulo'), texto: fd.get('texto'), categoria: fd.get('categoria'),
          projetoId: fd.get('projetoId') || null,
          tags: String(fd.get('tags') || '').split(',').map(x => x.trim()).filter(Boolean),
          importancia: Number(fd.get('importancia')) || 0.6,
        } });
        aviso('Memória registrada.');
        await desenhar();
      } else if (f.id === 'nu-form-busca') {
        const fd = new FormData(f);
        const q = String(fd.get('q') || '').trim();
        if (!q) { S.busca = null; await desenhar(); return; }
        const r = await api(`/memoria/buscar?q=${encodeURIComponent(q)}&categoria=${encodeURIComponent(fd.get('categoria') || '')}&limite=20`);
        S.busca = { q, resultados: r.resultados || [] };
        $('#nu-corpo').innerHTML = render();
      } else if (f.id === 'nu-form-proj') {
        const fd = new FormData(f);
        const r = await api('/projetos', { method: 'POST', body: { nome: fd.get('nome'), pasta: fd.get('pasta'), objetivo: fd.get('objetivo') } });
        aviso('Projeto criado.');
        S.projetoAberto = r.projeto?.id || null;
        await desenhar();
      } else if (f.id === 'nu-form-tarefa') {
        const fd = new FormData(f);
        const id = f.dataset.projeto;
        await api(`/projetos/${id}/tarefas`, { method: 'POST', body: { titulo: fd.get('titulo'), prioridade: fd.get('prioridade'), prazo: fd.get('prazo') } });
        aviso('Tarefa adicionada.');
        await desenhar();
      } else if (f.id === 'nu-form-previsao') {
        const fd = new FormData(f);
        await api('/previsao', { method: 'POST', body: { dias: Number(fd.get('dias')) || 14 } });
        aviso('Previsão gerada.');
        await desenhar();
      }
    } catch (err) { aviso(err.message || err); }
  });

  let timer = null;
  function iniciarTimer() {
    if (timer) return;
    timer = setInterval(() => {
      if ($('#palco')?.dataset.aba !== 'nucleo') return;
      atualizarStatus();
      if (S.visao === 'exec' && !document.activeElement?.closest?.('#nu-corpo')) desenhar();
    }, 25000);
  }

  T.vistas.nucleo = {
    mostrar() {
      iniciarTimer();
      if (!S.est) atualizarStatus();
    },
    desenhar,
  };
})();
