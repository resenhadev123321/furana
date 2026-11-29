'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { criarArmazenamento } = require('../armazenamento');
const { criarBarramento } = require('../eventos');
const { criarSeguranca } = require('../seguranca');
const { criarModelos } = require('../modelos');
const { criarAgentes } = require('../agentes');
const { criarMemoria } = require('../memoria');
const { criarProjetos } = require('../projetos');
const { criarOrquestrador } = require('../orquestrador');

const dorme = ms => new Promise(r => setTimeout(r, ms));

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'furana-orq-'));
}
function limpar(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}

function montar({ autonomia = 2, plano = null } = {}) {
  const dir = tempDir();
  const armazem = criarArmazenamento(dir);
  const barramento = criarBarramento();
  const seguranca = criarSeguranca({ armazem, barramento });
  seguranca.definirAutonomia(autonomia);
  const modelos = criarModelos({ armazem, barramento });
  const agentes = criarAgentes({ permissoesDe: seguranca.permissoesDe });
  const memoria = criarMemoria({ armazem, barramento, seguranca });
  const projetos = criarProjetos({ armazem, barramento, seguranca, raizPadrao: process.cwd() });
  const estado = { ativos: 0, maxAtivos: 0, prompts: [] };
  const planoUsado = plano || {
    resumo: 'Plano de teste',
    tarefas: [
      { id: 't1', titulo: 'Primeira', descricao: 'fazer a primeira parte', agente: 'dev', dependsOn: [] },
      { id: 't2', titulo: 'Segunda', descricao: 'usar o resultado da primeira', agente: 'dados', dependsOn: ['t1'] },
      { id: 't3', titulo: 'Terceira', descricao: 'fazer algo independente', agente: 'pesquisa', dependsOn: [] },
    ],
  };
  const adaptador = {
    listarModelos: async () => ['fake/model'],
    executarTarefa: async ({ agente, prompt }) => {
      estado.prompts.push({ agente, prompt });
      if (prompt.includes('Monte um plano')) {
        return { texto: typeof planoUsado === 'string' ? planoUsado : JSON.stringify(planoUsado), uso: { tokens: 5, custo: 0, modelo: 'fake/model' }, sessaoId: 'plan' };
      }
      if (prompt.includes('Verifique se o objetivo')) {
        return { texto: JSON.stringify({ ok: true, problemas: [], sugestoes: [], confianca: 0.9 }), uso: { tokens: 4, custo: 0, modelo: 'fake/model' }, sessaoId: 'val' };
      }
      if (prompt.includes('Consolide em um relatório')) {
        return { texto: 'Relatório consolidado do teste.', uso: { tokens: 3, custo: 0, modelo: 'fake/model' }, sessaoId: 'cons' };
      }
      estado.ativos++;
      estado.maxAtivos = Math.max(estado.maxAtivos, estado.ativos);
      await dorme(60);
      estado.ativos--;
      const id = /TAREFA (\w+)/.exec(prompt)?.[1] || '?';
      return {
        texto: `## Resultado\nresultado de ${id}\n\`\`\`blackboard\n{"ultimo":"${id}"}\n\`\`\``,
        uso: { tokens: 10, custo: 0.001, modelo: 'fake/model' },
        sessaoId: 'sess_' + id,
        ferramentas: [{ nome: 'read', erro: false, entrada: {} }],
      };
    },
  };
  const orquestrador = criarOrquestrador({ armazem, barramento, seguranca, modelos, agentes, adaptador, projetos, memoria, concorrencia: 3, timeoutTarefaMs: 20000 });
  return { dir, armazem, seguranca, orquestrador, estado, projetos };
}

test('orquestrador planeja em DAG, paraleliza independentes e consolida', async () => {
  const ctx = montar();
  try {
    const criada = ctx.orquestrador.criar({ objetivo: 'Executar o teste completo do orquestrador' });
    assert.ok(criada.execucao.id);
    const r = await ctx.orquestrador.executarAgora(criada.execucao.id);
    const ex = r.execucao;
    assert.equal(ex.status, 'concluida');
    assert.equal(ex.tarefas.length, 3);
    assert.ok(ex.tarefas.every(t => t.status === 'concluida'));
    assert.ok(ctx.estado.maxAtivos >= 2, 'tarefas independentes devem rodar em paralelo');
    const t2 = ctx.estado.prompts.find(p => /TAREFA t2/.test(p.prompt));
    assert.ok(t2.prompt.includes('resultado de t1'), 'a dependência deve receber o resultado anterior');
    assert.ok(['t2', 't3'].includes(ex.blackboard.ultimo), 'o blackboard guarda o último resultado concluído');
    assert.ok(ex.relatorio.includes('Relatório consolidado'));
    assert.ok(ex.uso.tokens > 0);
    assert.equal(ctx.orquestrador.estatisticas().total, 1);
    await ctx.armazem.flush();
  } finally { limpar(ctx.dir); }
});

test('orquestrador usa plano local quando o coordenador devolve JSON inválido', async () => {
  const ctx = montar({ plano: 'não consegui planejar' });
  try {
    const criada = ctx.orquestrador.criar({ objetivo: 'Tarefa sem plano válido do coordenador' });
    const r = await ctx.orquestrador.executarAgora(criada.execucao.id);
    assert.equal(r.execucao.tarefas.length, 1);
    assert.equal(r.execucao.status, 'concluida');
    assert.ok(r.execucao.plano.resumo.includes('Execução direta'));
    await ctx.armazem.flush();
  } finally { limpar(ctx.dir); }
});

test('orquestrador não executa ação sensível sem autonomia suficiente', async () => {
  const plano = { resumo: 'sensível', tarefas: [{ id: 't1', titulo: 'Abrir programa', descricao: 'abrir o navegador', agente: 'automacao', dependsOn: [], sensivel: true }] };
  const ctx = montar({ autonomia: 2, plano });
  try {
    const criada = ctx.orquestrador.criar({ objetivo: 'Abrir um programa no computador' });
    const r = await ctx.orquestrador.executarAgora(criada.execucao.id);
    const t = r.execucao.tarefas[0];
    assert.equal(t.status, 'falhou');
    assert.match(t.erro, /autonomia/i);
    assert.equal(ctx.estado.prompts.some(p => /TAREFA t1/.test(p.prompt)), false, 'o agente não deve ser chamado');
    assert.equal(r.execucao.status, 'concluida_com_ressalvas');
    await ctx.armazem.flush();
  } finally { limpar(ctx.dir); }
});
