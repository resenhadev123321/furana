// Furana — barramento de eventos do núcleo.
// A interface consulta os eventos recentes por HTTP; o SSE não é obrigatório.
'use strict';

const { EventEmitter } = require('events');

function criarBarramento({ limite = 300, aoEmitir } = {}) {
  const emissor = new EventEmitter();
  emissor.setMaxListeners(50);
  const recentes = [];
  let sequencia = 0;

  function emitir(tipo, dados = {}) {
    const evento = {
      seq: ++sequencia,
      tipo,
      em: Date.now(),
      dados,
    };
    recentes.push(evento);
    if (recentes.length > limite) recentes.splice(0, recentes.length - limite);
    try { aoEmitir?.(evento); } catch {}
    try { emissor.emit(tipo, evento); emissor.emit('*', evento); } catch {}
    return evento;
  }

  return {
    emitir,
    on: (tipo, fn) => { emissor.on(tipo, fn); return () => emissor.off(tipo, fn); },
    recentes: (desdeSeq = 0, quantidade = 100) => recentes.filter(e => e.seq > desdeSeq).slice(-quantidade),
    ultimoSeq: () => sequencia,
  };
}

module.exports = { criarBarramento };
