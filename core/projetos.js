// Furana — projetos e ambientes de trabalho.
// Cada projeto guarda objetivo, pasta, tarefas, marcos, memórias e o retrato dos
// arquivos/git. A varredura é somente leitura: nunca altera o conteúdo da pasta.
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const STATUS = ['ativo', 'pausado', 'concluido', 'arquivado'];
const IGNORAR = new Set(['node_modules', '.git', '.hg', '.svn', 'dist', 'build', 'out', '.next', '.nuxt', '.cache',
  '__pycache__', '.venv', 'venv', 'env', 'target', 'bin', 'obj', '.idea', '.gradle', '.pytest_cache', 'coverage',
  '.DS_Store', 'Thumbs.db']);
const MAX_ARQUIVOS = 6000, MAX_PROFUNDIDADE = 8, MAX_RECENTES = 30;

const executar = (cmd, args, ms = 4000) => new Promise(ok => {
  execFile(cmd, args, { windowsHide: true, timeout: ms, maxBuffer: 1024 * 1024 }, (erro, saida) => {
    ok({ ok: !erro, saida: String(saida || '').trim(), erro: erro ? String(erro.message || erro) : '' });
  });
});

function extensao(nome) {
  const e = path.extname(nome).toLowerCase();
  return e || '(sem extensão)';
}

function limitar(t, n) {
  t = String(t ?? '').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

function normalizar(t) {
  return String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function criarProjetos({ armazem, barramento, seguranca, agora = () => Date.now(), raizPadrao = process.cwd() } = {}) {
  const ARQ = 'projetos.json';
  const estado = armazem.ler(ARQ, () => ({ v: 1, projetos: [], criadoEm: agora(), atualizadoEm: agora() }));
  estado.v ||= 1;
  estado.projetos ||= [];

  function salvar() {
    estado.atualizadoEm = agora();
    return armazem.gravar(ARQ, estado);
  }

  function auditar(acao, recurso, detalhes = {}) {
    try { seguranca?.auditar({ ator: 'usuário', acao, recurso, detalhes }); } catch {}
  }

  function emitir(tipo, dados) {
    try { barramento?.emitir(tipo, dados); } catch {}
  }

  function pastaValida(p) {
    if (!p) return '';
    const abs = path.resolve(String(p).replace(/^~(?=$|[\\/])/, process.env.HOME || ''));
    let st;
    try { st = fs.statSync(abs); } catch { throw new Error('A pasta não existe: ' + abs); }
    if (!st.isDirectory()) throw new Error('O caminho não é uma pasta: ' + abs);
    return abs;
  }

  function normalizarProjeto(p) {
    p.status = STATUS.includes(p.status) ? p.status : 'ativo';
    p.tags = [...new Set((p.tags || []).map(t => limitar(t, 30)).filter(Boolean))].slice(0, 12);
    p.tarefas ||= [];
    p.marcos ||= [];
    p.memorias ||= [];
    p.sessoes ||= [];
    p.ambiente ||= { apps: [], notas: [] };
    p.arquivos ||= { atualizadoEm: 0, total: 0, porTipo: {}, recentes: [], git: null, ignorados: 0 };
    p.resumo ||= { texto: '', atualizadoEm: 0 };
    return p;
  }

  function criar(dados = {}) {
    const nome = limitar(dados.nome, 120);
    if (!nome) return { erro: 'Dê um nome ao projeto.' };
    const id = 'prj_' + crypto.randomBytes(6).toString('hex');
    const pasta = pastaValida(dados.pasta || '');
    const p = normalizarProjeto({
      id,
      nome,
      descricao: limitar(dados.descricao, 600),
      objetivo: limitar(dados.objetivo, 2000),
      criterioConclusao: limitar(dados.criterioConclusao, 600),
      pasta,
      status: 'ativo',
      tags: dados.tags || [],
      cor: /^#[0-9a-f]{6}$/i.test(dados.cor || '') ? dados.cor : '#b9a2ff',
      criadoEm: agora(),
      atualizadoEm: agora(),
      concluidoEm: null,
    });
    estado.projetos.unshift(p);
    salvar();
    auditar('projeto:criar', id, { nome, pasta });
    emitir('projeto:criado', { projeto: resumo(p) });
    return { projeto: p };
  }

  function listar({ status = '', limite = 50 } = {}) {
    let lista = estado.projetos;
    if (status) lista = lista.filter(p => p.status === status);
    return lista.slice(0, limite).map(resumo);
  }

  function obter(id) {
    return estado.projetos.find(p => p.id === id) || null;
  }

  function atualizar(id, campos = {}) {
    const p = obter(id);
    if (!p) return { erro: 'Projeto não encontrado.' };
    if (campos.nome != null) p.nome = limitar(campos.nome, 120) || p.nome;
    if (campos.descricao != null) p.descricao = limitar(campos.descricao, 600);
    if (campos.objetivo != null) p.objetivo = limitar(campos.objetivo, 2000);
    if (campos.criterioConclusao != null) p.criterioConclusao = limitar(campos.criterioConclusao, 600);
    if (campos.pasta != null) p.pasta = pastaValida(campos.pasta);
    if (campos.tags) p.tags = [...new Set(campos.tags.map(t => limitar(t, 30)).filter(Boolean))].slice(0, 12);
    if (/^#[0-9a-f]{6}$/i.test(campos.cor || '')) p.cor = campos.cor;
    if (campos.status && STATUS.includes(campos.status)) {
      p.status = campos.status;
      p.concluidoEm = campos.status === 'concluido' ? agora() : null;
    }
    p.atualizadoEm = agora();
    p.resumo = { texto: '', atualizadoEm: 0 };
    salvar();
    auditar('projeto:atualizar', id, { campos: Object.keys(campos) });
    emitir('projeto:atualizado', { projeto: resumo(p) });
    return { projeto: p };
  }

  function remover(id, { confirmar = false } = {}) {
    if (!confirmar) return { erro: 'Exclusão exige confirmação explícita.' };
    const i = estado.projetos.findIndex(p => p.id === id);
    if (i < 0) return { erro: 'Projeto não encontrado.' };
    const [p] = estado.projetos.splice(i, 1);
    salvar();
    auditar('projeto:remover', id, { nome: p.nome });
    emitir('projeto:removido', { id });
    return { ok: true, projeto: p };
  }

  // ---- tarefas internas do projeto ----
  function adicionarTarefa(id, dados = {}) {
    const p = obter(id);
    if (!p) return { erro: 'Projeto não encontrado.' };
    const titulo = limitar(dados.titulo, 160);
    if (!titulo) return { erro: 'Dê um título à tarefa.' };
    const t = {
      id: 'pt_' + crypto.randomBytes(5).toString('hex'),
      titulo,
      descricao: limitar(dados.descricao, 1200),
      status: ['fazer', 'andando', 'feito'].includes(dados.status) ? dados.status : 'fazer',
      prioridade: ['alta', 'media', 'baixa'].includes(dados.prioridade) ? dados.prioridade : 'media',
      prazo: /^\d{4}-\d{2}-\d{2}/.test(dados.prazo || '') ? dados.prazo.slice(0, 10) : '',
      origem: limitar(dados.origem || 'usuário', 60),
      criadoEm: agora(),
      atualizadoEm: agora(),
      concluidoEm: null,
    };
    p.tarefas.push(t);
    p.atualizadoEm = agora();
    p.resumo = { texto: '', atualizadoEm: 0 };
    salvar();
    auditar('projeto:tarefa_criar', `${id}/${t.id}`, { titulo });
    emitir('projeto:tarefa', { projetoId: id, tarefa: t });
    return { tarefa: t };
  }

  function atualizarTarefa(id, tarefaId, campos = {}) {
    const p = obter(id);
    if (!p) return { erro: 'Projeto não encontrado.' };
    const t = p.tarefas.find(x => x.id === tarefaId);
    if (!t) return { erro: 'Tarefa do projeto não encontrada.' };
    if (campos.titulo != null) t.titulo = limitar(campos.titulo, 160) || t.titulo;
    if (campos.descricao != null) t.descricao = limitar(campos.descricao, 1200);
    if (['fazer', 'andando', 'feito'].includes(campos.status)) {
      t.status = campos.status;
      t.concluidoEm = campos.status === 'feito' ? (t.concluidoEm || agora()) : null;
    }
    if (['alta', 'media', 'baixa'].includes(campos.prioridade)) t.prioridade = campos.prioridade;
    if (campos.prazo !== undefined) t.prazo = /^\d{4}-\d{2}-\d{2}/.test(campos.prazo || '') ? campos.prazo.slice(0, 10) : '';
    t.atualizadoEm = agora();
    p.atualizadoEm = agora();
    p.resumo = { texto: '', atualizadoEm: 0 };
    salvar();
    auditar('projeto:tarefa_atualizar', `${id}/${tarefaId}`, { status: t.status });
    emitir('projeto:tarefa', { projetoId: id, tarefa: t });
    return { tarefa: t };
  }

  function removerTarefa(id, tarefaId) {
    const p = obter(id);
    if (!p) return { erro: 'Projeto não encontrado.' };
    const i = p.tarefas.findIndex(x => x.id === tarefaId);
    if (i < 0) return { erro: 'Tarefa do projeto não encontrada.' };
    const [t] = p.tarefas.splice(i, 1);
    p.atualizadoEm = agora();
    p.resumo = { texto: '', atualizadoEm: 0 };
    salvar();
    auditar('projeto:tarefa_remover', `${id}/${tarefaId}`, { titulo: t.titulo });
    return { ok: true, tarefa: t };
  }

  // ---- vínculos ----
  function vincularMemoria(id, memoriaId) {
    const p = obter(id);
    if (!p) return { erro: 'Projeto não encontrado.' };
    if (!memoriaId) return { erro: 'Memória inválida.' };
    if (!p.memorias.includes(memoriaId)) p.memorias.push(memoriaId);
    p.atualizadoEm = agora();
    salvar();
    return { ok: true, memorias: p.memorias };
  }

  function desvincularMemoria(id, memoriaId) {
    const p = obter(id);
    if (!p) return { erro: 'Projeto não encontrado.' };
    p.memorias = p.memorias.filter(m => m !== memoriaId);
    p.atualizadoEm = agora();
    salvar();
    return { ok: true, memorias: p.memorias };
  }

  function adicionarSessao(id, sessaoId) {
    const p = obter(id);
    if (!p) return { erro: 'Projeto não encontrado.' };
    if (sessaoId && !p.sessoes.includes(sessaoId)) p.sessoes.push(String(sessaoId));
    p.sessoes = p.sessoes.slice(-50);
    p.atualizadoEm = agora();
    salvar();
    return { ok: true, sessoes: p.sessoes };
  }

  // ---- varredura somente leitura ----
  async function sincronizar(id) {
    const p = obter(id);
    if (!p) return { erro: 'Projeto não encontrado.' };
    if (!p.pasta) return { erro: 'O projeto não tem pasta vinculada.' };
    let raiz;
    try { raiz = pastaValida(p.pasta); } catch (e) { return { erro: e.message }; }
    const porTipo = {};
    const recentes = [];
    let total = 0, ignorados = 0, truncado = false;
    const pilha = [{ dir: raiz, nivel: 0 }];
    while (pilha.length) {
      if (total >= MAX_ARQUIVOS) { truncado = true; break; }
      const { dir, nivel } = pilha.pop();
      let entradas;
      try { entradas = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      for (const e of entradas) {
        if (total >= MAX_ARQUIVOS) { truncado = true; break; }
        if (IGNORAR.has(e.name)) { ignorados++; continue; }
        const completo = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (nivel < MAX_PROFUNDIDADE) pilha.push({ dir: completo, nivel: nivel + 1 });
          continue;
        }
        if (!e.isFile()) continue;
        let st;
        try { st = fs.statSync(completo); } catch { continue; }
        total++;
        const ext = extensao(e.name);
        porTipo[ext] = (porTipo[ext] || 0) + 1;
        recentes.push({ caminho: path.relative(raiz, completo), bytes: st.size, mtime: st.mtimeMs });
        if (recentes.length > MAX_RECENTES * 4) {
          recentes.sort((a, b) => b.mtime - a.mtime);
          recentes.length = MAX_RECENTES;
        }
      }
    }
    recentes.sort((a, b) => b.mtime - a.mtime);
    recentes.length = Math.min(recentes.length, MAX_RECENTES);

    let git = null;
    const dentro = await executar('git', ['-C', raiz, 'rev-parse', '--is-inside-work-tree']);
    if (dentro.ok && dentro.saida === 'true') {
      const [br, ultimo, estadoGit] = await Promise.all([
        executar('git', ['-C', raiz, 'rev-parse', '--abbrev-ref', 'HEAD']),
        executar('git', ['-C', raiz, 'log', '-1', '--format=%ct%x09%s']),
        executar('git', ['-C', raiz, 'status', '--porcelain']),
      ]);
      const [ts, msg] = (ultimo.saida || '').split('\t');
      const linhas = (estadoGit.saida || '').split('\n').filter(Boolean);
      git = {
        branch: br.saida || '',
        ultimoCommit: ts ? { em: Number(ts) * 1000, mensagem: limitar(msg, 160) } : null,
        alterados: linhas.length,
        arquivosAlterados: linhas.slice(0, 20),
      };
    }

    p.arquivos = {
      atualizadoEm: agora(),
      total,
      porTipo,
      recentes,
      git,
      ignorados,
      truncado,
      raiz,
    };
    p.atualizadoEm = agora();
    p.resumo = { texto: '', atualizadoEm: 0 };
    salvar();
    auditar('projeto:sincronizar', id, { total, ignorados, truncado });
    emitir('projeto:sincronizado', { projetoId: id, total });
    return { projeto: p, varredura: { total, ignorados, truncado } };
  }

  // ---- resumo determinístico ----
  function resumo(p) {
    const abertas = (p.tarefas || []).filter(t => t.status !== 'feito');
    const atrasadas = abertas.filter(t => t.prazo && t.prazo < new Date(agora()).toISOString().slice(0, 10));
    const feitas = (p.tarefas || []).filter(t => t.status === 'feito').length;
    const total = (p.tarefas || []).length;
    return {
      id: p.id,
      nome: p.nome,
      descricao: p.descricao,
      objetivo: p.objetivo,
      status: p.status,
      pasta: p.pasta,
      tags: p.tags,
      cor: p.cor,
      criadoEm: p.criadoEm,
      atualizadoEm: p.atualizadoEm,
      concluidoEm: p.concluidoEm,
      tarefas: { total, feitas, abertas: abertas.length, atrasadas: atrasadas.length },
      arquivos: {
        total: p.arquivos?.total || 0,
        atualizadoEm: p.arquivos?.atualizadoEm || 0,
        git: p.arquivos?.git || null,
        truncado: !!p.arquivos?.truncado,
      },
      memorias: (p.memorias || []).length,
      sessoes: (p.sessoes || []).length,
    };
  }

  function detalhe(id) {
    const p = obter(id);
    if (!p) return null;
    return { ...resumo(p), tarefas: p.tarefas, arquivos: p.arquivos, memorias: p.memorias, sessoes: p.sessoes, ambiente: p.ambiente };
  }

  function textoResumo(id) {
    const p = obter(id);
    if (!p) return '';
    const r = resumo(p);
    const linhas = [`Projeto "${p.nome}" (${p.status})${p.pasta ? ' em ' + p.pasta : ''}.`];
    if (p.objetivo) linhas.push('Objetivo: ' + limitar(p.objetivo, 400));
    linhas.push(`Tarefas: ${r.tarefas.feitas}/${r.tarefas.total} concluídas, ${r.tarefas.abertas} abertas, ${r.tarefas.atrasadas} atrasadas.`);
    if (r.arquivos.total) linhas.push(`Arquivos: ${r.arquivos.total}${r.arquivos.git?.branch ? ' · git ' + r.arquivos.git.branch : ''}${r.arquivos.git?.alterados ? ' · ' + r.arquivos.git.alterados + ' alterados' : ''}.`);
    const proximas = p.tarefas.filter(t => t.status !== 'feito').sort((a, b) => (a.prazo || '9999').localeCompare(b.prazo || '9999')).slice(0, 5);
    if (proximas.length) linhas.push('Próximas tarefas: ' + proximas.map(t => `${t.titulo}${t.prazo ? ' (' + t.prazo + ')' : ''}`).join('; ') + '.');
    return linhas.join('\n');
  }

  // Usado pelo chat: encontra o projeto citado pelo nome.
  function projetosCitados(texto) {
    const t = normalizar(texto);
    if (!t || t.length < 3) return [];
    return estado.projetos
      .filter(p => p.status !== 'arquivado' && p.nome.length >= 3 && t.includes(normalizar(p.nome)))
      .sort((a, b) => b.nome.length - a.nome.length)
      .slice(0, 2);
  }

  function projetoCitado(texto) {
    return projetosCitados(texto)[0]?.id || null;
  }

  function contextoPara(texto) {
    const achados = projetosCitados(texto);
    if (!achados.length) return '';
    return '[PROJETOS CITADOS]\n' + achados.map(p => textoResumo(p.id)).join('\n\n');
  }

  function projetosParados({ dias = 10 } = {}) {
    const limite = agora() - dias * 864e5;
    return estado.projetos
      .filter(p => p.status === 'ativo' && (p.atualizadoEm || 0) < limite)
      .map(p => ({ ...resumo(p), diasParado: Math.floor((agora() - (p.atualizadoEm || 0)) / 864e5) }))
      .sort((a, b) => b.diasParado - a.diasParado);
  }

  function estatisticas() {
    const porStatus = {};
    for (const s of STATUS) porStatus[s] = estado.projetos.filter(p => p.status === s).length;
    const tarefas = estado.projetos.reduce((acc, p) => {
      acc.total += p.tarefas.length;
      acc.feitas += p.tarefas.filter(t => t.status === 'feito').length;
      acc.abertas += p.tarefas.filter(t => t.status !== 'feito').length;
      acc.atrasadas += p.tarefas.filter(t => t.status !== 'feito' && t.prazo && t.prazo < new Date(agora()).toISOString().slice(0, 10)).length;
      return acc;
    }, { total: 0, feitas: 0, abertas: 0, atrasadas: 0 });
    return { total: estado.projetos.length, porStatus, tarefas, comPasta: estado.projetos.filter(p => p.pasta).length, parados: projetosParados({}).length };
  }

  return {
    STATUS,
    criar,
    listar,
    obter,
    detalhe,
    atualizar,
    remover,
    adicionarTarefa,
    atualizarTarefa,
    removerTarefa,
    vincularMemoria,
    desvincularMemoria,
    adicionarSessao,
    sincronizar,
    resumo,
    textoResumo,
    contextoPara,
    projetosCitados,
    projetoCitado,
    projetosParados,
    estatisticas,
    estado,
    salvar,
  };
}

module.exports = { criarProjetos, STATUS };
