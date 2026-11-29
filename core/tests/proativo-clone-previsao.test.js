'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { criarArmazenamento } = require('../armazenamento');
const { criarBarramento } = require('../eventos');
const { criarSeguranca } = require('../seguranca');
const { criarProjetos } = require('../projetos');
const { criarProativo } = require('../proativo');
const { criarClone } = require('../clone');
const { criarPrevisao } = require('../previsao');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'furana-ext-'));
}
function limpar(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}
function base(dir) {
  const armazem = criarArmazenamento(dir);
  const barramento = criarBarramento();
  const seguranca = criarSeguranca({ armazem, barramento });
  return { armazem, barramento, seguranca };
}

test('proativo encontra tarefas atrasadas e de hoje, deduplica e decide', async () => {
  const dir = tempDir();
  try {
    const { armazem, barramento, seguranca } = base(dir);
    const agora = () => new Date(2026, 2, 10, 10, 0, 0).getTime();
    const dados = {
      eventos: [],
      tarefas: [
        { id: 't1', titulo: 'Tarefa atrasada', status: 'fazer', prioridade: 'alta', prazo: '2026-03-08' },
        { id: 't2', titulo: 'Tarefa de hoje', status: 'fazer', prioridade: 'media', prazo: '2026-03-10' },
        { id: 't3', titulo: 'Sem prazo', status: 'fazer', prioridade: 'baixa', prazo: '' },
        { id: 't4', titulo: 'Já feita', status: 'feito', prioridade: 'alta', prazo: '2026-03-01' },
      ],
    };
    const pro = criarProativo({ armazem, barramento, seguranca, projetos: null, orquestrador: null, memoria: null, modelos: null, lerDados: () => dados, agora });

    const r1 = pro.analisar();
    assert.ok(r1.totalPendentes >= 2);
    const tipos = pro.listar({ status: 'pendente', limite: 50 }).map(s => s.tipo);
    assert.ok(tipos.includes('tarefas_atrasadas'));
    assert.ok(tipos.includes('tarefas_hoje'));

    const r2 = pro.analisar();
    assert.equal(r2.novas.length, 0, 'a mesma sugestão não deve ser criada de novo');
    const atrasada = pro.listar({ status: 'pendente', limite: 50 }).find(s => s.tipo === 'tarefas_atrasadas');
    assert.ok(atrasada.ocorrencias >= 2);

    const d = pro.decidir(atrasada.id, 'aceita');
    assert.equal(d.sugestao.status, 'aceita');
    assert.ok(pro.estatisticas().meta.aceitas >= 1);

    const rel = pro.gerarRelatorio('manual');
    assert.ok(rel.texto.includes('Tarefa atrasada'));
    await armazem.flush();
  } finally { limpar(dir); }
});

test('clone aprende rotina repetida, ignora tema sensível e só usa padrão confirmado', async () => {
  const dir = tempDir();
  try {
    const { armazem, barramento, seguranca } = base(dir);
    const agora = () => new Date(2026, 3, 1, 12, 0, 0).getTime();
    const clone = criarClone({ armazem, barramento, seguranca, agora });
    const eventos = [];
    for (let i = 0; i < 4; i++) {
      const dia = String(5 + i * 7).padStart(2, '0');
      eventos.push({ id: 'e' + i, titulo: 'Reunião de equipe', inicio: `2026-01-${dia}T10:00:00`, fim: `2026-01-${dia}T11:00:00` });
      eventos.push({ id: 's' + i, titulo: 'Terapia', inicio: `2026-01-${dia}T15:00:00`, fim: `2026-01-${dia}T16:00:00` });
    }
    const r = clone.analisar({ dados: { eventos, tarefas: [] }, projetos: { listar: () => [] }, execucoes: [], memorias: [] });
    const rotina = clone.listar({ limite: 100 }).find(p => p.tipo === 'rotina_agenda');
    assert.ok(rotina, 'deve aprender a rotina repetida');
    assert.ok(rotina.titulo.includes('Reunião de equipe'));
    assert.equal(clone.listar({ limite: 100 }).some(p => /terapia/i.test(p.titulo)), false, 'temas sensíveis ficam de fora');
    assert.equal(clone.contexto(), '', 'padrão sugerido ainda não entra no contexto');

    clone.decidir(rotina.id, 'confirmado');
    const ctx = clone.contexto();
    assert.ok(ctx.includes('Reunião de equipe'));
    assert.ok(ctx.toLowerCase().includes('confirmados'));
    assert.equal(clone.estatisticas().porStatus.confirmado, 1);
    await armazem.flush();
  } finally { limpar(dir); }
});

test('previsão informa risco, cenários e limitações sem inventar histórico', async () => {
  const dir = tempDir();
  try {
    const { armazem, barramento, seguranca } = base(dir);
    const agora = () => new Date(2026, 2, 10, 9, 0, 0).getTime();
    const dados = {
      eventos: [],
      tarefas: [
        { id: 't1', titulo: 'Atrasada', status: 'fazer', prioridade: 'alta', prazo: '2026-03-08' },
        { id: 't2', titulo: 'Hoje', status: 'fazer', prioridade: 'media', prazo: '2026-03-10' },
        { id: 't3', titulo: 'Sem prazo', status: 'fazer', prioridade: 'baixa', prazo: '' },
      ],
    };
    const prev = criarPrevisao({ armazem, barramento, projetos: null, orquestrador: null, modelos: null, memoria: null, lerDados: () => dados, agora });
    const r = prev.gerar({ dias: 7 });
    assert.equal(r.carga.tarefasAbertas, 3);
    assert.equal(r.carga.atrasadas, 1);
    assert.equal(r.carga.paraHoje, 1);
    assert.equal(r.carga.semPrazo, 1);
    assert.ok(r.carga.riscoGeral > 0);
    assert.ok(r.tarefas.some(t => t.titulo === 'Atrasada' && t.risco != null));
    assert.ok(r.cenarios.some(c => c.nome === 'Ritmo atual'));
    assert.ok(r.cenarios.some(c => c.nome === 'Priorizar atrasadas'));
    assert.ok(r.limitacoes.length >= 3);
    assert.ok(r.bases.some(b => /heur/i.test(b)));
    assert.equal(prev.ultima().carga.tarefasAbertas, 3);
    assert.equal(prev.historico(5).length, 1);
    await armazem.flush();
  } finally { limpar(dir); }
});

test('previsão de projeto sem histórico não inventa dias restantes', async () => {
  const dir = tempDir();
  try {
    const { armazem, barramento, seguranca } = base(dir);
    const projetos = criarProjetos({ armazem, barramento, seguranca, raizPadrao: process.cwd() });
    const p = projetos.criar({ nome: 'Projeto sem histórico' });
    projetos.adicionarTarefa(p.projeto.id, { titulo: 'Aberta 1' });
    projetos.adicionarTarefa(p.projeto.id, { titulo: 'Aberta 2' });
    const prev = criarPrevisao({ armazem, barramento, projetos, orquestrador: null, modelos: null, memoria: null, lerDados: () => ({ eventos: [], tarefas: [] }) });
    const r = prev.gerar({ dias: 14 });
    const pp = r.projetos.find(x => x.projetoId === p.projeto.id);
    assert.ok(pp);
    assert.equal(pp.diasRestantes, null);
    assert.equal(pp.confianca, 0);
    assert.ok(pp.limitacao);
    await armazem.flush();
  } finally { limpar(dir); }
});
