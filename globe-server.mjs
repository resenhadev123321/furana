// Servidor do God's Eye View dentro da Furana.
//
// O globo é uma SPA (gods-eye-view/dist) + um conjunto de proxies em
// gods-eye-view/server. O Vite liga esses proxies com `server.middlewares.use`,
// que segue a semântica do Connect: o prefixo da rota é removido de `req.url`
// antes do handler. Aqui reproduzimos esse contrato sem depender do Vite.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SocksProxyAgent } from 'socks-proxy-agent';
import { createRequire } from 'node:module';
const requireGev = createRequire(import.meta.url);
const nodeFetchGev = requireGev('node-fetch');

const AQUI_RAW = path.dirname(fileURLToPath(import.meta.url));
const AQUI = AQUI_RAW.replace(/app\.asar([/\\]|$)/, 'app.asar.unpacked$1');

// Olho de Deus sempre via Tor: roteia todas as requisições upstream pelo SOCKS5.
try {
  const torAgent = new SocksProxyAgent('socks5h://127.0.0.1:9050');
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => nodeFetchGev(input, { ...(init || {}), agent: torAgent });
} catch (e) {
  console.warn('Globo: não consegui forçar Tor:', e?.message || e);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.geojson': 'application/geo+json; charset=utf-8',
  '.geojsonl': 'application/geo+json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.ktx2': 'image/ktx2',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
  '.csv': 'text/csv; charset=utf-8',
  '.topojson': 'application/json; charset=utf-8',
};

/** Pílula de configuração lida de um .env no formato CHAVE=valor. */
function lerEnv(arquivo) {
  try {
    for (const linha of fs.readFileSync(arquivo, 'utf8').split(/\r?\n/)) {
      const m = linha.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && process.env[m[1]] === undefined) {
        process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
      }
    }
  } catch {}
}

/**
 * Pilha mínima compatível com `connect` (`use(rota, fn)`), que é o contrato que
 * os plugins do God's Eye View esperam do Vite.
 */
function criarPilha() {
  const camadas = [];
  const pilha = {
    camadas,
    use(rota, fn) {
      if (typeof rota === 'function') {
        fn = rota;
        rota = '/';
      }
      if (typeof fn !== 'function') throw new TypeError('middleware inválido');
      let prefixo = String(rota || '/');
      if (prefixo.length > 1 && prefixo.endsWith('/')) prefixo = prefixo.slice(0, -1);
      if (!prefixo.startsWith('/')) prefixo = '/' + prefixo;
      camadas.push({ prefixo, fn });
    },
    handle(req, res, fim) {
      let indice = 0;
      let erroAtual = null;

      const restaurar = () => {
        if (req.__gevUrlOriginal !== undefined) {
          req.url = req.__gevUrlOriginal;
          delete req.__gevUrlOriginal;
        }
      };

      const proximo = (erro) => {
        // O Connect restaura a URL original ao avançar de camada.
        restaurar();
        if (erro) erroAtual = erro;
        while (indice < camadas.length) {
          const { prefixo, fn } = camadas[indice++];
          const bruto = req.url || '/';
          const caminho = bruto.split('?')[0] || '/';
          if (prefixo !== '/') {
            if (!(caminho === prefixo || caminho.startsWith(prefixo + '/'))) continue;
          }
          const aridade = fn.length;
          if (erroAtual && aridade !== 4) continue;
          if (!erroAtual && aridade === 4) continue;

          if (prefixo !== '/') {
            const resto = bruto.slice(prefixo.length);
            req.__gevUrlOriginal = bruto;
            req.url = resto.startsWith('/') ? resto : '/' + resto;
          }

          let chamou = false;
          const avancar = (e) => {
            if (chamou) return;
            chamou = true;
            proximo(e);
          };
          try {
            const retorno = erroAtual ? fn(erroAtual, req, res, avancar) : fn(req, res, avancar);
            if (retorno && typeof retorno.then === 'function') {
              retorno.catch((e) => avancar(e));
            }
          } catch (e) {
            avancar(e);
          }
          return;
        }
        restaurar();
        if (fim) fim(erroAtual);
      };

      proximo(null);
    },
  };
  return pilha;
}

function responderJson(res, codigo, objeto) {
  if (res.headersSent) return;
  res.writeHead(codigo, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(objeto));
}

/** Cria o manipulador que serve o build estático do globo (com fallback da SPA). */
function criarEstatico(raiz) {
  const index = path.join(raiz, 'index.html');
  return function estatico(req, res, next) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return responderJson(res, 405, { error: 'Method Not Allowed' });
    }
    let caminho;
    try {
      caminho = decodeURIComponent((req.url || '/').split('?')[0]);
    } catch {
      return responderJson(res, 400, { error: 'URL inválida' });
    }
    if (caminho === '/' || caminho === '') caminho = '/index.html';
    const relativo = caminho.replace(/^\/+/, '');
    let arquivo = path.resolve(raiz, relativo);
    if (arquivo !== raiz && !arquivo.startsWith(raiz + path.sep)) {
      return responderJson(res, 403, { error: 'acesso negado' });
    }
    let existe = false;
    try {
      existe = fs.statSync(arquivo).isFile();
    } catch {}
    if (!existe) {
      // Endereços com extensão não devem virar HTML: são arquivos ausentes.
      if (path.extname(caminho)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('não encontrado');
      }
      arquivo = index;
      try {
        if (!fs.statSync(arquivo).isFile()) throw new Error('sem index');
      } catch {
        return responderJson(res, 404, { error: 'build do globo não encontrado' });
      }
    }
    const ext = path.extname(arquivo).toLowerCase();
    const tipo = MIME[ext] || 'application/octet-stream';
    const total = fs.statSync(arquivo).size;
    const cabecalhos = {
      'Content-Type': tipo,
      'Accept-Ranges': 'bytes',
      'Cache-Control': /(^|\/)assets\//.test(caminho)
        ? 'public, max-age=31536000, immutable'
        : 'public, max-age=3600',
    };
    const faixa = req.headers.range;
    if (faixa && total) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(String(faixa).trim());
      if (m && (m[1] || m[2])) {
        let inicio = m[1] ? Number(m[1]) : total - Number(m[2]);
        let fim = m[1] && m[2] ? Number(m[2]) : total - 1;
        if (!m[1] && m[2]) {
          inicio = Math.max(0, total - Number(m[2]));
          fim = total - 1;
        }
        inicio = Math.max(0, inicio);
        fim = Math.min(fim, total - 1);
        if (inicio > fim) {
          res.writeHead(416, { 'Content-Range': `bytes */${total}` });
          return res.end();
        }
        res.writeHead(206, {
          ...cabecalhos,
          'Content-Range': `bytes ${inicio}-${fim}/${total}`,
          'Content-Length': fim - inicio + 1,
        });
        if (req.method === 'HEAD') return res.end();
        return fs.createReadStream(arquivo, { start: inicio, end: fim }).pipe(res);
      }
    }
    res.writeHead(200, { ...cabecalhos, 'Content-Length': total });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(arquivo).pipe(res);
  };
}

/**
 * Sobe o servidor do globo com as APIs reais do God's Eye View.
 *
 * @param {object} [opcoes]
 * @param {number} [opcoes.port] porta local (padrão 4173)
 * @param {string} [opcoes.globeDir] build estático (padrão `globe/`)
 * @param {string} [opcoes.gevDir] raiz do gods-eye-view (padrão `gods-eye-view/`)
 * @param {string} [opcoes.cacheDir] pasta de cache dos provedores
 * @param {(msg: string) => void} [opcoes.log]
 * @returns {Promise<{ server: import('node:http').Server, port: number, fechar: () => Promise<void> }>}
 */
export async function iniciarGlobo({
  port = +process.env.FURANA_GLOBE_PORT || 4173,
  globeDir = path.join(AQUI, 'globe'),
  gevDir = path.join(AQUI, 'gods-eye-view'),
  cacheDir = path.join(AQUI, '.gev-cache'),
  log = (...args) => console.log(...args),
} = {}) {
  if (!fs.existsSync(path.join(globeDir, 'index.html'))) {
    throw new Error(`build do globo não encontrado em ${globeDir}`);
  }
  lerEnv(path.join(process.env.FURANA_ENV_DIR || AQUI, '.env'));
  lerEnv(path.join(gevDir, '.env'));

  // Herda chaves de IA configuradas na interface da Furana (data/settings.json)
  try {
    const dataBase = process.env.FURANA_DATA ? path.dirname(process.env.FURANA_DATA) : path.join(AQUI_RAW, 'data');
    const st = JSON.parse(fs.readFileSync(path.join(dataBase, 'settings.json'), 'utf8'));
    if (st?.gemini && !process.env.GEMINI_API_KEY) process.env.GEMINI_API_KEY = String(st.gemini).trim();
    if (st?.openai && !process.env.OPENAI_API_KEY) process.env.OPENAI_API_KEY = String(st.openai).trim();
  } catch {}

  // APIs públicas/keyless pré-configuradas para o Olho de Deus funcionar 100% pronto fora da caixa
  // (qualquer variável preenchida pelo usuário no .env continua tendo prioridade).
  const DEFAULTS_GEV = {
    OPENSKY_AUTH_MODE: 'anon',
    OVERPASS_UPSTREAMS: 'https://overpass-api.de/api/interpreter,https://overpass.kumi.systems/api/interpreter',
    PHOTON_URL: 'https://photon.komoot.io/api',
    NOMINATIM_URL: 'https://nominatim.openstreetmap.org/search',
    NOMINATIM_DAILY_CAP: '120',
    VITE_AIS_LIVE_API_URL: '/api/vessels',
    RADIO_PRIORITY_COUNTRIES: 'BR,US,GB,JP,DE,FR',
    CCTV_TFL_ENABLED: '1',
    CCTV_CALTRANS_DISTRICTS: '4,7,11,3',
    CCTV_FINTRAFFIC_ENABLED: '1',
    CCTV_DRIVEBC_ENABLED: '1',
    CCTV_TXDOT_ENABLED: '1',
    CCTV_TALLINN_ENABLED: '1',
    CCTV_TARKTEE_ENABLED: '1',
    CCTV_WARENDORF_ENABLED: '1',
    CCTV_NSW_ENABLED: '1',
    CCTV_CALGARY_ENABLED: '1',
    CCTV_CATALONIA_ENABLED: '1',
    CCTV_ICELAND_ENABLED: '1',
    CCTV_HK_ENABLED: '1',
    CCTV_KINGCOUNTY_ENABLED: '1',
    CCTV_WSDOT_ENABLED: '1',
    CCTV_VEGVESEN_ENABLED: '1',
    CCTV_TORONTO_ENABLED: '1',
    CCTV_TAIWAN_ENABLED: '1',
    CCTV_A22_ENABLED: '1',
    CCTV_QUEBEC_ENABLED: '1',
    CCTV_WORLD_CAMERAS_ENABLED: '1',
  };
  for (const [k, v] of Object.entries(DEFAULTS_GEV)) {
    if (!process.env[k]) process.env[k] = v;
  }

  fs.mkdirSync(cacheDir, { recursive: true });

  const pilha = criarPilha();
  const servidorHttp = http.createServer((req, res) => {
    const inicio = Date.now();
    res.on('finish', () => {
      if (!String(req.url || '').startsWith('/api/')) return;
      if (res.statusCode < 400) return;
      if (res.statusCode === 404 && String(req.url || '').startsWith('/api/setup/')) return;
      log(`Globo API ${res.statusCode} ${req.method} ${req.url} (${Date.now() - inicio} ms)`);
    });
    pilha.handle(req, res, (erro) => {
      if (erro) {
        if (!res.headersSent) {
          const codigo = Number.isInteger(erro?.status) ? erro.status : 500;
          responderJson(res, codigo, { error: erro?.message || 'erro no servidor do globo' });
        } else {
          try { res.destroy(); } catch {}
        }
        log('⚠ Globo:', erro?.stack || erro);
      }
    });
  });
  servidorHttp.headersTimeout = 0;
  servidorHttp.requestTimeout = 0;
  servidorHttp.keepAliveTimeout = 0;

  const fake = { middlewares: pilha, httpServer: servidorHttp, ws: null, config: {} };

  // Os provedores resolvem caches relativos com process.cwd(); apontamos para
  // uma pasta gravável durante a montagem e restauramos depois.
  const cwdOriginal = process.cwd();
  let plugins;
  try {
    process.chdir(cacheDir);
    const modulo = (rel) => pathToFileURL(path.join(gevDir, rel)).href;
    const { localProviderPlugins } = await import(modulo('server/providers/local.js'));
    const { apiNotFoundPlugin } = await import(modulo('server/standalone/api-not-found.js'));
    const { googleTokenUnavailablePlugin } = await import(modulo('server/standalone/google-token-unavailable.js'));
    let tools = {};
    try {
      const vt = await import(modulo('server/standalone/voiceTools.js'));
      tools = vt.standaloneVoiceTools();
    } catch (e) {
      log('⚠ Globo: voice tools indisponíveis:', e?.message || e);
    }
    plugins = [
      ...localProviderPlugins({ realtime: { tools }, gemini: { tools } }).filter((p) => p && p.name !== 'gev-key-setup'),
      googleTokenUnavailablePlugin(),
    ];
  } finally {
    process.chdir(cwdOriginal);
  }

  let montados = 0;
  for (const plugin of plugins) {
    if (!plugin) continue;
    // O painel de chaves grava no checkout do GEV e reinicia o Vite: não se
    // aplica ao app empacotado.
    if (plugin.name === 'gev-key-setup' || plugin.name === 'gev-key-setup-hardening') continue;
    try {
      if (typeof plugin.configurePreviewServer === 'function') {
        plugin.configurePreviewServer(fake);
        montados++;
      } else if (typeof plugin.configureServer === 'function') {
        plugin.configureServer(fake);
        montados++;
      }
    } catch (e) {
      log(`⚠ Globo: plugin "${plugin.name || '?'}" não montou:`, e?.message || e);
    }
  }


  try {
    const mod = await import(pathToFileURL(path.join(gevDir, 'server/standalone/key-setup.js')).href);
    const plugin = mod.keySetupEndpoint({ sourceRoot: path.resolve(process.env.FURANA_ENV_DIR || AQUI) });
    fake.restart = async () => {};
    plugin.configureServer(fake);
    montados++;
  } catch (e) {
    log('⚠ Globo: key setup não montou:', e?.message || e);
  }

  // Captura requisições de API que nenhum provedor atendeu (antes do fallback estático).
  try {
    const { apiNotFoundPlugin } = await import(pathToFileURL(path.join(gevDir, 'server/standalone/api-not-found.js')).href);
    apiNotFoundPlugin().configureServer(fake);
  } catch (e) {
    log('⚠ Globo: api-not-found não montou:', e?.message || e);
  }

  pilha.use((req, res, next) => {
    if (String(req.url || '').split('?')[0] === '/__gev_debug') {
      responderJson(res, 200, { prefixes: pilha.camadas.map((c) => c.prefixo) });
      return;
    }
    next();
  });

  pilha.use(criarEstatico(globeDir));
  await new Promise((ok, falha) => {
    const aoFalhar = (e) => {
      servidorHttp.off('error', aoFalhar);
      falha(e);
    };
    servidorHttp.once('error', aoFalhar);
    servidorHttp.listen(port, '127.0.0.1', () => {
      servidorHttp.off('error', aoFalhar);
      ok();
    });
  });

  log(`Globo (God's Eye View) em http://localhost:${port} — ${montados} APIs`);

  return {
    server: servidorHttp,
    port,
    fechar: () => new Promise((ok) => servidorHttp.close(() => ok())),
  };
}

// Execução direta (para testar fora do Electron): `node globe-server.mjs`.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  iniciarGlobo().catch((e) => {
    console.error('⚠ Globo não subiu:', e);
    process.exit(1);
  });
}
