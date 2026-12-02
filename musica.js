// Furana — Controle universal e nativo de músicas/Spotify sem necessidade de API externa
// Linux: DBus / MPRIS2 + amixer
// Windows: URI spotify: + teclas de mídia Win32 via PowerShell + detecção do processo Spotify + volume do sistema
'use strict';

const { exec, execFile, spawn } = require('child_process');
const https = require('https');

const WIN = process.platform === 'win32';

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
    exec(cmd, { env: WIN ? process.env : getDbusEnv(), timeout: 6000, windowsHide: true }, (err, stdout, stderr) => {
      if (err) return reject(new Error(stderr || err.message));
      resolve(stdout.trim());
    });
  });
}

function psWin(script) {
  return new Promise((resolve, reject) => {
    execFile('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { timeout: 6000, windowsHide: true }, (err, stdout, stderr) => {
      if (err) return reject(new Error(stderr || err.message));
      resolve(String(stdout || '').trim());
    });
  });
}

// Envia tecla virtual de mídia no Windows (0xB3 Play/Pause, 0xB0 Next, 0xB1 Prev, 0xAD Mute, 0xAE VolDown, 0xAF VolUp)
async function teclaMidiaWin(vkCode, vezes = 1) {
  const n = Math.max(1, Math.min(50, Math.round(vezes)));
  const ps = `Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public class MK{[DllImport("user32.dll")]public static extern void keybd_event(byte bVk,byte bScan,uint dwFlags,UIntPtr dwExtraInfo);}'; for($i=0;$i -lt ${n};$i++){[MK]::keybd_event(${vkCode},0,0,[UIntPtr]::Zero);[MK]::keybd_event(${vkCode},0,2,[UIntPtr]::Zero)}`;
  await psWin(ps);
}

// Garante que o Spotify esteja aberto
async function garantirSpotifyAberto() {
  if (WIN) {
    try {
      const rodando = await psWin(`(Get-Process -Name Spotify -ErrorAction SilentlyContinue | Measure-Object).Count`);
      if (Number(rodando) > 0) return true;
      spawn('cmd', ['/c', 'start', '', 'spotify:'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      await new Promise(r => setTimeout(r, 1500));
    } catch {}
    return true;
  }

  try {
    const nomes = await execCmd(`dbus-send --session --dest=org.freedesktop.DBus --type=method_call --print-reply /org/freedesktop/DBus org.freedesktop.DBus.ListNames`);
    if (nomes.includes('org.mpris.MediaPlayer2.spotify')) return true;
  } catch {}

  try {
    spawn('flatpak', ['run', 'com.spotify.Client'], { detached: true, stdio: 'ignore', env: getDbusEnv() }).unref();
  } catch {
    try {
      spawn('spotify', [], { detached: true, stdio: 'ignore', env: getDbusEnv() }).unref();
    } catch {}
  }

  await new Promise(r => setTimeout(r, 1500));
  return true;
}

// Parse de propriedades do DBus (Metadata / PlaybackStatus)
function parseMetadata(str) {
  const meta = { titulo: '', artista: '', album: '', artUrl: '', url: '', trackId: '', duracaoMs: 0 };
  const getMatch = (re) => { const m = str.match(re); return m ? m[1].trim() : ''; };
  meta.titulo = getMatch(/string "xesam:title"\s+variant\s+string "([^"]*)"/);
  meta.album = getMatch(/string "xesam:album"\s+variant\s+string "([^"]*)"/);
  meta.artUrl = getMatch(/string "mpris:artUrl"\s+variant\s+string "([^"]*)"/);
  meta.url = getMatch(/string "xesam:url"\s+variant\s+string "([^"]*)"/);
  meta.trackId = getMatch(/string "mpris:trackid"\s+variant\s+string "([^"]*)"/);
  const artistBlock = str.match(/string "xesam:artist"\s+variant\s+array \[\s+string "([^"]*)"/);
  if (artistBlock) meta.artista = artistBlock[1];
  else {
    const albumArtist = str.match(/string "xesam:albumArtist"\s+variant\s+array \[\s+string "([^"]*)"/);
    if (albumArtist) meta.artista = albumArtist[1];
  }
  const lenMatch = str.match(/string "mpris:length"\s+variant\s+uint64 (\d+)/);
  if (lenMatch) meta.duracaoMs = Math.round(parseInt(lenMatch[1], 10) / 1000);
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
        } catch { resolve([]); }
      });
    }).on('error', () => resolve([]));
  });
}

const Musica = {
  async estadoAtual() {
    if (WIN) {
      try {
        const titulo = await psWin(`(Get-Process -Name Spotify -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -ne '' } | Select-Object -First 1 -ExpandProperty MainWindowTitle)`);
        if (!titulo) return { disponivel: true, tocando: false, pausado: false, faixa: { nome: '', artista: '', album: '', imagem: '', url: '', duracaoMs: 0 } };
        const pausado = /^Spotify(\s+(Free|Premium))?$/i.test(titulo);
        let artista = '', nome = titulo;
        if (!pausado && titulo.includes(' - ')) {
          const idx = titulo.indexOf(' - ');
          artista = titulo.slice(0, idx).trim();
          nome = titulo.slice(idx + 3).trim();
        }
        return {
          disponivel: true,
          tocando: !pausado,
          pausado,
          faixa: { nome: pausado ? '' : nome, artista, album: '', imagem: '', url: '', duracaoMs: 0 }
        };
      } catch (e) {
        return { disponivel: false, tocando: false, erro: e.message };
      }
    }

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

  async tocar({ termo, uri } = {}) {
    await garantirSpotifyAberto();
    if (WIN) {
      if (termo) {
        const buscaURI = `spotify:search:${encodeURIComponent(termo)}`;
        spawn('cmd', ['/c', 'start', '', buscaURI], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      } else if (uri) {
        spawn('cmd', ['/c', 'start', '', uri], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      } else {
        const st = await Musica.estadoAtual();
        if (!st.tocando) await teclaMidiaWin(0xB3);
      }
      await new Promise(r => setTimeout(r, 700));
      const st = await Musica.estadoAtual();
      return { ok: true, faixa: st.faixa };
    }

    if (termo) {
      const buscaURI = `spotify:search:${encodeURIComponent(termo)}`;
      await execCmd(`dbus-send --session --dest=org.mpris.MediaPlayer2.spotify --type=method_call --print-reply /org/mpris/MediaPlayer2 org.mpris.MediaPlayer2.Player.OpenUri string:'${buscaURI}'`);
    } else if (uri) {
      await execCmd(`dbus-send --session --dest=org.mpris.MediaPlayer2.spotify --type=method_call --print-reply /org/mpris/MediaPlayer2 org.mpris.MediaPlayer2.Player.OpenUri string:'${uri}'`);
    } else {
      await execCmd(`dbus-send --session --dest=org.mpris.MediaPlayer2.spotify --type=method_call --print-reply /org/mpris/MediaPlayer2 org.mpris.MediaPlayer2.Player.Play`);
    }
    await new Promise(r => setTimeout(r, 600));
    const st = await Musica.estadoAtual();
    return { ok: true, faixa: st.faixa };
  },

  async pausar() {
    if (WIN) {
      const st = await Musica.estadoAtual();
      if (st.tocando) await teclaMidiaWin(0xB3);
      return { ok: true, tocando: false };
    }
    await execCmd(`dbus-send --session --dest=org.mpris.MediaPlayer2.spotify --type=method_call --print-reply /org/mpris/MediaPlayer2 org.mpris.MediaPlayer2.Player.Pause`);
    return { ok: true, tocando: false };
  },

  async playPause() {
    await garantirSpotifyAberto();
    if (WIN) {
      await teclaMidiaWin(0xB3);
      await new Promise(r => setTimeout(r, 400));
      return await Musica.estadoAtual();
    }
    await execCmd(`dbus-send --session --dest=org.mpris.MediaPlayer2.spotify --type=method_call --print-reply /org/mpris/MediaPlayer2 org.mpris.MediaPlayer2.Player.PlayPause`);
    await new Promise(r => setTimeout(r, 400));
    return await Musica.estadoAtual();
  },

  async proxima() {
    if (WIN) {
      await teclaMidiaWin(0xB0);
      await new Promise(r => setTimeout(r, 400));
      return await Musica.estadoAtual();
    }
    await execCmd(`dbus-send --session --dest=org.mpris.MediaPlayer2.spotify --type=method_call --print-reply /org/mpris/MediaPlayer2 org.mpris.MediaPlayer2.Player.Next`);
    await new Promise(r => setTimeout(r, 400));
    return await Musica.estadoAtual();
  },

  async anterior() {
    if (WIN) {
      await teclaMidiaWin(0xB1);
      await new Promise(r => setTimeout(r, 400));
      return await Musica.estadoAtual();
    }
    await execCmd(`dbus-send --session --dest=org.mpris.MediaPlayer2.spotify --type=method_call --print-reply /org/mpris/MediaPlayer2 org.mpris.MediaPlayer2.Player.Previous`);
    await new Promise(r => setTimeout(r, 400));
    return await Musica.estadoAtual();
  },

  async volume(nivel) {
    const v = Math.max(0, Math.min(100, Math.round(nivel)));
    if (WIN) {
      try {
        // Zera volume (50 passos de -2%) e sobe até o nível desejado (passos de +2%)
        await teclaMidiaWin(0xAE, 50);
        const passos = Math.round(v / 2);
        if (passos > 0) await teclaMidiaWin(0xAF, passos);
        return { ok: true, volume: v };
      } catch (e) {
        return { ok: false, erro: e.message };
      }
    }
    try {
      await execCmd(`amixer -D pulse sset Master ${v}% 2>/dev/null || amixer set Master ${v}% 2>/dev/null || true`);
      return { ok: true, volume: v };
    } catch (e) {
      return { ok: false, erro: e.message };
    }
  },

  async buscar(termo, limite = 5) {
    const faixas = await buscarCatalogo(termo, limite);
    return { faixas };
  },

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
