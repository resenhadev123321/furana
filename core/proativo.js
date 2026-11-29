// Furana — motor proativo.
// Observa agenda, tarefas, projetos, execuções e memória; produz sugestões
// verificáveis e relatórios. Nunca executa ações sensíveis: no máximo prepara
// uma sugestão para o usuário decidir.
'use strict';

const crypto = require('crypto');

const STATUS = ['pendente', 'aceita', 'dispensada', 'expirada'];
const dorme = ms => new Promise(r => { const t = setTimeout(r, ms); t.unref?.(); });

function limitar(t, n) {
  t = String(t ?? '').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

function diaLocal(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function horaLocal(ts) {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function minutosDe(iso) {
  const m = /T(\d{2}):(\d{2})/.exec(String(iso || ''));
  return m ? (+m[1]) * 60 + (+m[2]) : null;
}

function assinatura(tipo, chave) {
  return crypto.createHash('sha256').update(`${tipo}|${JSON.stringify(chave)}`).digest('hex').slice(0, 16);
}

function criarProativo({
  armazem, barramento, seguranca, projetos, orquestrador, memoria = null, modelos = null,
  lerDados = () => null, agora = () => Date.now(), aoSugerir = null, intervaloMs = 15 * 60e3,
} = {}) {
  const ARQ = 'proativo.json';
  const estado = armazem.ler(ARQ, () => ({
    v: 1,
    sugestoes: [],
    relatorios: [],
    config: { ativo: true, intervaloMin: 15, ultimaAnalise: 0, ultimoRelatorio: 0, custoAlerta: 1 },
    meta: { criadas: 0, aceitas: 0, dispensadas: 0, analises: 0 },
    criadoEm: agora(),
    atualizadoEm: agora(),
  }));
  estado.v ||= 1;
  estado.sugestoes ||= [];
  estado.relatorios ||= [];
  estado.config = { ativo: true, intervaloMin: 15, ultimaAnalise: 0, ultimoRelatorio: 0, custoAlerta: 1, ...estado.config };
  estado.meta ||= { criadas: 0, aceitas: 0, dispensadas: 0, analises: 0 };
  let timer = null, rodando = false;

  function salvar() {
    estado.atualizadoEm = agora();
    return armazem.gravar(ARQ, estado).catch(() => {});
  }

  function emitir(tipo, dados = {}) {
    try { barramento?.emitir(tipo, dados); } catch {}
  }

  function auditar(acao, recurso, detalhes = {}, resultado = 'ok') {
    try { seguranca?.auditar({ ator: 'proativo', acao, recurso, resultado, detalhes }); } catch {}
  }

  function expirar() {
    const t = agora();
    for (const s of estado.sugestoes) {
      if (s.status === 'pendente' && s.expiraEm && s.expiraEm <= t) s.status = 'expirada';
    }
    estado.sugestoes = estado.sugestoes.slice(0, 300);
  }

  function registrar(sug, chave) {
    const assinaturaSug = assinatura(sug.tipo, chave ?? sug.titulo);
    const existente = estado.sugestoes.find(s => s.assinatura === assinaturaSug);
    if (existente) {
      if (existente.status === 'aceita') return { sugestao: existente, nova: false };
      if (existente.status === 'dispensada' && existente.vistoEm > agora() - 7 * 864e5) return { sugestao: existente, nova: false };
      existente.vistoEm = agora();
      existente.ocorrencias = (existente.ocorrencias || 1) + 1;
      existente.titulo = sug.titulo;
      existente.descricao = sug.descricao;
      existente.prioridade = sug.prioridade;
      existente.dados = sug.dados || {};
      existente.evidencias = sug.evidencias || [];
      existente.acao = sug.acao || null;
      if (existente.status === 'expirada') existente.status = 'pendente';
      return { sugestao: existente, nova: false };
    }
    const nova = {
      id: 'sug_' + crypto.randomBytes(6).toString('hex'),
      assinatura: assinaturaSug,
      tipo: sug.tipo,
      titulo: limitar(sug.titulo, 160),
      descricao: limitar(sug.descricao, 1500),
      prioridade: ['alta', 'media', 'baixa'].includes(sug.prioridade) ? sug.prioridade : 'media',
      nivel: Math.min(4, Math.max(1, Number(sug.nivel) || 2)),
      acao: sug.acao || null,
      dados: sug.dados || {},
      evidencias: (sug.evidencias || []).slice(0, 12),
      status: 'pendente',
      criadoEm: agora(),
      vistoEm: agora(),
      ocorrencias: 1,
      expiraEm: agora() + 7 * 864e5,
      decididoEm: null,
      motivo: '',
    };
    estado.sugestoes.unshift(nova);
    estado.meta.criadas++;
    return { sugestao: nova, nova: true };
  }

  // ---- análise ----
  function analisar() {
    if (rodando) return { erro: 'A análise já está rodando.' };
    rodando = true;
    try {
      expirar();
      const t = agora();
      const hoje = diaLocal(t);
      const dados = lerDados() || {};
      const eventos = Array.isArray(dados.eventos) ? dados.eventos : [];
      const tarefas = Array.isArray(dados.tarefas) ? dados.tarefas : [];
      const novas = [];
      const registrarNovo = (s, chave) => { const r = registrar(s, chave); if (r?.nova) novas.push(r.sugestao); };

      // 1. Tarefas atrasadas / de hoje.
      const abertas = tarefas.filter(x => x.status !== 'feito');
      const atrasadas = abertas.filter(x => x.prazo && x.prazo < hoje);
      const deHoje = abertas.filter(x => x.prazo === hoje);
      if (atrasadas.length) {
        registrarNovo({
          tipo: 'tarefas_atrasadas',
          titulo: `${atrasadas.length} tarefa${atrasadas.length > 1 ? 's' : ''} atrasada${atrasadas.length > 1 ? 's' : ''}`,
          descricao: atrasadas.slice(0, 6).map(x => `“${x.titulo}” (${x.prazo})`).join('; ') + (atrasadas.length > 6 ? ` e mais ${atrasadas.length - 6}.` : '.'),
          prioridade: 'alta', nivel: 2,
          acao: { tipo: 'abrir_aba', aba: 'tar' },
          dados: { ids: atrasadas.map(x => x.id) },
          evidencias: atrasadas.slice(0, 6).map(x => ({ tipo: 'tarefa', id: x.id, descricao: `${x.titulo} · prazo ${x.prazo}` })),
        }, { tipo: 'tarefas_atrasadas', hoje, ids: atrasadas.map(x => x.id).sort() });
      }
      if (deHoje.length) {
        registrarNovo({
          tipo: 'tarefas_hoje',
          titulo: `${deHoje.length} tarefa${deHoje.length > 1 ? 's' : ''} para hoje`,
          descricao: deHoje.slice(0, 6).map(x => `“${x.titulo}”`).join('; ') + '.',
          prioridade: 'alta', nivel: 2,
          acao: { tipo: 'abrir_aba', aba: 'tar' },
          dados: { ids: deHoje.map(x => x.id) },
          evidencias: deHoje.slice(0, 6).map(x => ({ tipo: 'tarefa', id: x.id, descricao: x.titulo })),
        }, { tipo: 'tarefas_hoje', hoje, ids: deHoje.map(x => x.id).sort() });
      }

      // 2. Conflitos de agenda nos próximos 7 dias.
      const limite = t + 7 * 864e5;
      const futuros = eventos.filter(e => !e.dia && e.inicio && new Date(e.inicio).getTime() >= t - 3600e3 && new Date(e.inicio).getTime() <= limite)
        .sort((a, b) => String(a.inicio).localeCompare(String(b.inicio)));
      const conflitos = [];
      for (let i = 0; i < futuros.length; i++) {
        for (let j = i + 1; j < futuros.length; j++) {
          const a = futuros[i], b = futuros[j];
          const aIni = new Date(a.inicio).getTime(), aFim = new Date(a.fim || a.inicio).getTime();
          const bIni = new Date(b.inicio).getTime(), bFim = new Date(b.fim || b.inicio).getTime();
          if (bIni < aFim && bFim > aIni) conflitos.push({ a, b, inicio: Math.max(aIni, bIni), fim: Math.min(aFim, bFim) });
        }
      }
      for (const c of conflitos.slice(0, 3)) {
        registrarNovo({
          tipo: 'conflito_agenda',
          titulo: 'Dois compromissos se sobrepõem',
          descricao: `“${c.a.titulo}” (${c.a.inicio.slice(11, 16)}–${String(c.a.fim || c.a.inicio).slice(11, 16)}) e “${c.b.titulo}” (${c.b.inicio.slice(11, 16)}–${String(c.b.fim || c.b.inicio).slice(11, 16)}) em ${c.a.inicio.slice(8, 10)}/${c.a.inicio.slice(5, 7)}.`,
          prioridade: 'alta', nivel: 2,
          acao: { tipo: 'abrir_aba', aba: 'est' },
          dados: { eventoA: c.a.id, eventoB: c.b.id },
          evidencias: [{ tipo: 'evento', id: c.a.id, descricao: c.a.titulo }, { tipo: 'evento', id: c.b.id, descricao: c.b.titulo }],
        }, { tipo: 'conflito_agenda', ids: [c.a.id, c.b.id].sort() });
      }

      // 3. Janela livre para trabalho profundo (quando há tarefas atrasadas/abertas).
      if (abertas.length) {
        const janela = acharJanela(t, eventos, 90);
        if (janela) {
          registrarNovo({
            tipo: 'janela_livre',
            titulo: 'Janela livre para trabalho profundo',
            descricao: `Você tem ${janela.minutos} minutos livres em ${janela.dia} às ${janela.inicio}. Há ${abertas.length} tarefa${abertas.length > 1 ? 's' : ''} em aberto.`,
            prioridade: 'media', nivel: 2,
            acao: { tipo: 'abrir_aba', aba: 'tar' },
            dados: janela,
            evidencias: [{ tipo: 'agenda', descricao: `${janela.dia} ${janela.inicio}–${janela.fim}` }],
          }, { tipo: 'janela_livre', dia: janela.dia, inicio: janela.inicio });
        }
      }

      // 4. Projetos parados.
      if (projetos) {
        for (const p of projetos.projetosParados({ dias: 10 }).slice(0, 3)) {
          registrarNovo({
            tipo: 'projeto_parado',
            titulo: `Projeto parado: ${p.nome}`,
            descricao: `Sem atualização há ${p.diasParado} dias. ${p.tarefas.abertas ? p.tarefas.abertas + ' tarefa(s) em aberto.' : 'Nenhuma tarefa em aberto.'}`,
            prioridade: p.tarefas.abertas ? 'media' : 'baixa', nivel: 2,
            acao: { tipo: 'abrir_projeto', projetoId: p.id },
            dados: { projetoId: p.id, diasParado: p.diasParado },
            evidencias: [{ tipo: 'projeto', id: p.id, descricao: `${p.nome} · ${p.diasParado} dias sem atualização` }],
          }, { tipo: 'projeto_parado', projetoId: p.id });
        }
      }

      // 5. Falhas recorrentes em execuções.
      if (orquestrador) {
        const exes = orquestrador.listar({ limite: 60 });
        const detalhadas = exes.filter(e => e.status === 'falhou').slice(0, 20).map(e => orquestrador.obter(e.id)).filter(Boolean);
        const porAgente = {};
        for (const e of detalhadas) for (const tarefa of e.tarefas || []) {
          if (tarefa.status !== 'falhou') continue;
          porAgente[tarefa.agente] ||= { total: 0, exemplos: [] };
          porAgente[tarefa.agente].total++;
          if (porAgente[tarefa.agente].exemplos.length < 3) porAgente[tarefa.agente].exemplos.push(limitar(tarefa.erro || 'erro sem detalhe', 180));
        }
        for (const [agente, info] of Object.entries(porAgente)) {
          if (info.total < 2) continue;
          registrarNovo({
            tipo: 'falha_recorrente',
            titulo: `Falhas repetidas no agente ${agente}`,
            descricao: `${info.total} tarefas falharam nas últimas execuções. Exemplos: ${info.exemplos.join(' | ')}`,
            prioridade: 'media', nivel: 2,
            acao: { tipo: 'abrir_aba', aba: 'nucleo' },
            dados: { agente, total: info.total },
            evidencias: [{ tipo: 'execucao', descricao: `${info.total} falhas do agente ${agente}` }],
          }, { tipo: 'falha_recorrente', agente });
        }
      }

      // 6. Memória redundante.
      if (memoria) {
        try {
          const pares = memoria.redundantes({ limite: 20 });
          if (pares.length >= 3) {
            registrarNovo({
              tipo: 'memoria_redundante',
              titulo: 'Memórias muito parecidas',
              descricao: `${pares.length} pares de memórias têm similaridade alta. Vale revisar para não guardar a mesma informação várias vezes.`,
              prioridade: 'baixa', nivel: 1,
              acao: { tipo: 'revisar_memoria' },
              dados: { pares: pares.slice(0, 5) },
              evidencias: pares.slice(0, 3).map(p => ({ tipo: 'memoria', descricao: `${p.tituloA} ≈ ${p.tituloB} (${Math.round(p.similaridade * 100)}%)` })),
            }, { tipo: 'memoria_redundante', total: pares.length });
          }
        } catch {}
      }

      // 7. Custo de modelos acima do limite configurado.
      if (modelos) {
        try {
          const st = modelos.estatisticas({ dias: 7 });
          const custo = st.recentes?.custo || 0;
          if (custo >= Number(estado.config.custoAlerta || 1) && (st.recentes?.chamadas || 0) >= 5) {
            registrarNovo({
              tipo: 'custo_modelos',
              titulo: 'Custo de modelos acima do limite',
              descricao: `Nos últimos 7 dias: ${st.recentes.chamadas} chamadas, ${st.recentes.tokens} tokens, custo estimado ${custo.toFixed(2)}.`,
              prioridade: 'media', nivel: 1,
              acao: { tipo: 'abrir_aba', aba: 'nucleo' },
              dados: { custo, chamadas: st.recentes.chamadas, tokens: st.recentes.tokens },
              evidencias: [{ tipo: 'modelos', descricao: `custo de ${custo.toFixed(2)} em 7 dias` }],
            }, { tipo: 'custo_modelos', semana: Math.floor(t / (7 * 864e5)) });
          }
        } catch {}
      }

      // 8. Aprovações pendentes.
      if (seguranca) {
        const pendentes = seguranca.listarAprovacoes({ status: 'pendente', limite: 20 });
        if (pendentes.length) {
          registrarNovo({
            tipo: 'aprovacao_pendente',
            titulo: `${pendentes.length} ação${pendentes.length > 1 ? 'ões' : ''} aguardando sua autorização`,
            descricao: pendentes.slice(0, 5).map(a => `${a.acao} (${a.agente})`).join('; ') + '.',
            prioridade: 'alta', nivel: 2,
            acao: { tipo: 'abrir_aba', aba: 'nucleo' },
            dados: { ids: pendentes.map(a => a.id) },
            evidencias: pendentes.slice(0, 5).map(a => ({ tipo: 'aprovacao', id: a.id, descricao: a.acao })),
          }, { tipo: 'aprovacao_pendente', ids: pendentes.map(a => a.id).sort() });
        }
      }

      // 9. Relatório diário (uma vez por dia, a partir das 8h).
      const h = new Date(t).getHours();
      const ultimoDiario = estado.relatorios.find(r => r.tipo === 'diario' && diaLocal(r.criadoEm) === hoje);
      if (!ultimoDiario && h >= 8) gerarRelatorio('diario');

      estado.config.ultimaAnalise = t;
      estado.meta.analises++;
      expirar();
      salvar();
      emitir('proativo:analise', { novas: novas.length, total: estado.sugestoes.filter(s => s.status === 'pendente').length });
      if (novas.length) {
        for (const s of novas.slice(0, 3)) {
          emitir('proativo:sugestao', { sugestao: s });
          try { aoSugerir?.(s); } catch {}
        }
      }
      return { novas: novas.map(s => ({ id: s.id, tipo: s.tipo, titulo: s.titulo })), totalPendentes: estado.sugestoes.filter(s => s.status === 'pendente').length };
    } finally {
      rodando = false;
    }
  }

  // Encontra uma janela livre de pelo menos `minutos` em dias úteis, das 9h às 18h.
  function acharJanela(t, eventos, minutos = 90) {
    const hoje = new Date(t);
    for (let d = 0; d < 5; d++) {
      const dia = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() + d);
      const dow = dia.getDay();
      if (dow === 0 || dow === 6) continue;
      const chave = diaLocal(dia.getTime());
      const ocupados = eventos.filter(e => !e.dia && e.inicio && String(e.inicio).slice(0, 10) === chave)
        .map(e => [minutosDe(e.inicio), minutosDe(e.fim || e.inicio)]).filter(([a, b]) => a != null && b != null)
        .sort((a, b) => a[0] - b[0]);
      let cursor = Math.max(9 * 60, d === 0 ? (hoje.getHours() + 1) * 60 : 9 * 60);
      const fimDia = 18 * 60;
      for (const [ini, fim] of ocupados) {
        if (ini - cursor >= minutos) return { dia: chave, inicio: `${String(Math.floor(cursor / 60)).padStart(2, '0')}:${String(cursor % 60).padStart(2, '0')}`, fim: `${String(Math.floor((cursor + minutos) / 60)).padStart(2, '0')}:${String((cursor + minutos) % 60).padStart(2, '0')}`, minutos };
        cursor = Math.max(cursor, fim);
      }
      if (fimDia - cursor >= minutos) return { dia: chave, inicio: `${String(Math.floor(cursor / 60)).padStart(2, '0')}:${String(cursor % 60).padStart(2, '0')}`, fim: `${String(Math.floor((cursor + minutos) / 60)).padStart(2, '0')}:${String((cursor + minutos) % 60).padStart(2, '0')}`, minutos };
    }
    return null;
  }

  function gerarRelatorio(tipo = 'diario') {
    const t = agora();
    const dados = lerDados() || {};
    const eventos = Array.isArray(dados.eventos) ? dados.eventos : [];
    const tarefas = Array.isArray(dados.tarefas) ? dados.tarefas : [];
    const hoje = diaLocal(t);
    const amanha = diaLocal(t + 864e5);
    const linhas = [];
    linhas.push(`# Relatório ${tipo} — ${new Date(t).toLocaleString('pt-BR')}`);
    const evHoje = eventos.filter(e => String(e.inicio || '').slice(0, 10) === hoje).sort((a, b) => String(a.inicio).localeCompare(String(b.inicio)));
    linhas.push('', `## Agenda de hoje (${evHoje.length})`);
    if (evHoje.length) for (const e of evHoje.slice(0, 15)) linhas.push(`- ${e.dia ? 'dia todo' : String(e.inicio).slice(11, 16) + '–' + String(e.fim || e.inicio).slice(11, 16)} ${e.titulo}${e.local ? ' · ' + e.local : ''}`);
    else linhas.push('- Nada marcado.');
    const evAmanha = eventos.filter(e => String(e.inicio || '').slice(0, 10) === amanha).length;
    linhas.push('', `## Tarefas`);
    const atrasadas = tarefas.filter(x => x.status !== 'feito' && x.prazo && x.prazo < hoje);
    const deHoje = tarefas.filter(x => x.status !== 'feito' && x.prazo === hoje);
    const semPrazo = tarefas.filter(x => x.status !== 'feito' && !x.prazo);
    linhas.push(`- ${atrasadas.length} atrasada(s), ${deHoje.length} para hoje, ${semPrazo.length} sem prazo.`);
    if (atrasadas.length) linhas.push('- Atrasadas: ' + atrasadas.slice(0, 8).map(x => x.titulo).join('; '));
    if (deHoje.length) linhas.push('- Hoje: ' + deHoje.slice(0, 8).map(x => x.titulo).join('; '));
    if (projetos) {
      const ativos = projetos.listar({ status: 'ativo', limite: 10 });
      linhas.push('', `## Projetos ativos (${ativos.length})`);
      if (ativos.length) for (const p of ativos.slice(0, 8)) linhas.push(`- ${p.nome}: ${p.tarefas.abertas} aberta(s), ${p.tarefas.atrasadas} atrasada(s)${p.arquivos.git?.branch ? ' · git ' + p.arquivos.git.branch : ''}`);
      else linhas.push('- Nenhum projeto ativo.');
    }
    if (orquestrador) {
      const exes = orquestrador.listar({ limite: 10 }).filter(e => e.criadoEm >= t - 864e5);
      linhas.push('', `## Execuções nas últimas 24h (${exes.length})`);
      if (exes.length) for (const e of exes.slice(0, 8)) linhas.push(`- ${e.status}: ${e.objetivo} (${e.progresso}%)`);
      else linhas.push('- Nenhuma execução.');
    }
    if (modelos) {
      const st = modelos.estatisticas({ dias: 7 });
      linhas.push('', `## Uso (7 dias)`);
      linhas.push(`- ${st.recentes.chamadas} chamadas · ${st.recentes.tokens} tokens · custo estimado ${st.recentes.custo.toFixed(3)}`);
    }
    const pendentes = estado.sugestoes.filter(s => s.status === 'pendente');
    linhas.push('', `## Sugestões pendentes (${pendentes.length})`);
    if (pendentes.length) for (const s of pendentes.slice(0, 8)) linhas.push(`- [${s.prioridade}] ${s.titulo}`);
    else linhas.push('- Nenhuma.');
    if (tipo === 'diario' && evAmanha) linhas.push('', `Amanhã: ${evAmanha} compromisso(s).`);

    const rel = {
      id: 'rel_' + crypto.randomBytes(5).toString('hex'),
      tipo,
      criadoEm: t,
      texto: linhas.join('\n'),
      resumo: { eventosHoje: evHoje.length, atrasadas: atrasadas.length, deHoje: deHoje.length, projetosAtivos: projetos ? projetos.listar({ status: 'ativo', limite: 100 }).length : 0, sugestoes: pendentes.length },
    };
    estado.relatorios.unshift(rel);
    estado.relatorios = estado.relatorios.slice(0, 30);
    estado.config.ultimoRelatorio = t;
    salvar();
    emitir('proativo:relatorio', { relatorio: rel });
    return rel;
  }

  function listar({ status = 'pendente', limite = 50 } = {}) {
    let lista = estado.sugestoes;
    if (status) lista = lista.filter(s => s.status === status);
    return lista.slice(0, limite);
  }

  function decidir(id, status, motivo = '') {
    if (!['aceita', 'dispensada'].includes(status)) return { erro: 'Decisão inválida.' };
    const s = estado.sugestoes.find(x => x.id === id);
    if (!s) return { erro: 'Sugestão não encontrada.' };
    if (s.status !== 'pendente') return { erro: `A sugestão já está ${s.status}.` };
    s.status = status;
    s.decididoEm = agora();
    s.motivo = limitar(motivo, 300);
    if (status === 'aceita') estado.meta.aceitas++; else estado.meta.dispensadas++;
    salvar();
    auditar(`sugestao:${status}`, id, { tipo: s.tipo, titulo: s.titulo });
    emitir('proativo:decidida', { sugestao: s });
    return { sugestao: s };
  }

  function configurar(campos = {}) {
    if (campos.ativo != null) estado.config.ativo = !!campos.ativo;
    if (campos.intervaloMin != null) estado.config.intervaloMin = Math.min(1440, Math.max(1, Number(campos.intervaloMin) || 15));
    if (campos.custoAlerta != null) estado.config.custoAlerta = Math.max(0, Number(campos.custoAlerta) || 0);
    salvar();
    auditar('proativo:configurar', 'config', { ...estado.config });
    return { ...estado.config };
  }

  function iniciar() {
    if (timer) return { ok: true, jaAtivo: true };
    if (!estado.config.ativo) return { ok: false, motivo: 'O motor proativo está desligado nas configurações.' };
    const ms = Math.max(60e3, Number(estado.config.intervaloMin) * 60e3);
    timer = setInterval(() => { try { analisar(); } catch (e) { auditar('proativo:erro', 'analise', { erro: limitar(e?.message || e, 300) }, 'erro'); } }, ms);
    timer.unref?.();
    setTimeout(() => { try { analisar(); } catch {} }, 8000).unref?.();
    return { ok: true, intervaloMin: estado.config.intervaloMin };
  }

  function parar() {
    clearInterval(timer); timer = null;
    return { ok: true };
  }

  function contexto() {
    const pendentes = estado.sugestoes.filter(s => s.status === 'pendente' && (!s.expiraEm || s.expiraEm > agora())).slice(0, 3);
    if (!pendentes.length) return '';
    return '[SUGESTÕES PROATIVAS PENDENTES — ainda não executadas]\n' + pendentes.map(s => `- [${s.prioridade}] ${s.titulo}: ${limitar(s.descricao, 300)}`).join('\n');
  }

  function estatisticas() {
    const porStatus = {};
    for (const s of STATUS) porStatus[s] = estado.sugestoes.filter(x => x.status === s).length;
    return {
      total: estado.sugestoes.length,
      porStatus,
      pendentes: estado.sugestoes.filter(s => s.status === 'pendente').length,
      relatorios: estado.relatorios.length,
      ultimaAnalise: estado.config.ultimaAnalise,
      ultimoRelatorio: estado.config.ultimoRelatorio,
      meta: { ...estado.meta },
      config: { ...estado.config },
      ativo: !!timer,
    };
  }

  return {
    STATUS,
    analisar,
    listar,
    decidir,
    gerarRelatorio,
    relatorios: (limite = 10) => estado.relatorios.slice(0, limite),
    configurar,
    iniciar,
    parar,
    contexto,
    estatisticas,
    estado,
    salvar,
    _acharJanela: acharJanela,
  };
}

module.exports = { criarProativo, STATUS };
