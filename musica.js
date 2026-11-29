// Furana — Controle universal e nativo de músicas/Spotify sem necessidade de API externa
// Usa DBus / MPRIS2 nativo do Linux, chamadas diretas ao app Spotify (flatpak ou nativo),
// controle de volume do sistema (amixer) e fallback de busca musical.
'use strict';

const { exec, spawn } = require('child_process');
const https = require('https');
const http = require('http');

// Configuração do ambiente para DBus do usuário no Linux
function getDbusEnv() {
  const uid = typeof process.getuid === 'function' ? process.getuid() : 1000;
  return {
    ...process.env,
    DISPLAY: process.env.DISPLAY || ':0',
    DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS || `unix:path=/run/user/${uid}/bus`
  };
}

function execCmd(cmd) {
  return new Promise((resolve, reject) => {
    exec(cmd, { env: getDbusEnv(), timeout: 6000 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(stderr || err.message));
      resolve(stdout.trim());
    });
  });
}

// Garante que o Spotify esteja aberto
async function garantirSpotifyAberto() {
  try {
    const nomes = await execCmd(`dbus-send --session --dest=org.freedesktop.DBus --type=method_call --print-reply /org/freedesktop/DBus org.freedesktop.DBus.ListNames`);
    if (nomes.includes('org.mpris.MediaPlayer2.spotify')) {
      return true;
    }
  } catch {}

  // Tenta iniciar via flatpak ou comando nativo em background
  try {
    spawn('flatpak', ['run', 'com.spotify.Client'], {
      detached: true,
      stdio: 'ignore',
      env: getDbusEnv()
    }).unref();
  } catch {
    try {
      spawn('spotify', [], {
        detached: true,
        stdio: 'ignore',
        env: getDbusEnv()
      }).unref();
    } catch {}
  }

  // Aguarda 1.5s para o bus conectar
  await new Promise(r => setTimeout(r, 1500));
  return true;
}

// Parse de propriedades do DBus (Metadata / PlaybackStatus)
function parseMetadata(str) {
  const meta = {
    titulo: '',
    artista: '',
    album: '',
    artUrl: '',
    url: '',
    trackId: '',
    duracaoMs: 0
  };

  const getMatch = (key, re) => {
    const m = str.match(re);
    return m ? m[1].trim() : '';
  };

  meta.titulo = getMatch('title', /string "xesam:title"\s+variant\s+string "([^"]*)"/);
  meta.album = getMatch('album', /string "xesam:album"\s+variant\s+string "([^"]*)"/);
  meta.artUrl = getMatch('artUrl', /string "mpris:artUrl"\s+variant\s+string "([^"]*)"/);
  meta.url = getMatch('url', /string "xesam:url"\s+variant\s+string "([^"]*)"/);
  meta.trackId = getMatch('trackid', /string "mpris:trackid"\s+variant\s+string "([^"]*)"/);

  // Artista (pode ser array)
  const artistBlock = str.match(/string "xesam:artist"\s+variant\s+array \[\s+string "([^"]*)"/);
  if (artistBlock) {
    meta.artista = artistBlock[1];
  } else {
    const albumArtist = str.match(/string "xesam:albumArtist"\s+variant\s+array \[\s+string "([^"]*)"/);
    if (albumArtist) meta.artista = albumArtist[1];
  }

  // Duração em microsegundos
  const lenMatch = str.match(/string "mpris:length"\s+variant\s+uint64 (\d+)/);
  if (lenMatch) {
    meta.duracaoMs = Math.round(parseInt(lenMatch[1], 10) / 1000);
  }

  return meta;
}

// Buscar faixas públicas de catálogo (sem precisar de login nem token)
async function buscarCatalogo(termo, limite = 5) {
  return new Promise((resolve) => {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(termo)}&entity=song&limit=${limite}`;
    https.get(url, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        try {
          const j = JSON.parse(data);
          const faixas = (j.results || []).map(r => ({
            nome: r.trackName,
            artista: r.artistName,
            album: r.collectionName,
            imagem: (r.artworkUrl100 || '').replace('100x100bb', '300x300bb'),
            duracaoMs: r.trackTimeMillis,
            termoBusca: `${r.trackName} ${r.artistName}`
          }));
          resolve(faixas);
        } catch {
          resolve([]);
        }
      });
    }).on('error', () => resolve([]));
  });
}

const Musica = {
  // Estado atual do tocador (qualquer tocador MPRIS, com prioridade para Spotify)
  async estadoAtual() {
    try {
      const statusOut = await execCmd(`dbus-send --session --dest=org.mpris.MediaPlayer2.spotify --type=method_call --print-reply /org/mpris/MediaPlayer2 org.freedesktop.DBus.Properties.Get string:'org.mpris.MediaPlayer2.Player' string:'PlaybackStatus' 2>/dev/null || true`);
      const metaOut = await execCmd(`dbus-send --session --dest=org.mpris.MediaPlayer2.spotify --type=method_call --print-reply /org/mpris/MediaPlayer2 org.freedesktop.DBus.Properties.Get string:'org.mpris.MediaPlayer2.Player' string:'Metadata' 2>/dev/null || true`);

      const tocando = /string "Playing"/i.test(statusOut);
      const pausado = /string "Paused"/i.test(statusOut);
      const meta = parseMetadata(metaOut);

      return {
        disponivel: true,
        tocando,
        pausado,
        faixa: {
          nome: meta.titulo || (tocando ? 'Tocando no Spotify' : ''),
          artista: meta.artista || '',
          album: meta.album || '',
          imagem: meta.artUrl || '',
          url: meta.url || '',
          duracaoMs: meta.duracaoMs
        }
      };
    } catch (e) {
      return { disponivel: false, tocando: false, erro: e.message };
    }
  },

  // Tocar música ou playlist
  async tocar({ termo, uri } = {}) {
    await garantirSpotifyAberto();

    if (termo) {
      // Abre busca/música diretamente no Spotify
      const buscaURI = `spotify:search:${encodeURIComponent(termo)}`;
      await execCmd(`dbus-send --session --dest=org.mpris.MediaPlayer2.spotify --type=method_call --print-reply /org/mpris/MediaPlayer2 org.mpris.MediaPlayer2.Player.OpenUri string:'${buscaURI}'`);
    } else if (uri) {
      await execCmd(`dbus-send --session --dest=org.mpris.MediaPlayer2.spotify --type=method_call --print-reply /org/mpris/MediaPlayer2 org.mpris.MediaPlayer2.Player.OpenUri string:'${uri}'`);
    } else {
      // Se não passou termo, apenas dá Play na reprodução atual
      await execCmd(`dbus-send --session --dest=org.mpris.MediaPlayer2.spotify --type=method_call --print-reply /org/mpris/MediaPlayer2 org.mpris.MediaPlayer2.Player.Play`);
    }

    // Aguarda meio segundo e obtém dados da faixa que começou a tocar
    await new Promise(r => setTimeout(r, 600));
    const st = await Musica.estadoAtual();
    return { ok: true, faixa: st.faixa };
  },

  async pausar() {
    await execCmd(`dbus-send --session --dest=org.mpris.MediaPlayer2.spotify --type=method_call --print-reply /org/mpris/MediaPlayer2 org.mpris.MediaPlayer2.Player.Pause`);
    return { ok: true, tocando: false };
  },

  async playPause() {
    await garantirSpotifyAberto();
    await execCmd(`dbus-send --session --dest=org.mpris.MediaPlayer2.spotify --type=method_call --print-reply /org/mpris/MediaPlayer2 org.mpris.MediaPlayer2.Player.PlayPause`);
    await new Promise(r => setTimeout(r, 400));
    return await Musica.estadoAtual();
  },

  async proxima() {
    await execCmd(`dbus-send --session --dest=org.mpris.MediaPlayer2.spotify --type=method_call --print-reply /org/mpris/MediaPlayer2 org.mpris.MediaPlayer2.Player.Next`);
    await new Promise(r => setTimeout(r, 400));
    return await Musica.estadoAtual();
  },

  async anterior() {
    await execCmd(`dbus-send --session --dest=org.mpris.MediaPlayer2.spotify --type=method_call --print-reply /org/mpris/MediaPlayer2 org.mpris.MediaPlayer2.Player.Previous`);
    await new Promise(r => setTimeout(r, 400));
    return await Musica.estadoAtual();
  },

  // Controle de volume (funciona direto no volume master do sistema)
  async volume(nivel) {
    const v = Math.max(0, Math.min(100, Math.round(nivel)));
    try {
      await execCmd(`amixer -D pulse sset Master ${v}% 2>/dev/null || amixer set Master ${v}% 2>/dev/null || true`);
      return { ok: true, volume: v };
    } catch (e) {
      return { ok: false, erro: e.message };
    }
  },

  // Busca rápida (para catálogo / autocomplete)
  async buscar(termo, limite = 5) {
    const faixas = await buscarCatalogo(termo, limite);
    return { faixas };
  },

  // Resumo para o agente
  async resumoParaAgente() {
    try {
      const st = await Musica.estadoAtual();
      if (st.tocando && st.faixa?.nome) {
        return `[Música tocando no Spotify: "${st.faixa.nome}" por ${st.faixa.artista || 'Artista'}. Você pode pausar, pular ou tocar outra pedida pelo usuário sem pedir nada.]`;
      }
      return `[Spotify / Tocador de música pronto no sistema. Você pode tocar músicas, playlists, pausar, avançar ou mudar volume diretamente via ferramentas ou comandos de música.]`;
    } catch {
      return `[Tocador de música disponível no sistema]`;
    }
  }
};

module.exports = Musica;
