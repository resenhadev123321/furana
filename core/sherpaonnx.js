'use strict';
/* Furana — sherpa-onnx: reconhecimento de fala offline e detecção de palavra de ativação.
   (https://github.com/k2-fsa/sherpa-onnx). Requer os arquivos de modelo (tokens, encoder,
   decoder, joiner) baixados do catálogo do sherpa-onnx. */
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

function pythonDoProjeto() {
  const alvo = path.join(__dirname, '..', '.venv-wakeword', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  try { return fs.existsSync(alvo) ? alvo : ''; } catch { return ''; }
}
function bin() {
  // sherpa_onnx foi instalado no python do sistema; tenta primeiro o venv (para sounddevice/portaudio),
  // depois o python3 do sistema.
  const venv = pythonDoProjeto();
  if (venv) {
    try {
      require('child_process').execFileSync(venv, ['-c', 'import sherpa_onnx'], { stdio: 'ignore', timeout: 5000 });
      return venv;
    } catch {}
  }
  return process.platform === 'win32' ? 'python' : 'python3';
}

function config(salvo = {}) {
  const s = salvo || {};
  return {
    ativo: Boolean(s.ativo),
    modeloDir: String(s.modeloDir || '').trim(),
    keywords: String(s.keywords || 'furana').trim() || 'furana',
    numThreads: Number(s.numThreads) > 0 ? Math.min(8, Math.round(Number(s.numThreads))) : 2,
    threshold: Number(s.threshold) > 0 ? Math.min(1, Math.max(0.05, Number(s.threshold))) : 0.25,
  };
}

async function verificar(salvo) {
  const c = config(salvo);
  try {
    const out = await new Promise((ok) => {
      execFile(bin(), ['-c', 'import sherpa_onnx; print("ok")'], { timeout: 15000 }, (e, stdout, stderr) => {
        ok({ ok: !e, versao: String(stdout || '').trim(), erro: e ? (stderr || e.message) : '' });
      });
    });
    // verifica se os arquivos de modelo existem
    const dir = c.modeloDir;
    const arquivos = ['tokens.txt'];
    const modelosOk = dir && fs.existsSync(dir) && arquivos.some(f => fs.existsSync(path.join(dir, f)));
    return Object.assign({ python: bin(), modeloDir: dir, modelosOk, keywords: c.keywords }, out);
  } catch (e) {
    return { ok: false, erro: e?.message || String(e) };
  }
}

async function detectar(salvo, duracao = 5) {
  const c = config(salvo);
  if (!c.modeloDir || !fs.existsSync(c.modeloDir)) {
    return { ok: false, erro: 'Diretório de modelos do sherpa-onnx não configurado. Baixe os modelos em https://github.com/k2-fsa/sherpa-onnx/releases' };
  }
  // Procura os arquivos de modelo
  const dir = c.modeloDir;
  const files = fs.readdirSync(dir);
  const tokens = files.find(f => f === 'tokens.txt');
  const encoder = files.find(f => /encoder.*\.onnx$/i.test(f));
  const decoder = files.find(f => /decoder.*\.onnx$/i.test(f));
  const joiner = files.find(f => /joiner.*\.onnx$/i.test(f));
  if (!tokens || !encoder || !decoder || !joiner) {
    return { ok: false, erro: 'Arquivos de modelo incompletos em ' + dir + '. Necessários: tokens.txt, encoder*.onnx, decoder*.onnx, joiner*.onnx' };
  }
  // Cria o keywords_file temporário
  const kwFile = path.join(dir, 'keywords.txt');
  fs.writeFileSync(kwFile, c.keywords + '\n');
  try {
    const out = await new Promise((ok) => {
      const script = [
        'import sherpa_onnx, numpy as np, json, sys, time, sounddevice as sd',
        'tokens, encoder, decoder, joiner, kwfile = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5]',
        'duracao = float(sys.argv[6])',
        'threshold = float(sys.argv[7])',
        'try:',
        '    kws = sherpa_onnx.KeywordSpotter(tokens=tokens, encoder=encoder, decoder=decoder, joiner=joiner, keywords_file=kwfile, keywords_threshold=threshold, num_threads=2, provider="cpu")',
        '    stream = kws.create_stream()',
        '    sd_stream = sd.InputStream(samplerate=kws.sample_rate, channels=1, dtype="float32", blocksize=kws.feature_dim*10)',
        '    sd_stream.start()',
        '    detectado = False',
        '    inicio = time.time()',
        '    buf = []',
        '    while time.time() - inicio < duracao:',
        '        data = sd_stream.read(kws.feature_dim*10)[0]',
        '        stream.accept_waveform(kws.sample_rate, data.flatten().tolist())',
        '        while kws.is_ready(stream):',
        '            kws.decode_stream(stream)',
        '            r = kws.get_result(stream)',
        '            if r.strip():',
        '                detectado = True',
        '                break',
        '        if detectado: break',
        '    sd_stream.stop(); sd_stream.close()',
        '    print(json.dumps({"ok": True, "detectado": detectado}))',
        'except Exception as e:',
        '    print(json.dumps({"ok": False, "erro": str(e)}))',
      ].join('\n');
      const dur = Math.min(15, duracao);
      execFile(bin(), ['-c', script, path.join(dir, tokens), path.join(dir, encoder), path.join(dir, decoder), path.join(dir, joiner), kwFile, String(dur), String(c.threshold)], { timeout: (dur + 10) * 1000, maxBuffer: 1024 * 1024 }, (e, stdout, stderr) => {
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

module.exports = { config, verificar, detectar };
