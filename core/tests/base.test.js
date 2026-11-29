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

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'furana-core-'));
}

function limpar(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}

test('armazenamento grava JSON de forma atômica e anexa JSONL', async () => {
  const dir = tempDir();
  try {
    const a = criarArmazenamento(dir);
    await a.gravar('estado.json', { v: 1, itens: ['a'] });
    assert.deepEqual(a.ler('estado.json'), { v: 1, itens: ['a'] });
    a.anexar('eventos.jsonl', { n: 1 });
    a.anexar('eventos.jsonl', { n: 2 });
    assert.deepEqual(a.lerLinhas('eventos.jsonl', 10).map(x => x.n), [1, 2]);
    assert.equal(a.ler('nao-existe.json', () => ({ padrao: true })).padrao, true);
    await a.flush();
  } finally { limpar(dir); }
});

test('segurança aplica autonomia, aprovação e auditoria encadeada', async () => {
  const dir = tempDir();
  try {
    const armazem = criarArmazenamento(dir);
    const barramento = criarBarramento();
    const seg = criarSeguranca({ armazem, barramento });

    const baixa = seg.avaliar({ agente: 'automacao', acao: 'executar', recurso: { sensivel: true } });
    assert.equal(baixa.permitido, false);
    assert.equal(baixa.aprovacaoNecessaria, false, 'autonomia baixa bloqueia antes de pedir aprovação');

    seg.definirAutonomia(3);
    const sensivel = seg.avaliar({ agente: 'automacao', acao: 'executar', recurso: { sensivel: true } });
    assert.equal(sensivel.permitido, false);
    assert.equal(sensivel.aprovacaoNecessaria, true);
    const pedido = seg.solicitarAprovacao({ acao: 'executar', agente: 'automacao', recurso: { tarefa: 'abrir programa' } });
    assert.ok(pedido.id);
    assert.equal(seg.validarAprovacao(pedido.id, { acao: 'executar', agente: 'automacao' }).ok, false);
    seg.decidirAprovacao(pedido.id, true, 'teste');
    const uso = seg.validarAprovacao(pedido.id, { acao: 'executar', agente: 'automacao' });
    assert.equal(uso.ok, true);
    assert.equal(seg.validarAprovacao(pedido.id, { acao: 'executar', agente: 'automacao' }).ok, false, 'aprovação é de uso único');

    const redigido = seg.redigirTexto('chave sk-1234567890abcdef e senha=segredo');
    assert.ok(!redigido.includes('sk-1234567890abcdef'));
    assert.ok(!redigido.includes('segredo'));

    assert.equal(seg.verificarAuditoria().ok, true);
    assert.ok(seg.historico(10).length >= 4);
    await armazem.flush();
  } finally { limpar(dir); }
});

test('modelos classificam, escolhem, preferem e registram uso', async () => {
  const dir = tempDir();
  try {
    const armazem = criarArmazenamento(dir);
    const modelos = criarModelos({ armazem, barramento: criarBarramento() });
    assert.equal(modelos.classificarTarefa('corrija este bug no código'), 'codigo');
    assert.equal(modelos.classificarTarefa('pesquise na internet as notícias de hoje'), 'pesquisa');
    assert.equal(modelos.classificarTarefa('oi'), 'simples');
    const escolha = modelos.selecionar('codigo', { base: ['google/gemini-3.5-flash-lite', 'opencode/deepseek-v4.1-flash-free'] });
    assert.ok(escolha.escolhido?.id);
    modelos.preferir('codigo', 'google/gemini-3.5-flash-lite');
    assert.equal(modelos.selecionar('codigo', { base: ['google/gemini-3.5-flash-lite', 'opencode/deepseek-v4.1-flash-free'] }).escolhido.id, 'google/gemini-3.5-flash-lite');
    modelos.registrarUso({ modelo: 'google/gemini-3.5-flash-lite', tipo: 'codigo', tokens: 120, custo: 0.002, ms: 900, sucesso: true, agente: 'dev' });
    const st = modelos.estatisticas({ dias: 7 });
    assert.equal(st.recentes.chamadas, 1);
    assert.equal(st.recentes.tokens, 120);
    assert.ok(st.porModelo['google/gemini-3.5-flash-lite']);
    await armazem.flush();
  } finally { limpar(dir); }
});

test('agentes têm papéis, prompts e permissões lógicas', () => {
  const { criarAgentes } = require('../agentes');
  const agentes = criarAgentes({ permissoesDe: () => ({ ler: true }) });
  assert.deepEqual(agentes.ids().sort(), ['arquivos', 'automacao', 'coordenador', 'dados', 'dev', 'pesquisa', 'plano', 'problemas', 'validador'].sort());
  for (const id of agentes.ids()) {
    assert.ok(agentes.prompt(id).length > 50, `prompt de ${id}`);
    assert.ok(agentes.obter(id).descricao);
  }
});

test('memória insere, deduplica, busca, promove e aplica retenção', async () => {
  const dir = tempDir();
  try {
    const armazem = criarArmazenamento(dir);
    const seg = criarSeguranca({ armazem, barramento: criarBarramento() });
    const memoria = criarMemoria({ armazem, barramento: criarBarramento(), seguranca: seg });

    const a = memoria.inserir({ titulo: 'Preferência de estilo', texto: 'A Furana deve responder de forma curta e direta.', categoria: 'preferencia', tags: ['estilo'] });
    assert.ok(a.item.id);
    const b = memoria.inserir({ titulo: 'Preferência de estilo', texto: 'A Furana deve responder de forma curta e direta.', categoria: 'preferencia', tags: ['estilo'] });
    assert.equal(b.duplicado, true);

    const r = await memoria.buscar('resposta curta');
    assert.ok(r.length >= 1);
    assert.equal(r[0].id, a.item.id);

    const ctx = await memoria.contexto({ texto: 'estilo curto e direto', limite: 3 });
    assert.ok(ctx.includes('Preferência') || ctx.includes('curta'), ctx);

    const promovida = memoria.promover(a.item.id, 'longo');
    assert.equal(promovida.item.categoria, 'longo');

    const stats = memoria.estatisticas();
    assert.ok(stats.total >= 1);
    assert.ok(stats.porCategoria.longo >= 1);
    memoria.encerrar();
    await armazem.flush();
  } finally { limpar(dir); }
});

test('projetos criam tarefas, vinculam memória, sincronizam pasta e resumem', async () => {
  const dir = tempDir();
  const pasta = tempDir();
  try {
    fs.writeFileSync(path.join(pasta, 'index.js'), 'console.log(1)\n');
    fs.mkdirSync(path.join(pasta, 'src'));
    fs.writeFileSync(path.join(pasta, 'src', 'app.js'), 'export const x = 1\n');
    fs.writeFileSync(path.join(pasta, 'README.md'), '# teste\n');

    const armazem = criarArmazenamento(dir);
    const seg = criarSeguranca({ armazem, barramento: criarBarramento() });
    const projetos = criarProjetos({ armazem, barramento: criarBarramento(), seguranca: seg, raizPadrao: pasta });

    const p = projetos.criar({ nome: 'Projeto de teste', objetivo: 'validar o núcleo', pasta });
    assert.ok(p.projeto.id);
    const t = projetos.adicionarTarefa(p.projeto.id, { titulo: 'Primeira tarefa', prioridade: 'alta', prazo: '2026-01-01' });
    assert.ok(t.tarefa.id);
    projetos.atualizarTarefa(p.projeto.id, t.tarefa.id, { status: 'feito' });
    const det = projetos.detalhe(p.projeto.id);
    assert.equal(det.tarefas[0].status, 'feito');
    assert.ok(det.tarefas[0].concluidoEm);

    const sync = await projetos.sincronizar(p.projeto.id);
    assert.ok(!sync.erro, sync.erro);
    assert.ok(projetos.detalhe(p.projeto.id).arquivos.total >= 3);
    assert.equal(projetos.projetoCitado('estou trabalhando no Projeto de teste hoje'), p.projeto.id);
    assert.ok(projetos.textoResumo(p.projeto.id).includes('Projeto de teste'));
    assert.equal(projetos.estatisticas().tarefas.feitas, 1);
    await armazem.flush();
  } finally { limpar(dir); limpar(pasta); }
});
