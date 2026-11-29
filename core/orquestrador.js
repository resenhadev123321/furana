// Furana — orquestrador de agentes.
// Planeja em DAG, executa tarefas independentes em paralelo, respeita dependências,
// valida o resultado e mantém um relatório auditável. Pausa, retomada e cancelamento
// são reais; nenhuma ação sensível passa sem autorização da camada de segurança.
'use strict';

const crypto = require('crypto');

const STATUS = ['rascunho', 'planejando', 'executando', 'pausada', 'validando', 'concluida', 'concluida_com_ressalvas', 'falhou', 'cancelada'];
const STATUS_TAREFA = ['pendente', 'executando', 'aguardando_aprovacao', 'concluida', 'falhou', 'bloqueada', 'cancelada'];
const dorme = ms => new Promise(r => { const t = setTimeout(r, ms); t.unref?.(); });

function limitar(t, n) {
  t = String(t ?? '').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

function extrairJSON(texto) {
  const s = String(texto || '').replace(/```(?:json)?/gi, '').trim();
  const i = s.indexOf('{');
  if (i < 0) return null;
  let nivel = 0, emString = false, escape = false;
  for (let j = i; j < s.length; j++) {
    const c = s[j];
    if (emString) {
      if (escape) escape = false;
      else if (c === '\\') escape = true;
      else if (c === '"') emString = false;
      continue;
    }
    if (c === '"') { emString = true; continue; }
    if (c === '{') nivel++;
    else if (c === '}') {
      nivel--;
      if (nivel === 0) {
        try { return JSON.parse(s.slice(i, j + 1)); } catch { return null; }
      }
    }
  }
  return null;
}

function extrairBlackboard(texto) {
  const m = /```blackboard\s*([\s\S]*?)```/i.exec(String(texto || ''));
  if (!m) return null;
  try {
    const obj = JSON.parse(m[1].trim());
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    const saida = {};
    for (const [k, v] of Object.entries(obj)) saida[limitar(k, 60)] = limitar(typeof v === 'string' ? v : JSON.stringify(v), 1200);
    return saida;
  } catch { return null; }
}

function mapaAgente(tipo) {
  return ({
    codigo: 'dev', pesquisa: 'pesquisa', dados: 'dados', arquivos: 'arquivos',
    plano: 'plano', automacao: 'automacao', visao: 'pesquisa', conversa: 'pesquisa', simples: 'pesquisa',
  })[tipo] || 'pesquisa';
}

function criarOrquestrador({
  armazem, barramento, seguranca, modelos, agentes, adaptador, projetos = null, memoria = null,
  contextoPadroes = null, agora = () => Date.now(), concorrencia = 3, timeoutTarefaMs = 5 * 60 * 1000,
} = {}) {
  const ARQ = 'execucoes.json';
  const estado = armazem.ler(ARQ, () => ({ v: 1, execucoes: [], criadoEm: agora(), atualizadoEm: agora() }));
  estado.v ||= 1;
  estado.execucoes ||= [];
  const ativas = new Map(); // id -> { pausado, cancelado, abortController }
  const promessas = new Map();

  function salvar() {
    estado.atualizadoEm = agora();
    const terminais = estado.execucoes.filter(e => ['concluida', 'concluida_com_ressalvas', 'falhou', 'cancelada'].includes(e.status));
    if (terminais.length > 40) {
      const remover = new Set(terminais.sort((a, b) => (a.concluidoEm || 0) - (b.concluidoEm || 0)).slice(0, terminais.length - 40).map(e => e.id));
      estado.execucoes = estado.execucoes.filter(e => !remover.has(e.id));
    }
    armazem.gravar(ARQ, estado).catch(() => {});
  }

  function auditar(acao, recurso, detalhes = {}, resultado = 'ok') {
    try { seguranca?.auditar({ ator: 'orquestrador', acao, recurso, resultado, detalhes }); } catch {}
  }

  function emitir(tipo, dados = {}) {
    try { barramento?.emitir(tipo, dados); } catch {}
  }

  function obter(id) {
    return estado.execucoes.find(e => e.id === id) || null;
  }

  function hojeISO() {
    return new Date(agora()).toISOString().slice(0, 10);
  }

  function resumo(ex) {
    const tarefas = ex.tarefas || [];
    const feitas = tarefas.filter(t => t.status === 'concluida').length;
    return {
      id: ex.id,
      objetivo: ex.objetivo,
      projetoId: ex.projetoId,
      status: ex.status,
      criadoEm: ex.criadoEm,
      iniciadoEm: ex.iniciadoEm,
      concluidoEm: ex.concluidoEm,
      pausado: !!ex.pausado,
      tarefas: { total: tarefas.length, concluidas: feitas, falhas: tarefas.filter(t => t.status === 'falhou').length, bloqueadas: tarefas.filter(t => t.status === 'bloqueada').length, aguardando: tarefas.filter(t => t.status === 'aguardando_aprovacao').length },
      progresso: tarefas.length ? Math.round((feitas / tarefas.length) * 100) : 0,
      resumoPlano: ex.plano?.resumo || '',
      erro: ex.erro || '',
      uso: { tokens: ex.uso?.tokens || 0, custo: ex.uso?.custo || 0, chamadas: ex.uso?.chamadas || 0 },
      validacao: ex.validacao ? { ok: ex.validacao.ok, confianca: ex.validacao.confianca, problemas: ex.validacao.problemas || [] } : null,
    };
  }

  function detalhado(ex) {
    return { ...resumo(ex), plano: ex.plano, tarefas: ex.tarefas, blackboard: ex.blackboard, relatorio: ex.relatorio || '', sintese: ex.sintese || '', validacao: ex.validacao || null, eventos: barramento?.recentes(0, 200).filter(e => e.dados?.execucaoId === ex.id) || [] };
  }

  function criar({ objetivo, projetoId = null, modelo = null, maxTarefas = 8, sensivel = false } = {}) {
    const obj = limitar(objetivo, 4000);
    if (obj.length < 5) return { erro: 'Descreva o objetivo com pelo menos 5 caracteres.' };
    if (projetoId && projetos && !projetos.obter(projetoId)) return { erro: 'Projeto não encontrado.' };
    const ex = {
      id: 'exe_' + crypto.randomBytes(6).toString('hex'),
      objetivo: obj,
      projetoId: projetoId || null,
      modeloPreferido: modelo || null,
      maxTarefas: Math.min(12, Math.max(1, Number(maxTarefas) || 8)),
      status: 'rascunho',
      criadoEm: agora(),
      iniciadoEm: null,
      concluidoEm: null,
      pausado: false,
      plano: null,
      tarefas: [],
      blackboard: {},
      validacao: null,
      sintese: '',
      relatorio: '',
      erro: '',
      uso: { tokens: 0, custo: 0, chamadas: 0 },
      sensivel: !!sensivel,
    };
    estado.execucoes.unshift(ex);
    salvar();
    auditar('execucao:criar', ex.id, { objetivo: obj, projetoId });
    emitir('execucao:criada', { execucaoId: ex.id, objetivo: obj });
    return { execucao: resumo(ex) };
  }

  // ---- modelos ----
  let modelosCache = null, modelosEm = 0;
  async function baseModelos() {
    if (modelosCache && Date.now() - modelosEm < 5 * 60e3) return modelosCache;
    try {
      const lista = await adaptador.listarModelos?.();
      if (Array.isArray(lista) && lista.length) {
        modelos.registrarCatalogo(lista);
        modelosCache = lista.map(m => typeof m === 'string' ? m : (m.id || m.modelID || m.name)).filter(Boolean);
        modelosEm = Date.now();
        return modelosCache;
      }
    } catch {}
    return null;
  }

  async function escolherModelo(tipo, manual = null) {
    const base = await baseModelos();
    try {
      const r = modelos.selecionar(tipo, { base: base && base.length ? base : undefined, manual: manual || null });
      return r.escolhido?.id || null;
    } catch { return manual || null; }
  }

  function comTimeout(ms, externo) {
    const c = new AbortController();
    let estourou = false;
    const t = setTimeout(() => { estourou = true; c.abort(new Error('tempo esgotado')); }, Math.max(5000, ms));
    t.unref?.();
    const repassar = () => c.abort(externo?.reason || new Error('cancelado'));
    externo?.addEventListener('abort', repassar, { once: true });
    return {
      signal: c.signal,
      estourou: () => estourou,
      limpar: () => { clearTimeout(t); externo?.removeEventListener('abort', repassar); },
    };
  }

  async function chamarAgente({ agente, prompt, tipo = 'conversa', modelo = null, execucaoId = null, tarefaId = null, timeoutMs = timeoutTarefaMs, sinal = null, sistema = null }) {
    const escolhido = await escolherModelo(tipo, modelo);
    const inicio = agora();
    try {
      const r = await adaptador.executarTarefa({ agente, prompt, sistema, modelo: escolhido, execucaoId, tarefaId, timeoutMs, sinal });
      const ms = agora() - inicio;
      const uso = r.uso || {};
      modelos.registrarUso({ modelo: uso.modelo || escolhido || '', tipo, tokens: uso.tokens || 0, custo: uso.custo || 0, ms, sucesso: true, agente, execucaoId });
      if (execucaoId) {
        const ex = obter(execucaoId);
        if (ex) { ex.uso.tokens += uso.tokens || 0; ex.uso.custo += uso.custo || 0; ex.uso.chamadas++; }
      }
      auditar('agente:executar', `${execucaoId || '-'}/${tarefaId || '-'}`, { agente, modelo: uso.modelo || escolhido, tokens: uso.tokens || 0, custo: uso.custo || 0, ms });
      return r;
    } catch (e) {
      const ms = agora() - inicio;
      modelos.registrarUso({ modelo: escolhido || '', tipo, tokens: 0, custo: 0, ms, sucesso: false, agente, execucaoId });
      auditar('agente:falhar', `${execucaoId || '-'}/${tarefaId || '-'}`, { agente, erro: limitar(e?.message || e, 500) }, 'erro');
      throw e;
    }
  }

  // ---- plano ----
  function validarPlano(obj, maxTarefas) {
    if (!obj || !Array.isArray(obj.tarefas) || !obj.tarefas.length) return null;
    const tarefas = [];
    const ids = new Set();
    for (let i = 0; i < obj.tarefas.length && tarefas.length < maxTarefas; i++) {
      const bruto = obj.tarefas[i] || {};
      let id = String(bruto.id || `t${i + 1}`).replace(/[^a-z0-9_-]/gi, '').slice(0, 20) || `t${i + 1}`;
      while (ids.has(id)) id = id + 'x';
      const titulo = limitar(bruto.titulo || bruto.descricao || `Tarefa ${i + 1}`, 160);
      const descricao = limitar(bruto.descricao || bruto.titulo || '', 4000);
      if (!descricao) continue;
      let agente = String(bruto.agente || '').trim();
      if (!agentes.ids().includes(agente) || ['coordenador', 'validador'].includes(agente)) agente = mapaAgente(modelos.classificarTarefa(`${titulo} ${descricao}`));
      const dependsOn = [...new Set((Array.isArray(bruto.dependsOn) ? bruto.dependsOn : []).map(String).filter(x => ids.has(x)))];
      ids.add(id);
      tarefas.push({
        id, titulo, descricao, agente, dependsOn,
        sensivel: !!bruto.sensivel,
        foraProjeto: !!bruto.foraProjeto,
        compartilhar: Array.isArray(bruto.compartilhar) ? bruto.compartilhar.map(String).slice(0, 10) : [],
      });
    }
    if (!tarefas.length) return null;
    // Remove ciclos: uma dependência só pode apontar para tarefa anterior.
    for (const t of tarefas) t.dependsOn = t.dependsOn.filter(d => tarefas.findIndex(x => x.id === d) < tarefas.findIndex(x => x.id === t.id));
    return { resumo: limitar(obj.resumo || '', 600), tarefas };
  }

  function planoFallback(objetivo) {
    const tipo = modelos.classificarTarefa(objetivo);
    return {
      resumo: 'Execução direta: o coordenador não devolveu um plano utilizável, então a tarefa foi atribuída pelo classificador local.',
      tarefas: [{
        id: 't1',
        titulo: limitar(objetivo, 140),
        descricao: objetivo,
        agente: mapaAgente(tipo),
        dependsOn: [],
        sensivel: false,
        foraProjeto: false,
        compartilhar: [],
      }],
    };
  }

  async function planejar(ex) {
    const ctxProjeto = ex.projetoId && projetos ? projetos.textoResumo(ex.projetoId) : '';
    const ctxMemoria = memoria ? await memoria.contexto({ texto: ex.objetivo, projetoId: ex.projetoId, limite: 6, maxChars: 3000 }).catch(() => '') : '';
    const ctxPadroes = typeof contextoPadroes === 'function' ? (contextoPadroes() || '') : '';
    const prompt = [
      `Objetivo do usuário: ${ex.objetivo}`,
      ctxProjeto ? `[PROJETO]\n${ctxProjeto}` : '',
      ctxMemoria ? `[MEMÓRIA]\n${ctxMemoria}` : '',
      ctxPadroes ? `[PADRÕES CONFIRMADOS]\n${ctxPadroes}` : '',
      `Monte um plano com no máximo ${ex.maxTarefas} tarefas. Tarefas independentes serão executadas em paralelo.`,
      'Use apenas os agentes: dev, pesquisa, dados, arquivos, plano, problemas, automacao.',
      'Marque "sensivel": true somente quando a tarefa realmente exigir ação externa, controle do PC, exclusão ou comunicação.',
      'Responda APENAS com o JSON do plano, sem texto antes ou depois.',
    ].filter(Boolean).join('\n\n');
    try {
      const r = await chamarAgente({ agente: 'coordenador', prompt, tipo: 'plano', modelo: ex.modeloPreferido, execucaoId: ex.id, timeoutMs: 120000, sistema: agentes.prompt('coordenador') });
      const plano = validarPlano(extrairJSON(r.texto), ex.maxTarefas);
      if (plano) {
        auditar('execucao:plano', ex.id, { tarefas: plano.tarefas.length, automatico: false });
        return plano;
      }
      auditar('execucao:plano_fallback', ex.id, { motivo: 'JSON inválido' }, 'aviso');
      return planoFallback(ex.objetivo);
    } catch (e) {
      auditar('execucao:plano_fallback', ex.id, { motivo: limitar(e?.message || e, 300) }, 'aviso');
      return planoFallback(ex.objetivo);
    }
  }

  // ---- execução de uma tarefa ----
  function acaoDaTarefa(t) {
    if (t.agente === 'automacao') return 'executar';
    if (t.agente === 'pesquisa') return 'rede';
    if (['dev', 'dados', 'arquivos'].includes(t.agente)) return t.sensivel ? 'executar' : 'escrever';
    if (t.sensivel) return 'executar';
    return 'ler';
  }

  function promptTarefa(ex, t) {
    const deps = t.dependsOn.map(id => ex.tarefas.find(x => x.id === id)).filter(Boolean);
    const resultados = deps.map(d => `### ${d.titulo} (${d.id})\n${limitar(d.resultado || '(sem resultado)', 6000)}`).join('\n\n');
    const chaves = [...new Set([...Object.keys(ex.blackboard || {}), ...(t.compartilhar || [])])].slice(0, 30);
    const blackboard = chaves.filter(k => ex.blackboard[k] != null).map(k => `- ${k}: ${limitar(ex.blackboard[k], 1200)}`).join('\n');
    const projeto = ex.projetoId && projetos ? projetos.textoResumo(ex.projetoId) : '';
    return [
      `[NÚCLEO DA FURANA — TAREFA ${t.id}]`,
      `Objetivo geral: ${ex.objetivo}`,
      projeto ? `[PROJETO]\n${projeto}` : '',
      `Sua tarefa: ${t.titulo}`,
      `Instruções: ${t.descricao}`,
      resultados ? `[RESULTADOS DAS DEPENDÊNCIAS]\n${resultados}` : '',
      blackboard ? `[QUADRO COMPARTILHADO]\n${blackboard}` : '',
      `[REGRAS] Trabalhe apenas nesta tarefa. Não execute ações sensíveis sem autorização. Se precisar de uma, escreva "[PRECISA_APROVACAO: descrição]" e pare. Ao terminar, use "## Resultado" e, se útil, um bloco \`\`\`blackboard com JSON curto.`,
    ].filter(Boolean).join('\n\n');
  }

  async function executarTarefa(ex, t, ctl) {
    if (ctl.cancelado) { t.status = 'cancelada'; return; }
    t.status = 'executando';
    t.inicio = agora();
    t.tentativas = (t.tentativas || 0) + 1;
    t.erro = '';
    salvar();
    emitir('execucao:tarefa', { execucaoId: ex.id, tarefaId: t.id, status: t.status, agente: t.agente });

    const acao = acaoDaTarefa(t);
    // Aprovação já concedida: consome uma vez e segue.
    if (t.aprovacaoId) {
      const v = seguranca.validarAprovacao(t.aprovacaoId, { acao, agente: t.agente });
      t.aprovacaoId = null;
      if (!v.ok) {
        t.status = 'falhou';
        t.erro = v.motivo || 'Aprovação inválida.';
        t.fim = agora();
        salvar();
        emitir('execucao:tarefa', { execucaoId: ex.id, tarefaId: t.id, status: t.status, erro: t.erro });
        return;
      }
    } else {
      const avaliacao = seguranca.avaliar({
        agente: t.agente, acao,
        recurso: { sensivel: t.sensivel, foraProjeto: t.foraProjeto, tarefa: t.titulo },
        projetoId: ex.projetoId,
        contexto: 'usuario',
      });
      if (!avaliacao.permitido) {
        if (avaliacao.aprovacaoNecessaria) {
          const a = seguranca.solicitarAprovacao({
            acao, agente: t.agente, projetoId: ex.projetoId, execucaoId: ex.id,
            recurso: { tarefa: t.titulo, descricao: t.descricao, sensivel: true },
            detalhes: { execucao: ex.objetivo },
          });
          if (a?.erro) {
            t.status = 'falhou'; t.erro = a.erro;
          } else {
            t.status = 'aguardando_aprovacao'; t.aprovacaoId = a.id;
            t.erro = '';
            emitir('execucao:aprovacao', { execucaoId: ex.id, tarefaId: t.id, aprovacaoId: a.id });
          }
        } else {
          t.status = 'falhou'; t.erro = avaliacao.motivo || 'Sem permissão.';
        }
        t.fim = agora();
        salvar();
        emitir('execucao:tarefa', { execucaoId: ex.id, tarefaId: t.id, status: t.status, erro: t.erro });
        return;
      }
    }

    const agente = agentes.obter(t.agente) || agentes.obter('dev');
    let ultimoErro = null;
    for (let tentativa = 1; tentativa <= 2; tentativa++) {
      if (ctl.cancelado) { t.status = 'cancelada'; t.erro = 'Cancelada pelo usuário.'; break; }
      const limite = comTimeout(timeoutTarefaMs, ctl.abortController.signal);
      try {
        const r = await chamarAgente({
          agente: t.agente,
          prompt: promptTarefa(ex, t),
          tipo: agentes.obter(t.agente)?.tipo || 'conversa',
          modelo: ex.modeloPreferido,
          execucaoId: ex.id,
          tarefaId: t.id,
          timeoutMs: timeoutTarefaMs,
          sinal: limite.signal,
          sistema: agentes.prompt(t.agente),
        });
        limite.limpar();
        t.status = 'concluida';
        t.resultado = limitar(r.texto, 20000);
        t.uso = r.uso || {};
        t.sessaoId = r.sessaoId || null;
        t.ferramentas = (r.ferramentas || []).slice(0, 20);
        t.fontes = (r.fontes || []).slice(0, 10);
        t.fim = agora();
        t.erro = '';
        const bb = extrairBlackboard(r.texto);
        if (bb) { Object.assign(ex.blackboard, bb); t.blackboard = bb; }
        if (ex.projetoId && projetos && t.sessaoId) projetos.adicionarSessao(ex.projetoId, t.sessaoId);
        for (const f of t.ferramentas) {
          seguranca.auditar({
            ator: t.agente,
            acao: 'ferramenta:' + (f.nome || 'desconhecida'),
            recurso: `${ex.id}/${t.id}`,
            resultado: f.erro ? 'erro' : 'ok',
            detalhes: { entrada: f.entrada || {}, projetoId: ex.projetoId },
          });
        }
        salvar();
        emitir('execucao:tarefa', { execucaoId: ex.id, tarefaId: t.id, status: t.status, agente: t.agente, uso: t.uso });
        return;
      } catch (e) {
        limite.limpar();
        const errText = String(e?.message || e);
        if (/free usage limit|free-limit|FreeUsageLimit|rate limit|429|provider\.free/i.test(errText) && escolhido) {
          try { modelos.bloquear(escolhido, 60 * 60e3); } catch {}
        }
        ultimoErro = e;
        if (ctl.cancelado || ctl.abortController.signal.aborted) {
          t.status = 'cancelada'; t.erro = 'Cancelada pelo usuário.'; break;
        }
        const msg = String(e?.message || e);
        const permanente = /permiss|aprova|negad|unauthorized|forbidden|not allowed|não autorizado|nao autorizado/i.test(msg);
        if (tentativa < 2 && !permanente) {
          t.erro = `Tentativa ${tentativa} falhou: ${limitar(msg, 300)}. Tentando de novo…`;
          emitir('execucao:tarefa', { execucaoId: ex.id, tarefaId: t.id, status: 'retentando', erro: t.erro });
          await dorme(1200);
          continue;
        }
        t.status = 'falhou';
        t.erro = limite.estourou() ? 'A tarefa excedeu o tempo limite.' : limitar(msg, 1000);
        break;
      }
    }
    t.fim = agora();
    salvar();
    emitir('execucao:tarefa', { execucaoId: ex.id, tarefaId: t.id, status: t.status, erro: t.erro });
  }

  // ---- laço principal ----
  async function aguardarTarefas(ex, ctl) {
    const rodando = new Map();
    while (true) {
      if (ctl.cancelado) {
        ctl.abortController.abort(new Error('cancelado'));
        await Promise.allSettled([...rodando.values()]);
        for (const t of ex.tarefas) if (['pendente', 'executando', 'aguardando_aprovacao'].includes(t.status)) { t.status = 'cancelada'; t.erro = 'Cancelada pelo usuário.'; }
        return;
      }
      if (ctl.pausado) { await dorme(300); continue; }

      let mudou = false;
      // Aprovações expiradas viram falha.
      const aprovacoes = seguranca.listarAprovacoes({ limite: 200 });
      for (const t of ex.tarefas) {
        if (t.status !== 'aguardando_aprovacao' || !t.aprovacaoId) continue;
        const a = aprovacoes.find(x => x.id === t.aprovacaoId);
        if (!a || a.expirada || a.status === 'expirada') {
          t.status = 'falhou'; t.erro = 'A aprovação expirou.'; t.aprovacaoId = null; mudou = true;
        }
      }

      for (const t of ex.tarefas) {
        if (t.status !== 'pendente') continue;
        const deps = t.dependsOn.map(id => ex.tarefas.find(x => x.id === id)).filter(Boolean);
        if (deps.some(d => ['falhou', 'bloqueada', 'cancelada'].includes(d.status))) {
          t.status = 'bloqueada'; t.erro = 'Uma dependência não foi concluída.'; mudou = true; continue;
        }
        if (!deps.every(d => d.status === 'concluida')) continue;
        if (rodando.size >= concorrencia) break;
        const p = executarTarefa(ex, t, ctl).catch(e => {
          t.status = 'falhou'; t.erro = limitar(e?.message || e, 1000); t.fim = agora(); salvar();
        }).finally(() => { rodando.delete(t.id); });
        rodando.set(t.id, p);
        mudou = true;
      }
      if (mudou) { salvar(); emitir('execucao:progresso', { execucaoId: ex.id, progresso: resumo(ex).progresso }); }

      const abertas = ex.tarefas.filter(t => ['pendente', 'executando', 'aguardando_aprovacao'].includes(t.status));
      if (!abertas.length && !rodando.size) return;
      if (!rodando.size) {
        if (abertas.some(t => t.status === 'aguardando_aprovacao')) { await dorme(500); continue; }
        if (!mudou) {
          for (const t of abertas) if (t.status === 'pendente') { t.status = 'bloqueada'; t.erro = 'Dependências em ciclo ou indisponíveis.'; }
          salvar();
          return;
        }
      }
      if (rodando.size) await Promise.race([...rodando.values(), dorme(500)]);
      else await dorme(100);
    }
  }

  function textoResultados(ex, limiteTotal = 14000) {
    let total = 0;
    const partes = [];
    for (const t of ex.tarefas) {
      if (t.status !== 'concluida' || !t.resultado) continue;
      const bloco = `### ${t.titulo} (${t.agente})\n${limitar(t.resultado, 4000)}`;
      if (total + bloco.length > limiteTotal) break;
      partes.push(bloco); total += bloco.length;
    }
    return partes.join('\n\n');
  }

  async function validar(ex) {
    const feitas = ex.tarefas.filter(t => t.status === 'concluida');
    if (!feitas.length) return { ok: false, problemas: ['Nenhuma tarefa foi concluída.'], sugestoes: [], confianca: 0, base: 'resultado das tarefas' };
    const prompt = [
      `Objetivo: ${ex.objetivo}`,
      `Tarefas planejadas: ${ex.tarefas.map(t => `${t.id} (${t.agente}): ${t.titulo}`).join('; ')}`,
      `Status: ${ex.tarefas.map(t => `${t.id}=${t.status}`).join(', ')}`,
      `[RESULTADOS]\n${textoResultados(ex, 12000) || '(vazio)'}`,
      'Verifique se o objetivo foi atendido e responda APENAS com JSON: {"ok":true|false,"problemas":[],"sugestoes":[],"confianca":0.0}.',
    ].join('\n\n');
    try {
      const r = await chamarAgente({ agente: 'validador', prompt, tipo: 'dados', modelo: ex.modeloPreferido, execucaoId: ex.id, timeoutMs: 120000, sistema: agentes.prompt('validador') });
      const obj = extrairJSON(r.texto);
      if (!obj || typeof obj.ok !== 'boolean') {
        return { ok: null, problemas: ['O validador não devolveu um veredito em JSON.'], sugestoes: [], confianca: 0, base: 'resultado do validador', texto: limitar(r.texto, 2000) };
      }
      return {
        ok: !!obj.ok,
        problemas: (obj.problemas || []).map(p => limitar(p, 500)).slice(0, 10),
        sugestoes: (obj.sugestoes || []).map(s => limitar(s, 500)).slice(0, 10),
        confianca: Math.min(1, Math.max(0, Number(obj.confianca) || 0)),
        base: 'resultado do validador sobre as tarefas concluídas',
      };
    } catch (e) {
      return { ok: null, problemas: ['Não consegui validar: ' + limitar(e?.message || e, 300)], sugestoes: [], confianca: 0, base: 'falha do validador' };
    }
  }

  async function consolidar(ex) {
    const feitas = ex.tarefas.filter(t => t.status === 'concluida' && t.resultado);
    if (feitas.length < 2) return '';
    const prompt = [
      `Objetivo: ${ex.objetivo}`,
      `[RESULTADOS DAS TAREFAS]\n${textoResultados(ex, 12000)}`,
      'Consolide em um relatório curto, em português, com: o que foi feito, arquivos/links relevantes, o que ficou pendente e o próximo passo. Não invente nada.',
    ].join('\n\n');
    try {
      const r = await chamarAgente({ agente: 'coordenador', prompt, tipo: 'plano', modelo: ex.modeloPreferido, execucaoId: ex.id, timeoutMs: 120000, sistema: agentes.prompt('coordenador') });
      return limitar(r.texto, 8000);
    } catch { return ''; }
  }

  function gerarRelatorio(ex) {
    const linhas = [];
    linhas.push(`# ${ex.objetivo}`);
    linhas.push(`- Status: **${ex.status}**`);
    if (ex.projetoId && projetos) linhas.push(`- Projeto: ${projetos.obter(ex.projetoId)?.nome || ex.projetoId}`);
    linhas.push(`- Iniciado: ${ex.iniciadoEm ? new Date(ex.iniciadoEm).toLocaleString('pt-BR') : '-'}`);
    linhas.push(`- Concluído: ${ex.concluidoEm ? new Date(ex.concluidoEm).toLocaleString('pt-BR') : '-'}`);
    linhas.push(`- Uso: ${ex.uso.tokens} tokens · ${ex.uso.chamadas} chamadas · custo estimado ${ex.uso.custo.toFixed(4)}`);
    if (ex.sintese) linhas.push('', '## Síntese', ex.sintese);
    linhas.push('', '## Tarefas');
    for (const t of ex.tarefas) {
      linhas.push(`### ${t.titulo} (${t.agente}) — ${t.status}`);
      if (t.erro) linhas.push(`Erro: ${t.erro}`);
      if (t.resultado) linhas.push(limitar(t.resultado, 5000));
    }
    if (ex.validacao) {
      linhas.push('', '## Validação');
      linhas.push(`- Resultado: ${ex.validacao.ok === true ? 'aprovado' : ex.validacao.ok === false ? 'com problemas' : 'inconclusivo'}`);
      linhas.push(`- Confiança: ${Math.round((ex.validacao.confianca || 0) * 100)}%`);
      if (ex.validacao.problemas?.length) linhas.push('- Problemas: ' + ex.validacao.problemas.join('; '));
      if (ex.validacao.sugestoes?.length) linhas.push('- Sugestões: ' + ex.validacao.sugestoes.join('; '));
    }
    return linhas.join('\n');
  }

  async function rodar(ex, ctl) {
    try {
      if (!ex.plano || !ex.tarefas.length) {
        ex.status = 'planejando';
        ex.pausado = false;
        salvar();
        emitir('execucao:planejando', { execucaoId: ex.id });
        const plano = await planejar(ex);
        ex.plano = plano;
        ex.tarefas = plano.tarefas.map(t => ({
          ...t,
          status: 'pendente',
          tentativas: 0,
          resultado: '',
          erro: '',
          inicio: null,
          fim: null,
          uso: null,
          sessaoId: null,
          aprovacaoId: null,
        }));
        salvar();
      }
      if (ctl.cancelado) { ex.status = 'cancelada'; ex.concluidoEm = agora(); salvar(); return; }
      ex.status = 'executando';
      ex.iniciadoEm ||= agora();
      salvar();
      emitir('execucao:iniciada', { execucaoId: ex.id });
      await aguardarTarefas(ex, ctl);
      if (ctl.cancelado) {
        ex.status = 'cancelada'; ex.erro = 'Cancelada pelo usuário.'; ex.concluidoEm = agora();
        ex.relatorio = gerarRelatorio(ex); salvar();
        auditar('execucao:cancelar', ex.id);
        emitir('execucao:concluida', { execucaoId: ex.id, status: ex.status });
        return;
      }
      ex.status = 'validando'; salvar();
      emitir('execucao:validando', { execucaoId: ex.id });
      ex.validacao = await validar(ex);
      ex.sintese = await consolidar(ex);
      ex.concluidoEm = agora();
      ex.status = ex.validacao?.ok === false ? 'concluida_com_ressalvas' : 'concluida';
      ex.relatorio = gerarRelatorio(ex);
      salvar();
      auditar('execucao:concluir', ex.id, { status: ex.status, tarefas: ex.tarefas.length, tokens: ex.uso.tokens, custo: ex.uso.custo });
      emitir('execucao:concluida', { execucaoId: ex.id, status: ex.status });
    } catch (e) {
      ex.status = 'falhou';
      ex.erro = limitar(e?.message || e, 1000);
      ex.concluidoEm = agora();
      ex.relatorio = gerarRelatorio(ex);
      salvar();
      auditar('execucao:falhar', ex.id, { erro: ex.erro }, 'erro');
      emitir('execucao:falhou', { execucaoId: ex.id, erro: ex.erro });
    } finally {
      ativas.delete(ex.id);
      promessas.delete(ex.id);
    }
  }

  function iniciar(id) {
    const ex = obter(id);
    if (!ex) return { erro: 'Execução não encontrada.' };
    if (ativas.has(id)) return { execucao: resumo(ex), jaRodando: true };
    if (['concluida', 'concluida_com_ressalvas', 'cancelada'].includes(ex.status)) return { erro: `A execução já está ${ex.status}.` };
    if (ex.status === 'falhou' || ex.status === 'pausada') {
      for (const t of ex.tarefas) {
        if (t.status === 'falhou' && !/permiss|aprova|autoriz/i.test(t.erro || '')) { t.status = 'pendente'; t.erro = ''; t.aprovacaoId = null; }
        if (t.status === 'executando') { t.status = 'pendente'; t.erro = 'Retomada após interrupção.'; }
      }
      ex.erro = '';
    }
    const ctl = { pausado: false, cancelado: false, abortController: new AbortController() };
    ativas.set(id, ctl);
    ex.status = ex.plano ? 'executando' : 'planejando';
    ex.pausado = false;
    salvar();
    const p = rodar(ex, ctl).catch(() => {});
    promessas.set(id, p);
    return { execucao: resumo(ex) };
  }

  async function executarAgora(id) {
    const r = iniciar(id);
    if (r.erro) return r;
    await promessas.get(id);
    return { execucao: detalhado(obter(id)) };
  }

  function pausar(id) {
    const ex = obter(id);
    if (!ex) return { erro: 'Execução não encontrada.' };
    const ctl = ativas.get(id);
    if (!ctl) return { erro: 'A execução não está rodando.' };
    ctl.pausado = true;
    ex.pausado = true;
    ex.status = 'pausada';
    salvar();
    auditar('execucao:pausar', id);
    emitir('execucao:pausada', { execucaoId: id });
    return { execucao: resumo(ex) };
  }

  function retomar(id) {
    const ex = obter(id);
    if (!ex) return { erro: 'Execução não encontrada.' };
    const ctl = ativas.get(id);
    if (ctl) {
      ctl.pausado = false;
      ex.pausado = false;
      ex.status = 'executando';
      salvar();
      auditar('execucao:retomar', id);
      emitir('execucao:retomada', { execucaoId: id });
      return { execucao: resumo(ex) };
    }
    return iniciar(id);
  }

  function cancelar(id) {
    const ex = obter(id);
    if (!ex) return { erro: 'Execução não encontrada.' };
    const ctl = ativas.get(id);
    if (ctl) {
      ctl.cancelado = true;
      ctl.abortController.abort(new Error('cancelado'));
    } else {
      for (const t of ex.tarefas) if (['pendente', 'executando', 'aguardando_aprovacao'].includes(t.status)) { t.status = 'cancelada'; t.erro = 'Cancelada pelo usuário.'; }
      ex.status = 'cancelada'; ex.concluidoEm = agora(); ex.relatorio = gerarRelatorio(ex); salvar();
    }
    auditar('execucao:cancelar', id);
    emitir('execucao:cancelada', { execucaoId: id });
    return { execucao: resumo(ex) };
  }

  function listar({ status = '', limite = 30 } = {}) {
    let lista = estado.execucoes;
    if (status) lista = lista.filter(e => e.status === status);
    return lista.slice(0, limite).map(resumo);
  }

  function estatisticas() {
    const porStatus = {};
    for (const s of STATUS) porStatus[s] = estado.execucoes.filter(e => e.status === s).length;
    const terminadas = estado.execucoes.filter(e => ['concluida', 'concluida_com_ressalvas', 'falhou', 'cancelada'].includes(e.status));
    const duracoes = terminadas.filter(e => e.iniciadoEm && e.concluidoEm).map(e => e.concluidoEm - e.iniciadoEm);
    const porAgente = {};
    for (const e of estado.execucoes) for (const t of e.tarefas) {
      porAgente[t.agente] ||= { tarefas: 0, concluidas: 0, falhas: 0, tokens: 0 };
      porAgente[t.agente].tarefas++;
      if (t.status === 'concluida') porAgente[t.agente].concluidas++;
      if (t.status === 'falhou') porAgente[t.agente].falhas++;
      porAgente[t.agente].tokens += t.uso?.tokens || 0;
    }
    return {
      total: estado.execucoes.length,
      porStatus,
      taxaSucesso: terminadas.length ? Math.round((terminadas.filter(e => e.status.startsWith('concluida')).length / terminadas.length) * 100) : 0,
      duracaoMediaMs: duracoes.length ? Math.round(duracoes.reduce((a, b) => a + b, 0) / duracoes.length) : 0,
      porAgente,
      tokensTotais: estado.execucoes.reduce((s, e) => s + (e.uso?.tokens || 0), 0),
      custoTotal: estado.execucoes.reduce((s, e) => s + (e.uso?.custo || 0), 0),
    };
  }

  function estadoResumo() {
    return {
      ativas: [...ativas.keys()],
      execucoes: listar({ limite: 12 }),
      estatisticas: estatisticas(),
    };
  }

  // Aprovação decidida: a tarefa volta para a fila ou falha.
  try {
    barramento?.on('aprovacao:decidida', ({ dados }) => {
      const a = dados?.aprovacao;
      if (!a?.execucaoId) return;
      const ex = obter(a.execucaoId);
      if (!ex) return;
      const t = ex.tarefas.find(x => x.aprovacaoId === a.id);
      if (!t) return;
      if (a.status === 'aprovada') { t.status = 'pendente'; t.erro = ''; }
      else { t.status = 'falhou'; t.erro = 'Ação não autorizada pelo usuário.'; t.aprovacaoId = null; t.fim = agora(); }
      salvar();
      emitir('execucao:tarefa', { execucaoId: ex.id, tarefaId: t.id, status: t.status, erro: t.erro });
    });
  } catch {}

  return {
    STATUS,
    criar,
    iniciar,
    executarAgora,
    pausar,
    retomar,
    cancelar,
    obter: (id) => { const e = obter(id); return e ? detalhado(e) : null; },
    listar,
    estatisticas,
    estadoResumo,
    extrairJSON,
    extrairBlackboard,
    estado,
    salvar,
  };
}

module.exports = { criarOrquestrador, extrairJSON, extrairBlackboard, STATUS };
