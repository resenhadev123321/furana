'use strict';
/* Furana — Picovoice Porcupine: detecção de palavra de ativação customizada (ex.: "Furana").
   Suporta treino de palavra customizada via Picovoice Console / API (train_wake_word_from_phrase).
   Requer uma Access Key gratuita de https://console.picovoice.ai/ */
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const DATA_BASE = process.env.FURANA_DATA ? path.dirname(process.env.FURANA_DATA) : path.join(__dirname, '..', 'data');
const MODELO_DIR = path.join(DATA_BASE, 'porcupine');
const PYTHON = process.platform === 'win32' ? 'python' : 'python3';

function pythonDoProjeto() {
  const alvo = path.join(__dirname, '..', '.venv-wakeword', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  try { return fs.existsSync(alvo) ? alvo : ''; } catch { return ''; }
}
function bin() { return pythonDoProjeto() || PYTHON; }

function config(salvo = {}) {
  const s = salvo || {};
  return {
    ativo: Boolean(s.ativo),
    accessKey: String(s.accessKey || process.env.PICOVOICE_ACCESS_KEY || '').trim(),
    phrase: String(s.phrase || 'Furana').trim() || 'Furana',
    sensitivities: Number(s.sensitivities) > 0 ? Math.min(1, Math.max(0, Number(s.sensitivities))) : 0.5,
    modelo: s.modelo || '',
  };
}

async function verificar(salvo) {
  const c = config(salvo);
  if (!c.accessKey) return { ok: false, erro: 'Access Key do Picovoice não configurada. Crie uma em https://console.picovoice.ai/' };
  try {
    const out = await new Promise((ok) => {
      execFile(bin(), ['-c', 'import pvporcupine; print("ok")'], { timeout: 15000 }, (e, stdout, stderr) => {
        ok({ ok: !e, versao: String(stdout || '').trim(), erro: e ? (stderr || e.message) : '' });
      });
    });
    return Object.assign({ python: bin() }, out);
  } catch (e) {
    return { ok: false, erro: e?.message || String(e) };
  }
}

async function treinar(salvo) {
  const c = config(salvo);
  if (!c.accessKey) return { ok: false, erro: 'Access Key do Picovoice não configurada.' };
  fs.mkdirSync(MODELO_DIR, { recursive: true });
  const saida = path.join(MODELO_DIR, 'furana.ppn');
  try {
    const out = await new Promise((ok) => {
      const script = [
        'import pvporcupine, json, sys',
        'access_key = sys.argv[1]',
        'output_path = sys.argv[2]',
        'phrase = sys.argv[3]',
        'try:',
        '    pvporcupine.train_wake_word_from_phrase(access_key=access_key, output_path=output_path, language="pt", phrase=phrase)',
        '    print(json.dumps({"ok": True, "modelo": output_path}))',
        'except Exception as e:',
        '    print(json.dumps({"ok": False, "erro": str(e)}))',
      ].join('\n');
      execFile(bin(), ['-c', script, c.accessKey, saida, c.phrase], { timeout: 120000 }, (e, stdout, stderr) => {
        let dados = {};
        try { dados = JSON.parse(String(stdout || '').trim().split('\n').pop()); } catch {}
        ok(Object.assign({ ok: !e && dados.ok, stdout, stderr, erro: e ? (e.message || String(e)) : (dados.erro || '') }, dados));
      });
    });
    if (out.ok) {
      c.modelo = saida;
    }
    return out;
  } catch (e) {
    return { ok: false, erro: e?.message || String(e) };
  }
}

async function detectar(salvo, duracao = 5) {
  const c = config(salvo);
  if (!c.accessKey) return { ok: false, erro: 'Access Key do Picovoice não configurada.' };
  if (!c.modelo || !fs.existsSync(c.modelo)) {
    const t = await treinar(salvo);
    if (!t.ok) return t;
    c.modelo = t.modelo;
  }
  try {
    const out = await new Promise((ok) => {
      const script = [
        'import pvporcupine, struct, pyaudio, json, sys, time',
        'access_key = sys.argv[1]',
        'model_path = sys.argv[2]',
        'duracao = float(sys.argv[3])',
        'try:',
        '    porcupine = pvporcupine.create(access_key=access_key, keyword_paths=[model_path], sensitivities=[0.5])',
        '    pa = pyaudio.PyAudio()',
        '    stream = pa.open(rate=porcupine.sample_rate, channels=1, format=pyaudio.paInt16, input=True, frames_per_buffer=porcupine.frame_length)',
        '    detectado = False',
        '    inicio = time.time()',
        '    while time.time() - inicio < duracao:',
        '        pcm = stream.read(porcupine.frame_length, exception_on_overflow=False)',
        '        pcm = struct.unpack_from("h" * porcupine.frame_length, pcm)',
        '        if porcupine.process(pcm) >= 0:',
        '            detectado = True',
        '            break',
        '    stream.close(); pa.terminate(); porcupine.delete()',
        '    print(json.dumps({"ok": True, "detectado": detectado}))',
        'except Exception as e:',
        '    print(json.dumps({"ok": False, "erro": str(e)}))',
      ].join('\n');
      execFile(bin(), ['-c', script, c.accessKey, c.modelo, String(duracao)], { timeout: (duracao + 5) * 1000, maxBuffer: 1024 * 1024 }, (e, stdout, stderr) => {
        let dados = {};
        try { dados = JSON.parse(String(stdout || '').trim().split('\n').pop()); } catch {}
        ok(Object.assign({ ok: !e && dados.ok, stdout, stderr, erro: e ? (e.message || String(e)) : (dados.erro || '') }, dados));
      });
    });
    return out;
  } catch (e) {
    return { ok: false, erro: e?.message || String(e) };
  }
}

module.exports = { config, verificar, treinar, detectar, MODELO_DIR };
