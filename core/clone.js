// Furana — clone de padrões de trabalho.
// Aprende somente padrões observáveis e repetidos (agenda, tarefas, preferências
// registradas, execuções e pilhas de projeto). Nada é aplicado sem confirmação:
// padrões novos ficam como "sugerido" e só entram no contexto depois de confirmados.
'use strict';

const crypto = require('crypto');

const DIAS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const SENSIVEIS = /sa[uú]de|doen[cç]a|rem[eé]dio|terapia|religi[aã]o|igreja|pol[ií]tica|partido|sexual|namorad|relacionamento|sal[aá]rio|d[ií]vida|aposta/i;

function normalizar(t) {
  return String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function limitar(t, n) {
  t = String(t ?? '').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

function assinatura(tipo, chave) {
  return crypto.createHash('sha256').update(`${tipo}|${JSON.stringify(chave)}`).digest('hex').slice(0, 16);
}

function moda(lista) {
  const cont = new Map();
  for (const x of lista) cont.set(x, (cont.get(x) || 0) + 1);
  let melhor = null, n = 0;
  for (const [k, v] of cont) if (v > n) { melhor = k; n = v; }
  return { valor: melhor, contagem: n, total: lista.length };
}

function criarClone({ armazem, barramento, seguranca, agora = () => Date.now() } = {}) {
  const ARQ = 'clone.json';
  const estado = armazem.ler(ARQ, () => ({
    v: 1,
    padroes: [],
    config: { ativo: true, minOcorrencias: 3, minConfianca: 0.5 },
    meta: { analises: 0, confirmados: 0, ignorados: 0 },
    criadoEm: agora(),
    atualizadoEm: agora(),
  }));
  estado.v ||= 1;
  estado.padroes ||= [];
  estado.config = { ativo: true, minOcorrencias: 3, minConfianca: 0.5, ...estado.config };
  estado.meta ||= { analises: 0, confirmados: 0, ignorados: 0 };

  function salvar() {
    estado.atualizadoEm = agora();
    return armazem.gravar(ARQ, estado).catch(() => {});
  }

  function emitir(tipo, dados = {}) {
    try { barramento?.emitir(tipo, dados); } catch {}
  }

  function auditar(acao, recurso, detalhes = {}) {
    try { seguranca?.auditar({ ator: 'clone', acao, recurso, detalhes }); } catch {}
  }

  function registrar({ tipo, chave, titulo, descricao, confianca, ocorrencias, evidencias, dados = {} }) {
    const assinaturaPadrao = assinatura(tipo, chave);
    const existente = estado.padroes.find(p => p.assinatura === assinaturaPadrao);
    if (existente) {
      existente.titulo = limitar(titulo, 160);
      existente.descricao = limitar(descricao, 1200);
      existente.confianca = Math.round(Math.max(existente.confianca || 0, confianca) * 100) / 100;
      existente.ocorrencias = Math.max(existente.ocorrencias || 0, ocorrencias);
      existente.ultimoVisto = agora();
      existente.evidencias = (evidencias || []).slice(0, 20);
      existente.dados = dados;
      return { padrao: existente, novo: false };
    }
    const p = {
      id: 'pad_' + crypto.randomBytes(6).toString('hex'),
      assinatura: assinaturaPadrao,
      tipo,
      titulo: limitar(titulo, 160),
      descricao: limitar(descricao, 1200),
      confianca: Math.round(Math.min(0.95, Math.max(0, confianca)) * 100) / 100,
      ocorrencias,
      evidencias: (evidencias || []).slice(0, 20),
      dados,
      status: 'sugerido',
      criadoEm: agora(),
      atualizadoEm: agora(),
      ultimoVisto: agora(),
      decididoEm: null,
    };
    estado.padroes.unshift(p);
    return { padrao: p, novo: true };
  }

  function analisar({ dados = null, projetos = null, execucoes = null, memorias = null } = {}) {
    if (!estado.config.ativo) return { erro: 'O aprendizado de padrões está desligado.' };
    const t = agora();
    const eventos = Array.isArray(dados?.eventos) ? dados.eventos : [];
    const tarefas = Array.isArray(dados?.tarefas) ? dados.tarefas : [];
    const listaProjetos = projetos?.listar ? projetos.listar({ limite: 200 }) : [];
    const listaExecucoes = Array.isArray(execucoes) ? execucoes : [];
    const listaMemorias = Array.isArray(memorias) ? memorias : [];
    const novos = [];
    const minOc = Math.max(2, Number(estado.config.minOcorrencias) || 3);
    const minConf = Math.min(0.95, Math.max(0.1, Number(estado.config.minConfianca) || 0.5));

    // ---- rotinas da agenda ----
    const grupos = new Map();
    for (const e of eventos) {
      if (!e?.inicio || e.dia || SENSIVEIS.test(e.titulo || '')) continue;
      const chave = normalizar(e.titulo);
      if (chave.length < 3) continue;
      if (!grupos.has(chave)) grupos.set(chave, []);
      grupos.get(chave).push(e);
    }
    for (const [chave, lista] of grupos) {
      if (lista.length < minOc) continue;
      const dias = lista.map(e => new Date(e.inicio).getDay());
      const horas = lista.map(e => Number(String(e.inicio).slice(11, 13)) || 0);
      const dia = moda(dias), hora = moda(horas);
      const consistencia = (dia.contagem / lista.length + hora.contagem / lista.length) / 2;
      const confianca = Math.min(0.95, 0.35 + 0.08 * lista.length) * consistencia;
      if (confianca < minConf) continue;
      const r = registrar({
        tipo: 'rotina_agenda',
        chave: { titulo: chave, dia: dia.valor, hora: hora.valor },
        titulo: `Rotina: ${lista[0].titulo}`,
        descricao: `“${lista[0].titulo}” aparece ${lista.length} vezes na agenda; o padrão mais forte é ${DIAS[dia.valor]} por volta de ${String(hora.valor).padStart(2, '0')}h (${dia.contagem}/${lista.length} no mesmo dia da semana e ${hora.contagem}/${lista.length} no mesmo horário).`,
        confianca,
        ocorrencias: lista.length,
        evidencias: lista.slice(0, 12).map(e => ({ tipo: 'evento', id: e.id, descricao: `${e.titulo} · ${String(e.inicio).replace('T', ' ')}` })),
        dados: { titulo: lista[0].titulo, diaSemana: dia.valor, hora: hora.valor, consistencia: Math.round(consistencia * 100) / 100 },
      });
      if (r.novo) novos.push(r.padrao);
    }

    // ---- tarefas recorrentes ----
    const tarefasPorTitulo = new Map();
    for (const x of tarefas) {
      const chave = normalizar(x.titulo).replace(/\s+\d+$/g, '');
      if (chave.length < 3 || SENSIVEIS.test(x.titulo || '')) continue;
      if (!tarefasPorTitulo.has(chave)) tarefasPorTitulo.set(chave, []);
      tarefasPorTitulo.get(chave).push(x);
    }
    for (const [chave, lista] of tarefasPorTitulo) {
      if (lista.length < 2) continue;
      const confianca = Math.min(0.85, 0.3 + 0.12 * lista.length);
      if (confianca < minConf) continue;
      const r = registrar({
        tipo: 'tarefa_recorrente',
        chave: { titulo: chave },
        titulo: `Tarefa recorrente: ${lista[0].titulo}`,
        descricao: `“${lista[0].titulo}” já apareceu ${lista.length} vezes no quadro (${lista.filter(x => x.status === 'feito').length} concluída(s)).`,
        confianca,
        ocorrencias: lista.length,
        evidencias: lista.slice(0, 12).map(x => ({ tipo: 'tarefa', id: x.id, descricao: `${x.titulo} · ${x.status || 'sem status'}` })),
        dados: { titulo: lista[0].titulo },
      });
      if (r.novo) novos.push(r.padrao);
    }

    // ---- preferências e decisões registradas na memória ----
    for (const categoria of ['preferencia', 'decisao']) {
      const itens = listaMemorias.filter(m => m.categoria === categoria && !SENSIVEIS.test(`${m.titulo} ${m.texto}`));
      const porTag = new Map();
      for (const m of itens) for (const tag of m.tags || []) {
        const k = normalizar(tag);
        if (k.length < 2) continue;
        if (!porTag.has(k)) porTag.set(k, []);
        porTag.get(k).push(m);
      }
      for (const [tag, lista] of porTag) {
        if (lista.length < 2) continue;
        const confianca = Math.min(0.85, 0.35 + 0.12 * lista.length);
        if (confianca < minConf) continue;
        const r = registrar({
          tipo: categoria === 'preferencia' ? 'preferencia' : 'decisao',
          chave: { tag, categoria },
          titulo: `${categoria === 'preferencia' ? 'Preferência' : 'Decisão'} recorrente: ${tag}`,
          descricao: `${lista.length} ${categoria === 'preferencia' ? 'preferências registradas' : 'decisões registradas'} mencionam “${tag}”.`,
          confianca,
          ocorrencias: lista.length,
          evidencias: lista.slice(0, 12).map(m => ({ tipo: 'memoria', id: m.id, descricao: limitar(m.titulo || m.texto, 180) })),
          dados: { tag, categoria },
        });
        if (r.novo) novos.push(r.padrao);
      }
    }

    // ---- ritmo de execução ----
    if (listaExecucoes.length >= 5) {
      const horarios = listaExecucoes.map(e => new Date(e.criadoEm || e.iniciadoEm || t)).filter(d => !isNaN(d));
      const emDiaUtil = horarios.filter(d => d.getDay() >= 1 && d.getDay() <= 5).length;
      const emHorario = horarios.filter(d => d.getHours() >= 9 && d.getHours() < 18).length;
      const proporcao = ((emDiaUtil + emHorario) / (2 * horarios.length));
      const confianca = Math.min(0.85, 0.35 + 0.06 * horarios.length) * proporcao;
      if (confianca >= minConf) {
        const r = registrar({
          tipo: 'ritmo_trabalho',
          chave: { tipo: 'execucoes' },
          titulo: 'Ritmo de trabalho nas execuções',
          descricao: `Das ${horarios.length} execuções registradas, ${emDiaUtil} começaram em dia útil e ${emHorario} entre 9h e 18h.`,
          confianca,
          ocorrencias: horarios.length,
          evidencias: listaExecucoes.slice(0, 10).map(e => ({ tipo: 'execucao', id: e.id, descricao: limitar(e.objetivo, 160) })),
          dados: { total: horarios.length, emDiaUtil, emHorario },
        });
        if (r.novo) novos.push(r.padrao);
      }
    }

    // ---- pilha predominante nos projetos ----
    const tiposPorProjeto = [];
    for (const p of listaProjetos) {
      const arq = p.arquivos?.porTipo || {};
      const top = Object.entries(arq).sort((a, b) => b[1] - a[1])[0];
      if (top && top[0] !== '(sem extensão)') tiposPorProjeto.push({ projeto: p, ext: top[0], total: top[1] });
    }
    if (tiposPorProjeto.length >= 2) {
      const modaExt = moda(tiposPorProjeto.map(x => x.ext));
      if (modaExt.contagem >= 2 && modaExt.contagem / tiposPorProjeto.length >= 0.6) {
        const confianca = Math.min(0.8, 0.3 + 0.12 * modaExt.contagem);
        if (confianca >= minConf) {
          const r = registrar({
            tipo: 'pilha_projeto',
            chave: { ext: modaExt.valor },
            titulo: `Pilha predominante: ${modaExt.valor}`,
            descricao: `${modaExt.contagem} de ${tiposPorProjeto.length} projetos com pasta têm ${modaExt.valor} como tipo de arquivo mais comum.`,
            confianca,
            ocorrencias: modaExt.contagem,
            evidencias: tiposPorProjeto.slice(0, 10).map(x => ({ tipo: 'projeto', id: x.projeto.id, descricao: `${x.projeto.nome}: ${x.ext} (${x.total})` })),
            dados: { extensao: modaExt.valor, projetos: modaExt.contagem },
          });
          if (r.novo) novos.push(r.padrao);
        }
      }
    }

    estado.meta.analises++;
    estado.padroes = estado.padroes.slice(0, 200);
    salvar();
    emitir('clone:analise', { novos: novos.length, total: estado.padroes.length });
    return { novos: novos.map(p => ({ id: p.id, tipo: p.tipo, titulo: p.titulo, confianca: p.confianca })), total: estado.padroes.length };
  }

  function listar({ status = '', limite = 100 } = {}) {
    let lista = estado.padroes;
    if (status) lista = lista.filter(p => p.status === status);
    return lista.slice(0, limite);
  }

  function decidir(id, status) {
    if (!['confirmado', 'ignorado'].includes(status)) return { erro: 'Decisão inválida.' };
    const p = estado.padroes.find(x => x.id === id);
    if (!p) return { erro: 'Padrão não encontrado.' };
    p.status = status;
    p.decididoEm = agora();
    p.atualizadoEm = agora();
    if (status === 'confirmado') estado.meta.confirmados++; else estado.meta.ignorados++;
    salvar();
    auditar(`padrao:${status}`, id, { tipo: p.tipo, titulo: p.titulo });
    emitir('clone:decidido', { padrao: p });
    return { padrao: p };
  }

  function remover(id) {
    const i = estado.padroes.findIndex(x => x.id === id);
    if (i < 0) return { erro: 'Padrão não encontrado.' };
    const [p] = estado.padroes.splice(i, 1);
    salvar();
    auditar('padrao:remover', id, { tipo: p.tipo, titulo: p.titulo });
    return { ok: true };
  }

  function configurar(campos = {}) {
    if (campos.ativo != null) estado.config.ativo = !!campos.ativo;
    if (campos.minOcorrencias != null) estado.config.minOcorrencias = Math.min(20, Math.max(2, Number(campos.minOcorrencias) || 3));
    if (campos.minConfianca != null) estado.config.minConfianca = Math.min(0.95, Math.max(0.1, Number(campos.minConfianca) || 0.5));
    salvar();
    return { ...estado.config };
  }

  function contexto() {
    const confirmados = estado.padroes.filter(p => p.status === 'confirmado').slice(0, 5);
    if (!confirmados.length) return '';
    return '[PADRÕES CONFIRMADOS PELO USUÁRIO — use como preferência, não como certeza]\n' +
      confirmados.map(p => `- ${p.titulo}: ${limitar(p.descricao, 260)}`).join('\n');
  }

  function estatisticas() {
    const porStatus = {};
    for (const s of ['sugerido', 'confirmado', 'ignorado']) porStatus[s] = estado.padroes.filter(p => p.status === s).length;
    return { total: estado.padroes.length, porStatus, config: { ...estado.config }, meta: { ...estado.meta } };
  }

  return {
    analisar,
    listar,
    decidir,
    remover,
    configurar,
    contexto,
    estatisticas,
    estado,
    salvar,
  };
}

module.exports = { criarClone };
