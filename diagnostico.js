// Furana — diagnóstico da conexão com o OpenCode. Rode: diagnostico.bat  (ou: node diagnostico.js)
// Testa, em ordem: o programa existe? roda? carrega o agente "furana"? sobe? responde a uma mensagem de teste?
// Não imprime chaves nem senhas.
const fs = require('fs'), path = require('path'), os = require('os'), net = require('net'), { spawn, spawnSync } = require('child_process');

const WIN = process.platform === 'win32', DIR = __dirname;
const ok = t => console.log('  [OK]    ' + t), bad = t => console.log('  [FALHA] ' + t), info = t => console.log('          ' + t);
const titulo = t => console.log('\n== ' + t);
const dorme = ms => new Promise(r => setTimeout(r, ms));
const fim = (s, n = 600) => String(s || '').replace(/\x1b\[[0-9;]*m/g, '').trim().slice(-n);

try { for (const l of fs.readFileSync(path.join(DIR, '.env'), 'utf8').split(/\r?\n/)) { const m = l.match(/^\s*(OPENCODE_[A-Za-z_]+|FURANA_[A-Za-z_]+|ELEVENLABS_[A-Za-z_0-9]+)\s*=\s*(.*?)\s*$/); if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2]; } } catch {}

const { acharOpenCode: achar, PATH_TODO } = require('./achar-opencode'); // a MESMA busca que o app usa
// roda o programa (com shell se for .cmd) e devolve { code, out }
function rodar(bin, args, ms) {
  const cmd = /\.(cmd|bat)$/i.test(bin);
  const r = cmd ? spawnSync(`"${bin}" ${args.join(' ')}`, { cwd: DIR, shell: true, encoding: 'utf8', timeout: ms, windowsHide: true })
    : spawnSync(bin, args, { cwd: DIR, encoding: 'utf8', timeout: ms, windowsHide: true });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') + (r.error ? '\n' + r.error.message : '') };
}
const portaLivre = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const AUTH = process.env.OPENCODE_SERVER_PASSWORD ? { authorization: 'Basic ' + Buffer.from(`${process.env.OPENCODE_SERVER_USERNAME || 'opencode'}:${process.env.OPENCODE_SERVER_PASSWORD}`).toString('base64') } : {};

(async () => {
  console.log('Diagnóstico da Furana —', new Date().toLocaleString());
  titulo('1. Ambiente');
  info(`Sistema: ${process.platform} ${os.release()} | Node ${process.version}`);
  info(`Pasta da Furana: ${DIR}`);
  info(`OPENCODE_URL=${process.env.OPENCODE_URL || '(padrão http://127.0.0.1:4096)'} | OPENCODE_BIN=${process.env.OPENCODE_BIN || '(não definido)'} | senha definida: ${!!process.env.OPENCODE_SERVER_PASSWORD}`);
  const nv = +process.versions.node.split('.')[0]; nv >= 18 ? ok('Node 18+') : bad('Node muito antigo: precisa de 18 ou mais.');

  titulo('2. ElevenLabs (voz): rede e cada chave');
  const { testarElevenLabs, formatar } = require('./xi-teste');
  const chaves = [process.env.ELEVENLABS_API_KEY, ...Array.from({ length: 19 }, (_, i) => process.env['ELEVENLABS_API_KEY_' + (i + 2)]), ...String(process.env.ELEVENLABS_API_KEYS || '').split(',')]
    .map(k => String(k || '').trim()).filter((k, i, a) => k && !/^cole_/i.test(k) && a.indexOf(k) === i);
  info(`${chaves.length} chave(s) no .env. Cada chave gasta 2 caracteres no teste de fala.`);
  const xi = await testarElevenLabs(chaves, process.env.ELEVENLABS_URL || 'https://api.elevenlabs.io');
  formatar(xi).split('\n').forEach(l => console.log('  ' + l));
  xi.chaves.some(c => /^OK/.test(c.fala)) ? ok('Pelo menos uma chave consegue falar.') : bad('Nenhuma chave conseguiu falar (veja acima).');

  titulo('3. O programa "opencode" existe?');
  const bin = achar();
  if (!bin) {
    bad('NÃO ENCONTRADO no PATH nem nas pastas usuais.');
    info('Se você só tem o app de janela do OpenCode, instale também a linha de comando:  npm i -g opencode-ai');
    info('Se já instalou, descubra o caminho com  where opencode  e ponha no .env:  OPENCODE_BIN=C:\\caminho\\opencode.cmd');
    info('PATH que o app enxerga: ' + PATH_TODO().join(' | ').slice(0, 900));
    info('Também varri as pastas de programas (AppData, Program Files…) sem achar nenhum arquivo opencode.');
    return console.log('\nParei aqui: sem o programa, nada abaixo pode ser testado.');
  }
  ok('Encontrado: ' + bin);

  titulo('4. Ele executa?');
  const v = rodar(bin, ['--version'], 30000);
  v.code === 0 ? ok('Versão: ' + fim(v.out, 80)) : bad(`Saiu com código ${v.code}. Saída: ${fim(v.out)}`);

  titulo('5. Ele aceita o opencode.json e carrega o agente "furana"?');
  const a = rodar(bin, ['agent', 'list'], 90000);
  if (a.code !== 0) bad(`"opencode agent list" falhou (código ${a.code}). Saída: ${fim(a.out)}`);
  else /furana/i.test(a.out) ? ok('Agente "furana" carregado.') : bad('O OpenCode abriu, mas não listou o agente "furana". Saída: ' + fim(a.out));

  titulo('6. Sobe como servidor e responde?');
  const port = await portaLivre(), base = `http://127.0.0.1:${port}`;
  let saida = '', proc;
  const args = ['serve', '--port', String(port), '--hostname', '127.0.0.1'], opt = { cwd: DIR, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, OPENCODE_ENABLE_EXA: '1' } };
  proc = /\.(cmd|bat)$/i.test(bin) ? spawn(`"${bin}" ${args.join(' ')}`, { ...opt, shell: true }) : spawn(bin, args, opt);
  let morreu = null; proc.stdout.on('data', d => saida += d); proc.stderr.on('data', d => saida += d);
  proc.on('error', e => morreu = e.message); proc.on('exit', c => morreu = morreu || `encerrou (código ${c})`);
  const parar = () => { try { WIN ? spawnSync('taskkill', ['/pid', String(proc.pid), '/T', '/F']) : proc.kill(); } catch {} };
  const t0 = Date.now(); let saudavel = false;
  for (let i = 0; i < 120 && !morreu; i++) {
    try { const r = await fetch(base + '/global/health', { headers: AUTH, signal: AbortSignal.timeout(3000) }); if (r.ok) { saudavel = true; break; } } catch {}
    await dorme(500);
  }
  if (!saudavel) { bad(morreu ? `O OpenCode ${morreu}. Ele disse: ${fim(saida)}` : `Não respondeu em 60 s. Ele disse: ${fim(saida)}`); parar(); return; }
  ok(`Respondeu em ${((Date.now() - t0) / 1000).toFixed(1)} s (${base}).`);

  titulo('7. Responde a uma mensagem de teste? (usa um pouquinho do modelo grátis)');
  try {
    const q = p => '?directory=' + encodeURIComponent(DIR);
    const cfg = JSON.parse(fs.readFileSync(path.join(DIR, 'opencode.json'), 'utf8')), [prov, ...m] = String(process.env.FURANA_MODEL ?? cfg.model ?? '').split('/');
    const s = await (await fetch(base + '/session' + q(), { method: 'POST', headers: { 'content-type': 'application/json', ...AUTH }, body: JSON.stringify({ title: 'diagnostico' }) })).json();
    if (!s.id) throw new Error('não criou a sessão: ' + JSON.stringify(s).slice(0, 300));
    ok('Sessão criada.');
    const t1 = Date.now();
    const r = await fetch(`${base}/session/${s.id}/message${q()}`, { method: 'POST', headers: { 'content-type': 'application/json', ...AUTH }, signal: AbortSignal.timeout(120000),
      body: JSON.stringify({ agent: 'furana', ...(prov && { model: { providerID: prov, modelID: m.join('/') } }), parts: [{ type: 'text', text: 'Responda só com a palavra: pronto' }] }) });
    const j = await r.json().catch(() => ({}));
    const erro = j?.info?.error ? (j.info.error.data?.message || j.info.error.name) : !r.ok ? `HTTP ${r.status} ${JSON.stringify(j).slice(0, 300)}` : '';
    const txt = (j.parts || []).filter(p => p.type === 'text').map(p => p.text).join(' ').trim();
    erro ? bad('O modelo devolveu erro: ' + erro) : ok(`Resposta em ${((Date.now() - t1) / 1000).toFixed(1)} s: "${txt.slice(0, 120)}"`);
    info(`Modelo usado: ${j?.info?.providerID || prov}/${j?.info?.modelID || m.join('/')}`);
  } catch (e) { bad('Falha na mensagem de teste: ' + e.message); }
  parar();
  console.log('\nFim. Se tudo acima está [OK] e a Furana ainda não conecta, o problema é na janela do app (veja a barra de avisos).');
})().catch(e => { console.log('Erro no diagnóstico:', e); process.exit(1); });
