// Furana — previsões e planejamento.
// Toda estimativa informa a base usada e a confiança. Sem histórico suficiente,
// a resposta é "não dá para prever" em vez de um número inventado.
'use strict';

const DIAS_UTEIS = [1, 2, 3, 4, 5];
const PESO_PRIORIDADE = { alta: 1.5, media: 1, baixa: 0.6 };

function limitar(t, n) {
  t = String(t ?? '').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

function diaLocal(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function minutosDe(iso) {
  const m = /T(\d{2}):(\d{2})/.exec(String(iso || ''));
  return m ? (+m[1]) * 60 + (+m[2]) : null;
}

function clamp(n, min = 0, max = 1) {
  return Math.min(max, Math.max(min, n));
}

function arred(n, casas = 1) {
  const p = 10 ** casas;
  return Math.round(n * p) / p;
}

function regressao(pontos) {
  if (pontos.length < 3) return null;
  const n = pontos.length;
  const sx = pontos.reduce((s, p) => s + p.x, 0);
  const sy = pontos.reduce((s, p) => s + p.y, 0);
  const sxy = pontos.reduce((s, p) => s + p.x * p.y, 0);
  const sxx = pontos.reduce((s, p) => s + p.x * p.x, 0);
  const den = n * sxx - sx * sx;
  if (!den) return null;
  const inclinacao = (n * sxy - sx * sy) / den;
  const intercepto = (sy - inclinacao * sx) / n;
  const media = sy / n;
  const ssTot = pontos.reduce((s, p) => s + (p.y - media) ** 2, 0);
  const ssRes = pontos.reduce((s, p) => s + (p.y - (inclinacao * p.x + intercepto)) ** 2, 0);
  const r2 = ssTot ? 1 - ssRes / ssTot : 0;
  return { inclinacao, intercepto, r2: clamp(r2, 0, 1) };
}

function criarPrevisao({
  armazem, barramento, projetos, orquestrador, modelos = null, memoria = null,
  lerDados = () => null, agora = () => Date.now(), config = {},
} = {}) {
  const ARQ = 'previsao.json';
  const estado = armazem.ler(ARQ, () => ({ v: 1, ultima: null, historico: [], config: {}, criadoEm: agora(), atualizadoEm: agora() }));
  estado.v ||= 1;
  estado.historico ||= [];
  estado.config = { horaInicio: 9, horaFim: 18, duracaoMediaMin: 60, ...estado.config, ...config };
  const cfg = estado.config;

  function salvar() {
    estado.atualizadoEm = agora();
    return armazem.gravar(ARQ, estado).catch(() => {});
  }

  function auditar(acao, detalhes = {}) {
    try { barramento?.emitir('previsao:gerada', detalhes); } catch {}
  }

  // Minutos de trabalho disponíveis entre dois instantes, descontando eventos.
  function diasUteisEntre(inicioMs, fimMs) {
    let total = 0;
    const d = new Date(inicioMs);
    for (let dia = new Date(d.getFullYear(), d.getMonth(), d.getDate()); dia.getTime() < fimMs; dia.setDate(dia.getDate() + 1)) {
      if (DIAS_UTEIS.includes(dia.getDay())) total++;
    }
    return total;
  }

  function minutosDisponiveis(eventos, inicioMs, fimMs) {
    let total = 0;
    const inicio = new Date(inicioMs), fim = new Date(fimMs);
    for (let d = new Date(inicio.getFullYear(), inicio.getMonth(), inicio.getDate()); d.getTime() < fimMs; d.setDate(d.getDate() + 1)) {
      if (!DIAS_UTEIS.includes(d.getDay())) continue;
      const baseIni = new Date(d.getFullYear(), d.getMonth(), d.getDate(), cfg.horaInicio, 0).getTime();
      const baseFim = new Date(d.getFullYear(), d.getMonth(), d.getDate(), cfg.horaFim, 0).getTime();
      const ini = Math.max(baseIni, inicioMs), f = Math.min(baseFim, fimMs);
      if (f <= ini) continue;
      let ocupado = 0;
      for (const e of eventos) {
        if (e.dia || !e.inicio) continue;
        const a = new Date(e.inicio).getTime(), b = new Date(e.fim || e.inicio).getTime();
        if (b <= ini || a >= f) continue;
        ocupado += Math.max(0, Math.min(b, f) - Math.max(a, ini));
      }
      total += Math.max(0, (f - ini) - ocupado);
    }
    return Math.round(total / 60000);
  }

  function tarefasAbertas(dados, incluirProjetos = true) {
    const lista = [];
    for (const t of Array.isArray(dados?.tarefas) ? dados.tarefas : []) {
      if (t.status === 'feito') continue;
      lista.push({
        id: t.id, titulo: t.titulo, prioridade: t.prioridade || 'media', prazo: t.prazo || '',
        projetoId: null, projetoNome: '', origem: 'tarefas',
      });
    }
    if (incluirProjetos && projetos) {
      for (const p of projetos.listar({ limite: 200 })) {
        const det = projetos.detalhe(p.id);
        if (!det) continue;
        for (const t of det.tarefas || []) {
          if (t.status === 'feito') continue;
          lista.push({
            id: t.id, titulo: t.titulo, prioridade: t.prioridade || 'media', prazo: t.prazo || '',
            projetoId: p.id, projetoNome: p.nome, origem: 'projeto', criadoEm: t.criadoEm,
          });
        }
      }
    }
    return lista;
  }

  function estimarMinutos(t) {
    return Math.round(cfg.duracaoMediaMin * (PESO_PRIORIDADE[t.prioridade] || 1));
  }

  function gerar({ dias = 14 } = {}) {
    const t = agora();
    const hoje = diaLocal(t);
    const dados = lerDados() || {};
    const eventos = Array.isArray(dados.eventos) ? dados.eventos : [];
    const tarefas = tarefasAbertas(dados, true);
    const fimPeriodo = t + Math.max(1, Math.min(60, Number(dias) || 14)) * 864e5;
    const disponivelPeriodo = minutosDisponiveis(eventos, t, fimPeriodo);
    const diasUteisPeriodo = Math.max(1, diasUteisEntre(t, fimPeriodo));

    // ---- carga e risco das tarefas ----
    const demandaTotal = tarefas.reduce((s, x) => s + estimarMinutos(x), 0);
    const atrasadas = tarefas.filter(x => x.prazo && x.prazo < hoje);
    const paraHoje = tarefas.filter(x => x.prazo === hoje);
    const semPrazo = tarefas.filter(x => !x.prazo);
    const disponivel7 = minutosDisponiveis(eventos, t, t + 7 * 864e5);
    const demanda7 = tarefas.filter(x => !x.prazo || x.prazo <= diaLocal(t + 7 * 864e5)).reduce((s, x) => s + estimarMinutos(x), 0);
    // Risco combina excesso de demanda na semana com o peso real das tarefas atrasadas.
    const riscoCarga = Math.max(0, (demanda7 - disponivel7) / Math.max(1, disponivel7));
    const riscoAtraso = atrasadas.length / Math.max(1, tarefas.length);
    const riscoGeral = clamp(riscoCarga + riscoAtraso * 0.6 + (atrasadas.length ? 0.1 : 0), 0, 1);
    const confiancaCarga = tarefas.length ? clamp(0.35 + Math.min(0.35, tarefas.length * 0.04) + (eventos.length ? 0.15 : 0) - (semPrazo.length / Math.max(1, tarefas.length)) * 0.1, 0.2, 0.85) : 0;

    const porTarefa = tarefas.map(x => {
      const est = estimarMinutos(x);
      if (!x.prazo) return { ...x, minutosEstimados: est, disponivelAtePrazo: null, risco: null, motivo: 'Sem prazo definido: não há como calcular risco de atraso.' };
      const prazoFim = new Date(x.prazo + 'T23:59:59').getTime();
      const disp = minutosDisponiveis(eventos, t, Math.max(t + 60e3, prazoFim));
      const demandasAte = tarefas.filter(y => y.prazo && y.prazo <= x.prazo).reduce((s, y) => s + estimarMinutos(y), 0);
      const risco = clamp((demandasAte - disp) / Math.max(1, disp), 0, 1);
      return {
        ...x, minutosEstimados: est, disponivelAtePrazo: disp, demandaAtePrazo: demandasAte,
        risco: arred(risco, 2),
        motivo: risco >= 0.6 ? 'Carga maior que o tempo disponível até o prazo.' : risco >= 0.25 ? 'Carga próxima do tempo disponível.' : 'Carga compatível com o tempo disponível.',
      };
    }).sort((a, b) => (b.risco ?? -1) - (a.risco ?? -1) || (a.prazo || '9999').localeCompare(b.prazo || '9999'));

    // ---- projetos ----
    const previsoesProjetos = [];
    if (projetos) {
      for (const p of projetos.listar({ limite: 100 })) {
        if (!['ativo', 'pausado'].includes(p.status)) continue;
        const det = projetos.detalhe(p.id);
        if (!det) continue;
        const abertas = (det.tarefas || []).filter(x => x.status !== 'feito');
        if (!abertas.length) continue;
        const janela = 14 * 864e5;
        const concluidas = (det.tarefas || []).filter(x => x.status === 'feito' && x.concluidoEm && x.concluidoEm >= t - janela);
        const primeira = Math.min(...(det.tarefas || []).map(x => x.criadoEm || t).filter(Boolean));
        const diasObservados = Math.max(1, Math.min(14, (t - primeira) / 864e5));
        if (concluidas.length >= 2) {
          const velocidade = concluidas.length / diasObservados; // tarefas por dia
          const diasRestantes = velocidade > 0 ? abertas.length / velocidade : null;
          previsoesProjetos.push({
            projetoId: p.id, nome: p.nome, status: p.status,
            tarefasAbertas: abertas.length, concluidas14d: concluidas.length,
            velocidadeTarefasDia: arred(velocidade, 2),
            diasRestantes: diasRestantes != null ? Math.round(diasRestantes) : null,
            confianca: arred(clamp(0.25 + concluidas.length * 0.08 + Math.min(0.2, diasObservados / 70), 0, 0.85), 2),
            base: `${concluidas.length} tarefas concluídas em ${Math.round(diasObservados)} dias observados`,
            limitacao: diasRestantes == null ? 'Velocidade zero no período.' : '',
          });
        } else {
          previsoesProjetos.push({
            projetoId: p.id, nome: p.nome, status: p.status,
            tarefasAbertas: abertas.length, concluidas14d: concluidas.length,
            velocidadeTarefasDia: null, diasRestantes: null, confianca: 0,
            base: 'Menos de 2 tarefas concluídas nos últimos 14 dias.',
            limitacao: 'Sem histórico suficiente para estimar velocidade.',
          });
        }
      }
    }

    // ---- custos ----
    let custos = null;
    if (modelos) {
      const st = modelos.estatisticas({ dias: 14 });
      const diasComUso = Object.keys(st.porDia || {}).length;
      const chamadas = st.recentes?.chamadas || 0;
      const custo = st.recentes?.custo || 0;
      const mediaDiaria = diasComUso ? custo / diasComUso : 0;
      custos = {
        periodoDias: 14,
        chamadas,
        tokens: st.recentes?.tokens || 0,
        custo,
        diasComUso,
        mediaDiaria: arred(mediaDiaria, 4),
        previsao30dias: arred(mediaDiaria * 30, 3),
        confianca: chamadas >= 5 && diasComUso >= 3 ? arred(clamp(diasComUso / 14, 0.2, 0.8), 2) : 0,
        base: chamadas ? `${chamadas} chamadas em ${diasComUso} dia(s) com uso` : 'Nenhuma chamada registrada no período.',
      };
    }

    // ---- gargalos ----
    const gargalos = [];
    if (atrasadas.length) gargalos.push({ tipo: 'tarefas_atrasadas', titulo: `${atrasadas.length} tarefa(s) atrasada(s)`, detalhe: atrasadas.slice(0, 6).map(x => x.titulo).join('; '), impacto: 'alto' });
    if (semPrazo.length && tarefas.length && semPrazo.length / tarefas.length > 0.5) gargalos.push({ tipo: 'prazos_ausentes', titulo: 'Mais da metade das tarefas não tem prazo', detalhe: `${semPrazo.length} de ${tarefas.length} tarefas abertas sem prazo.`, impacto: 'medio' });
    const ocupacao = disponivel7 + eventos.filter(e => !e.dia && new Date(e.inicio).getTime() >= t && new Date(e.inicio).getTime() <= t + 7 * 864e5).reduce((s, e) => s + Math.max(0, new Date(e.fim || e.inicio).getTime() - new Date(e.inicio).getTime()), 0) / 60000;
    if (disponivel7 && ocupacao) {
      const proporcao = clamp(1 - disponivel7 / Math.max(1, ocupacao), 0, 1);
      if (proporcao >= 0.55) gargalos.push({ tipo: 'agenda_cheia', titulo: 'Agenda dos próximos 7 dias está cheia', detalhe: `Aproximadamente ${Math.round(proporcao * 100)}% do horário de trabalho está ocupado por eventos.`, impacto: 'alto' });
    }
    for (const p of previsoesProjetos.filter(x => x.diasRestantes == null && x.tarefasAbertas >= 2).slice(0, 3)) {
      gargalos.push({ tipo: 'projeto_sem_ritmo', titulo: `Projeto sem ritmo: ${p.nome}`, detalhe: p.base, impacto: 'medio' });
    }
    if (orquestrador) {
      const falhas = orquestrador.listar({ limite: 40 }).filter(e => e.status === 'falhou');
      if (falhas.length) gargalos.push({ tipo: 'execucoes_falhando', titulo: `${falhas.length} execução(ões) falharam`, detalhe: falhas.slice(0, 4).map(e => limitar(e.objetivo, 100)).join('; '), impacto: 'medio' });
    }

    // ---- tendências ----
    const tendencias = [];
    if (modelos) {
      const st = modelos.estatisticas({ dias: 14 });
      const pontos = Object.entries(st.porDia || {}).sort((a, b) => a[0].localeCompare(b[0])).map(([d, v], i) => ({ x: i, y: Number(v.custo) || 0, dia: d }));
      const reg = regressao(pontos);
      if (reg && pontos.length >= 4) {
        tendencias.push({
          tipo: 'custo', direcao: reg.inclinacao > 0.0005 ? 'subindo' : reg.inclinacao < -0.0005 ? 'caindo' : 'estável',
          inclinacaoPorDia: arred(reg.inclinacao, 5), r2: arred(reg.r2, 2),
          confianca: arred(clamp(pontos.length / 14 * 0.8, 0.2, 0.8), 2),
          base: `${pontos.length} dias com uso no período`,
        });
      }
    }
    if (memoria) {
      const itens = memoria.estado?.itens || [];
      const ult7 = itens.filter(i => i.criadoEm >= t - 7 * 864e5).length;
      const ant7 = itens.filter(i => i.criadoEm >= t - 14 * 864e5 && i.criadoEm < t - 7 * 864e5).length;
      if (ult7 || ant7) {
        tendencias.push({
          tipo: 'memoria', direcao: ult7 > ant7 ? 'crescendo' : ult7 < ant7 ? 'desacelerando' : 'estável',
          ultimos7: ult7, anteriores7: ant7,
          confianca: arred(clamp((ult7 + ant7) / 20, 0.2, 0.7), 2),
          base: 'itens de memória criados por semana',
        });
      }
    }
    if (projetos) {
      const concluidas = [];
      for (const p of projetos.listar({ limite: 100 })) {
        const det = projetos.detalhe(p.id);
        for (const x of det?.tarefas || []) if (x.concluidoEm) concluidas.push(x.concluidoEm);
      }
      const ult7 = concluidas.filter(x => x >= t - 7 * 864e5).length;
      const ant7 = concluidas.filter(x => x >= t - 14 * 864e5 && x < t - 7 * 864e5).length;
      if (ult7 || ant7) {
        tendencias.push({
          tipo: 'tarefas_projeto', direcao: ult7 > ant7 ? 'acelerando' : ult7 < ant7 ? 'desacelerando' : 'estável',
          ultimos7: ult7, anteriores7: ant7,
          confianca: arred(clamp((ult7 + ant7) / 12, 0.2, 0.75), 2),
          base: 'tarefas de projeto concluídas por semana',
        });
      }
    }

    // ---- cenários ----
    const minutosPorDiaUtil = (cfg.horaFim - cfg.horaInicio) * 60;
    const cenarios = [];
    if (tarefas.length) {
      const diasBase = disponivelPeriodo > 0 ? demandaTotal / Math.max(1, disponivelPeriodo / Math.max(1, diasUteisPeriodo)) : null;
      cenarios.push({
        nome: 'Ritmo atual',
        premissa: `Manter ${Math.round(disponivelPeriodo / Math.max(1, diasUteisPeriodo))} min/dia útil livres e a estimativa de ${cfg.duracaoMediaMin} min por tarefa (ajustada por prioridade).`,
        diasParaZerar: diasBase != null ? Math.ceil(diasBase) : null,
        confianca: confiancaCarga,
      });
      if (atrasadas.length) {
        const demandaAtrasadas = atrasadas.reduce((s, x) => s + estimarMinutos(x), 0);
        const disponivelPorDia = disponivelPeriodo / Math.max(1, diasUteisPeriodo);
        cenarios.push({
          nome: 'Priorizar atrasadas',
          premissa: `Resolver primeiro as ${atrasadas.length} tarefas atrasadas (${demandaAtrasadas} min estimados) antes das demais.`,
          diasParaZerarAtrasadas: disponivelPorDia > 0 ? Math.ceil(demandaAtrasadas / disponivelPorDia) : null,
          diasParaZerarTudo: disponivelPorDia > 0 ? Math.ceil(demandaTotal / disponivelPorDia) : null,
          confianca: arred(confiancaCarga * 0.9, 2),
        });
      }
      cenarios.push({
        nome: 'Mais 1 hora por dia',
        premissa: 'Acrescentar 60 minutos de trabalho focado em cada dia útil do período.',
        diasParaZerar: disponivelPeriodo + 60 * diasUteisPeriodo > 0 ? Math.ceil(demandaTotal / Math.max(1, (disponivelPeriodo + 60 * diasUteisPeriodo) / Math.max(1, diasUteisPeriodo))) : null,
        confianca: arred(confiancaCarga * 0.8, 2),
      });
    }

    const bases = [
      `${tarefas.length} tarefa(s) aberta(s) na agenda e nos projetos`,
      `${eventos.length} evento(s) na agenda`,
      `jornada considerada: ${cfg.horaInicio}h–${cfg.horaFim}h em dias úteis`,
      `estimativa de ${cfg.duracaoMediaMin} min por tarefa (alta 1,5×; baixa 0,6×)`,
      'previsões são heurísticas, não probabilidades estatísticas',
    ];
    if (!tarefas.length) bases.push('Sem tarefas abertas: não há previsão de carga.');
    if (!eventos.length) bases.push('Agenda sem eventos: o tempo livre pode estar superestimado.');

    const resultado = {
      geradoEm: t,
      periodoDias: Math.max(1, Math.min(60, Number(dias) || 14)),
      confiancaGeral: arred((confiancaCarga * 0.6 + (previsoesProjetos.length ? Math.max(...previsoesProjetos.map(p => p.confianca)) * 0.4 : 0)), 2),
      carga: {
        tarefasAbertas: tarefas.length,
        atrasadas: atrasadas.length,
        paraHoje: paraHoje.length,
        semPrazo: semPrazo.length,
        demandaTotalMin: demandaTotal,
        disponivel7DiasMin: disponivel7,
        demanda7DiasMin: demanda7,
        riscoGeral: arred(riscoGeral, 2),
        confianca: arred(confiancaCarga, 2),
        base: 'estimativa por prioridade e tempo livre na agenda',
      },
      tarefas: porTarefa.slice(0, 30),
      projetos: previsoesProjetos,
      custos,
      gargalos,
      tendencias,
      cenarios,
      bases,
      limitacoes: [
        'Não há medição real de quanto tempo cada tarefa leva; a estimativa usa a prioridade.',
        'Eventos de dia inteiro não bloqueiam horários específicos.',
        'Projetos sem tarefas concluídas recentemente não recebem previsão de prazo.',
      ],
    };
    estado.ultima = resultado;
    estado.historico.unshift({ geradoEm: t, riscoGeral: resultado.carga.riscoGeral, confianca: resultado.confiancaGeral, custo30d: custos?.previsao30dias ?? null });
    estado.historico = estado.historico.slice(0, 30);
    salvar();
    auditar('previsao:gerar', { tarefas: tarefas.length, eventos: eventos.length, risco: resultado.carga.riscoGeral });
    return resultado;
  }

  function ultima() {
    return estado.ultima;
  }

  function historico(limite = 12) {
    return estado.historico.slice(0, limite);
  }

  function configurar(campos = {}) {
    if (campos.horaInicio != null) cfg.horaInicio = Math.min(23, Math.max(0, Number(campos.horaInicio) || 9));
    if (campos.horaFim != null) cfg.horaFim = Math.min(24, Math.max(cfg.horaInicio + 1, Number(campos.horaFim) || 18));
    if (campos.duracaoMediaMin != null) cfg.duracaoMediaMin = Math.min(480, Math.max(5, Number(campos.duracaoMediaMin) || 60));
    salvar();
    return { ...cfg };
  }

  return {
    gerar,
    ultima,
    historico,
    configurar,
    config: () => ({ ...cfg }),
    estado,
    salvar,
  };
}

module.exports = { criarPrevisao };
