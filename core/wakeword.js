'use strict';
// Palavra de ativação com a openWakeWord (dscripka/openWakeWord).
// A openWakeWord é uma biblioteca Python: este módulo sobe uma ponte
// (tools/openwakeword_bridge.py) que escuta o microfone e devolve uma linha
// JSON por evento. As detecções são repassadas para a interface por SSE.
// Configuração: Configurações → Integrações.

const { spawn, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const MODELOS = [
  { id: 'hey_jarvis', nome: 'Hey Jarvis' },
  { id: 'alexa', nome: 'Alexa' },
  { id: 'hey_mycroft', nome: 'Hey Mycroft' },
  { id: 'hey_marvin', nome: 'Hey Marvin' },
  { id: 'timer', nome: 'Timer' },
  { id: 'weather', nome: 'Weather' },
];

const PADRAO = {
  ativo: false,
  modelos: ['hey_jarvis'],
  limiar: 0.5,
  python: '',
  framework: 'onnx',
  dispositivo: '',
};

const VERIFICAR_SCRIPT = [
  'import json',
  'try:',
  '    import openwakeword, numpy',
  '    print(json.dumps({"ok": True, "versao": str(getattr(openwakeword, "__version__", "") or ""), "numpy": str(getattr(numpy, "__version__", ""))}))',
  'except Exception as e:',
  '    print(json.dumps({"ok": False, "erro": str(e)}))',
].join('\n');

function criarWakeWord({ lerSettings, scriptPath, log = (...a) => console.log(...a) } = {}) {
  const SCRIPT = scriptPath || path.join(__dirname, '..', 'tools', 'openwakeword_bridge.py');
  const clientes = new Set();
  let proc = null;
  let rodando = false;
  let pronto = false;
  let erro = '';
  let stderrTail = '';
  let bufferSaida = '';
  let deteccoes = [];
  let ambiente = null;
  let ambienteEm = 0;
  let parandoDeProposito = false;
  let cfgUsada = null; // configuração com que o processo atual foi iniciado

  const ler = () => (typeof lerSettings === 'function' ? lerSettings() : null) || {};

  function config() {
    const s = ler().wakeword || {};
    const modelos = Array.isArray(s.modelos) ? s.modelos.map(String).filter(Boolean) : [];
    return {
      ativo: Boolean(s.ativo),
      modelos: modelos.length ? modelos : PADRAO.modelos.slice(),
      limiar: Number.isFinite(+s.limiar) ? Math.min(0.95, Math.max(0.05, +s.limiar)) : PADRAO.limiar,
      python: String(s.python || '').trim(),
      framework: String(s.framework || PADRAO.framework),
      dispositivo: s.dispositivo === 0 || s.dispositivo === '0' ? '0' : String(s.dispositivo || '').trim(),
    };
  }

  // Python do projeto (venv com openWakeWord instalada) tem prioridade sobre o do sistema.
  function pythonDoProjeto() {
    const alvo = path.join(__dirname, '..', '.venv-wakeword', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
    try { return fs.existsSync(alvo) ? alvo : ''; } catch { return ''; }
  }
  const binario = cfg => cfg.python || process.env.FURANA_PYTHON || pythonDoProjeto() || (process.platform === 'win32' ? 'python' : 'python3');

  // PortAudio trazido junto com o projeto (quando não há instalação no sistema).
  function caminhoPortaudio() {
    if (process.platform === 'win32') {
      const dll = path.join(__dirname, '..', '.vendor', 'portaudio', 'libportaudio-2.dll');
      return fs.existsSync(dll) ? dll : '';
    }
    const base = path.join(__dirname, '..', '.vendor', 'portaudio', 'usr', 'lib');
    try {
      for (const arq of fs.readdirSync(base)) {
        const dir = path.join(base, arq);
        if (!fs.statSync(dir).isDirectory()) continue;
        for (const nome of ['libportaudio.so.2', 'libportaudio.dylib', 'libportaudio.2.dylib']) {
          const alvo = path.join(dir, nome);
          if (fs.existsSync(alvo)) return alvo;
        }
      }
    } catch {}
    return '';
  }

  function verificar(forcar) {
    const cfg = config();
    const bin = binario(cfg);
    if (!forcar && ambiente && Date.now() - ambienteEm < 20000 && ambiente.python === bin) {
      return Promise.resolve(ambiente);
    }
    return new Promise(resolve => {
      execFile(bin, ['-c', VERIFICAR_SCRIPT], { timeout: 15000, windowsHide: true }, (e, out, err) => {
        const txt = String(out || '').trim();
        let dados;
        if (e) {
          const naoAchou = e.code === 'ENOENT' || /not found|não encontrado|no such file/i.test(String(e.message));
          dados = {
            python: bin,
            ok: false,
            versao: '',
            erro: naoAchou ? `Python não encontrado ("${bin}"). Informe o caminho em Configurações → Integrações.` : (txt || String(err || '').trim() || e.message),
          };
        } else {
          try { dados = JSON.parse(txt.split('\n').pop()); } catch { dados = { ok: false, erro: txt || 'resposta inesperada do Python' }; }
          dados.python = bin;
        }
        ambiente = dados;
        ambienteEm = Date.now();
        resolve(dados);
      });
    });
  }

  function enviar(tipo, dados = {}) {
    const msg = `data: ${JSON.stringify({ tipo, ...dados })}\n\n`;
    for (const res of clientes) { try { res.write(msg); } catch { try { clientes.delete(res); } catch {} } }
  }

  function registrarDeteccao(d) {
    const item = { modelo: String(d.modelo || 'palavra'), score: Number(d.score) || 0, em: Number(d.em) || Date.now() };
    deteccoes = [item, ...deteccoes].slice(0, 30);
    log(`openWakeWord: "${item.modelo}" detectada (${item.score.toFixed(2)}).`);
    enviar('deteccao', item);
  }

  function tratarLinha(linha) {
    const txt = String(linha || '').trim();
    if (!txt || txt[0] !== '{') return;
    let msg;
    try { msg = JSON.parse(txt); } catch { return; }
    if (msg.tipo === 'pronto') {
      pronto = true;
      erro = '';
      const modelos = Array.isArray(msg.modelos) ? msg.modelos : [];
      log('openWakeWord pronta: ' + (modelos.join(', ') || 'modelos padrão') + ` (limiar ${msg.limiar}).`);
      enviar('pronto', { modelos, limiar: msg.limiar });
      return;
    }
    if (msg.tipo === 'deteccao') { registrarDeteccao(msg); return; }
    if (msg.tipo === 'erro') {
      erro = String(msg.erro || 'erro na openWakeWord');
      pronto = false;
      log('openWakeWord: ' + erro);
      enviar('erro', { erro });
      return;
    }
    if (msg.tipo === 'parado') { pronto = false; return; }
  }

  async function iniciar() {
    if (rodando) return estado();
    const cfg = config();
    if (!fs.existsSync(SCRIPT)) throw new Error('Ponte Python da openWakeWord não encontrada em tools/openwakeword_bridge.py.');
    const amb = await verificar();
    if (!amb.ok) {
      erro = amb.erro || 'openWakeWord não instalada.';
      throw new Error(`${erro} Instale com: pip install openwakeword sounddevice`);
    }
    erro = ''; pronto = false; stderrTail = ''; bufferSaida = ''; parandoDeProposito = false;
    const args = [SCRIPT, '--modelos', cfg.modelos.join(','), '--limiar', String(cfg.limiar), '--framework', cfg.framework];
    if (cfg.dispositivo !== '') args.push('--dispositivo', cfg.dispositivo);
    const env = { ...process.env };
    const portaudio = caminhoPortaudio();
    if (portaudio && process.platform !== 'win32') {
      env.FURANA_PORTAUDIO = portaudio;
      env.LD_LIBRARY_PATH = [path.dirname(portaudio), env.LD_LIBRARY_PATH].filter(Boolean).join(':');
    }
    const child = spawn(binario(cfg), args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env });
    proc = child;
    rodando = true;
    cfgUsada = cfg;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      bufferSaida += chunk;
      let i;
      while ((i = bufferSaida.indexOf('\n')) >= 0) {
        const linha = bufferSaida.slice(0, i);
        bufferSaida = bufferSaida.slice(i + 1);
        tratarLinha(linha);
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => {
      stderrTail = (stderrTail + chunk).slice(-2000);
    });
    child.on('error', e => {
      erro = /ENOENT/.test(String(e.code)) ? `Python não encontrado ("${binario(cfg)}").` : e.message;
      log('openWakeWord: ' + erro);
    });
    child.on('exit', (codigo, sinal) => {
      const eraNosso = proc === child;
      if (eraNosso) { proc = null; rodando = false; pronto = false; }
      if (!parandoDeProposito && eraNosso && !erro) {
        erro = stderrTail.trim().split('\n').filter(Boolean).pop() || `A escuta terminou (código ${codigo}${sinal ? ', sinal ' + sinal : ''}).`;
        log('openWakeWord: ' + erro);
      }
      enviar('parado', { erro });
    });
    enviar('estado', { rodando: true });
    return estado();
  }

  function parar() {
    parandoDeProposito = true;
    pronto = false;
    if (proc) {
      try { proc.kill(); } catch {}
      proc = null;
    }
    rodando = false;
    cfgUsada = null;
    enviar('parado', {});
    return { ok: true, rodando: false };
  }

  async function aplicar() {
    const cfg = config();
    if (cfg.ativo) {
      // Mudou modelo/limiar/python com a escuta ligada: reinicia para valer a nova configuração.
      if (rodando && JSON.stringify(cfg) !== JSON.stringify(cfgUsada)) parar();
      if (!rodando) { try { await iniciar(); } catch (e) { log('openWakeWord:', e.message); } }
    } else if (rodando) {
      parar();
    }
    return estado();
  }

  async function estado() {
    const cfg = config();
    const amb = await verificar();
    return {
      ativo: cfg.ativo,
      rodando,
      pronto,
      erro,
      modelos: cfg.modelos,
      limiar: cfg.limiar,
      python: binario(cfg),
      pythonPersonalizado: cfg.python,
      framework: cfg.framework,
      dispositivo: cfg.dispositivo,
      modelosDisponiveis: MODELOS,
      deteccoes,
      ambiente: amb,
    };
  }

  function assinar(res, req) {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write(': conectado\n\n');
    res.write(`data: ${JSON.stringify({ tipo: 'estado', rodando, pronto, erro })}\n\n`);
    clientes.add(res);
    // Não reenvia a última detecção no connect: reconectar não deve acordar a Furana sozinha.
    const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch {} }, 25000);
    const sair = () => { clearInterval(ping); clientes.delete(res); };
    req.on('close', sair);
    res.on('close', sair);
  }

  return { config, verificar, iniciar, parar, aplicar, estado, assinar };
}

module.exports = { criarWakeWord, MODELOS_WAKEWORD: MODELOS };
