// Furana — controle rápido do PC (mouse, teclado, área de transferência, janelas, apps e lote de ações).
// Usa @nut-tree-fork/nut-js para input (X11/XWayland) + ativação EWMH (_NET_ACTIVE_WINDOW com timestamp real do X11).
// Captura de tela rápida via Electron (stream PipeWire aquecido em JPEG).
'use strict';
const nut = require('@nut-tree-fork/nut-js');
const fs = require('fs'), path = require('path'), os = require('os');
const { spawn, execFileSync } = require('child_process');

const { mouse, keyboard, Key, Button, getWindows, screen } = nut;

// Reduz os atrasos padrão do nut-js (original: keyboard=300ms/tecla, mouse=100ms, speed=1000).
try {
  mouse.config.autoDelayMs = 10;
  mouse.config.mouseSpeed = 6000;
  keyboard.config.autoDelayMs = 10;
} catch {}

const dorme = ms => new Promise(r => setTimeout(r, Math.max(0, +ms || 0)));

const JANELAS_IGNORADAS = new Set([
  'mutter guard window',
  'gsd-xsettings',
  'ibus-x11',
  'ibus-xim',
  'mutter-x11-frames',
  'chromium clipboard',
]);

// Mapa rápido de aplicativos comuns para IDs Flatpak no Linux
const FLATPAK_MAP = {
  discord: 'com.discordapp.Discord',
  spotify: 'com.spotify.Client',
  obsidian: 'md.obsidian.Obsidian',
  obs: 'com.obsproject.Studio',
  steam: 'com.valvesoftware.Steam',
  copyq: 'com.github.hluk.copyq',
  modrinth: 'com.modrinth.ModrinthApp',
  curseforge: 'com.overwolf.curseforge',
  bottles: 'com.usebottles.bottles',
  sober: 'org.vinegarhq.Sober',
};

// Mapa de nomes de tecla (minúsculas) -> nut.Key
function mapearTecla(nome) {
  const n = String(nome || '').trim();
  if (!n) return null;
  const lower = n.toLowerCase();
  const diretos = {
    enter: Key.Enter, return: Key.Enter, tab: Key.Tab, space: Key.Space, esc: Key.Escape, escape: Key.Escape,
    backspace: Key.Backspace, delete: Key.Delete, del: Key.Delete, home: Key.Home, end: Key.End,
    pageup: Key.PageUp, pagedown: Key.PageDown, up: Key.Up, down: Key.Down, left: Key.Left, right: Key.Right,
    shift: Key.LeftShift, ctrl: Key.LeftControl, control: Key.LeftControl, alt: Key.LeftAlt, meta: Key.LeftSuper, super: Key.LeftSuper, win: Key.LeftSuper,
    f1: Key.F1, f2: Key.F2, f3: Key.F3, f4: Key.F4, f5: Key.F5, f6: Key.F6, f7: Key.F7, f8: Key.F8, f9: Key.F9, f10: Key.F10, f11: Key.F11, f12: Key.F12,
  };
  if (diretos[lower]) return diretos[lower];
  if (/^[a-z]$/.test(lower)) {
    const k = Key[lower.toUpperCase()];
    if (k) return k;
  }
  if (/^[0-9]$/.test(lower)) {
    const map = { '0': Key.Num0, '1': Key.Num1, '2': Key.Num2, '3': Key.Num3, '4': Key.Num4, '5': Key.Num5, '6': Key.Num6, '7': Key.Num7, '8': Key.Num8, '9': Key.Num9 };
    return map[lower] || null;
  }
  const cap = n.charAt(0).toUpperCase() + n.slice(1);
  if (Key[cap]) return Key[cap];
  if (Key[n]) return Key[n];
  return null;
}

let ultimoHandleFocado = 0;

// Ativa e traz uma janela X11/XWayland para frente no GNOME Mutter / Wayland usando timestamp real do servidor X11.
function ativarJanelaX11(handle) {
  if (process.platform !== 'linux' || !handle) return false;
  ultimoHandleFocado = Number(handle) || 0;
  try {
    const script = [
      'import ctypes, sys',
      'win = int(sys.argv[1])',
      'x11 = ctypes.cdll.LoadLibrary("libX11.so.6")',
      'x11.XOpenDisplay.argtypes = [ctypes.c_char_p]; x11.XOpenDisplay.restype = ctypes.c_void_p',
      'x11.XInternAtom.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_int]; x11.XInternAtom.restype = ctypes.c_ulong',
      'x11.XDefaultRootWindow.argtypes = [ctypes.c_void_p]; x11.XDefaultRootWindow.restype = ctypes.c_ulong',
      'x11.XCreateSimpleWindow.argtypes = [ctypes.c_void_p, ctypes.c_ulong, ctypes.c_int, ctypes.c_int, ctypes.c_uint, ctypes.c_uint, ctypes.c_uint, ctypes.c_ulong, ctypes.c_ulong]; x11.XCreateSimpleWindow.restype = ctypes.c_ulong',
      'x11.XSelectInput.argtypes = [ctypes.c_void_p, ctypes.c_ulong, ctypes.c_long]',
      'x11.XChangeProperty.argtypes = [ctypes.c_void_p, ctypes.c_ulong, ctypes.c_ulong, ctypes.c_ulong, ctypes.c_int, ctypes.c_int, ctypes.c_void_p, ctypes.c_int]',
      'x11.XWindowEvent.argtypes = [ctypes.c_void_p, ctypes.c_ulong, ctypes.c_long, ctypes.c_void_p]',
      'class PEv(ctypes.Structure): _fields_ = [("type",ctypes.c_int),("serial",ctypes.c_ulong),("send_event",ctypes.c_int),("display",ctypes.c_void_p),("window",ctypes.c_ulong),("atom",ctypes.c_ulong),("time",ctypes.c_ulong),("state",ctypes.c_int),("pad",ctypes.c_long*16)]',
      'class CEv(ctypes.Structure): _fields_ = [("type",ctypes.c_int),("serial",ctypes.c_ulong),("send_event",ctypes.c_int),("display",ctypes.c_void_p),("window",ctypes.c_ulong),("message_type",ctypes.c_ulong),("format",ctypes.c_int),("data",ctypes.c_long*5),("pad",ctypes.c_long*12)]',
      'dpy = x11.XOpenDisplay(None)',
      'if not dpy: sys.exit(1)',
      'root = x11.XDefaultRootWindow(dpy)',
      'dummy = x11.XCreateSimpleWindow(dpy, root, 0, 0, 1, 1, 0, 0, 0)',
      'mask_p = 1 << 22',
      'x11.XSelectInput(dpy, dummy, mask_p)',
      'val = ctypes.c_long(1)',
      'x11.XChangeProperty(dpy, dummy, x11.XInternAtom(dpy, b"_FURANA_TS", 0), x11.XInternAtom(dpy, b"CARDINAL", 0), 32, 0, ctypes.byref(val), 1)',
      'pev = PEv(); x11.XWindowEvent(dpy, dummy, mask_p, ctypes.byref(pev)); ts = pev.time',
      'x11.XDestroyWindow(dpy, dummy)',
      'ev = CEv(); ev.type = 33; ev.send_event = 1; ev.display = dpy; ev.window = win; ev.message_type = x11.XInternAtom(dpy, b"_NET_ACTIVE_WINDOW", 0); ev.format = 32; ev.data[0] = 2; ev.data[1] = ts; ev.data[2] = 0',
      'x11.XMapRaised(dpy, win)',
      'x11.XSendEvent(dpy, root, 0, ctypes.c_long((1<<20)|(1<<19)), ctypes.byref(ev))',
      'x11.XFlush(dpy); x11.XCloseDisplay(dpy)',
    ].join('\n');
    execFileSync('python3', ['-c', script, String(handle)], { timeout: 1500, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

// Captura instantânea (~70 ms) das janelas X11/XWayland em 1920x1080 JPEG sem depender do portal PipeWire (que leva 2 a 5s).
async function capturarX11Rapido(destinoJpg) {
  if (process.platform !== 'linux') return false;
  try {
    const reais = await obterJanelasReais();
    if (!reais.length) return false;
    // Garante que a janela focada mais recentemente fique por cima na composição.
    const ordenada = [...reais].sort((a, b) => (a.handle === ultimoHandleFocado ? 1 : 0) - (b.handle === ultimoHandleFocado ? 1 : 0));
    const handles = ordenada.map(x => x.handle);
    const script = [
      'import os, sys',
      'os.environ["GDK_BACKEND"] = "x11"',
      'import gi',
      'gi.require_version("Gdk", "3.0")',
      'gi.require_version("GdkX11", "3.0")',
      'from gi.repository import Gdk, GdkX11, GdkPixbuf',
      'out = sys.argv[1]',
      'handles = [int(x) for x in sys.argv[2:] if x]',
      'dpy = Gdk.Display.get_default()',
      'if not dpy: sys.exit(1)',
      'canvas = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, False, 8, 1920, 1080)',
      'canvas.fill(0x0b0b10ff)',
      'ok = False',
      'for h in handles:',
      '    try:',
      '        xwin = GdkX11.X11Window.foreign_new_for_display(dpy, h)',
      '        if not xwin: continue',
      '        geom = xwin.get_geometry()',
      '        origin = xwin.get_origin()',
      '        if geom.width < 80 or geom.height < 80: continue',
      '        pb = Gdk.pixbuf_get_from_window(xwin, 0, 0, geom.width, geom.height)',
      '        if not pb: continue',
      '        ox, oy = max(0, origin.x), max(0, origin.y)',
      '        w = min(geom.width, 1920 - ox)',
      '        hh = min(geom.height, 1080 - oy)',
      '        if w > 0 and hh > 0:',
      '            pb.composite(canvas, ox, oy, w, hh, ox, oy, 1.0, 1.0, GdkPixbuf.InterpType.NEAREST, 255)',
      '            ok = True',
      '    except Exception: pass',
      'if not ok: sys.exit(2)',
      'canvas.savev(out, "jpeg", ["quality"], ["85"])',
    ].join('\n');
    execFileSync('python3', ['-c', script, destinoJpg, ...handles.map(String)], { timeout: 1500, stdio: 'ignore' });
    return fs.existsSync(destinoJpg) && fs.statSync(destinoJpg).size > 1000;
  } catch {
    return false;
  }
}

async function screenshot(opcoes = {}) {
  const inline = Boolean(opcoes && opcoes.inline);
  try {
    const fFast = path.join(os.tmpdir(), 'furana-screenshot-' + Date.now() + '.jpg');
    if (await capturarX11Rapido(fFast)) {
      const buf = fs.readFileSync(fFast);
      return inline
        ? { ok: true, path: fFast, dataUrl: 'data:image/jpeg;base64,' + buf.toString('base64') }
        : { ok: true, path: fFast, bytes: buf.length };
    }
    if (typeof global.furanaScreenshot === 'function') {
      const dataUrl = await global.furanaScreenshot();
      const m = /^data:(image\/([a-z0-9+.-]+));base64,(.*)$/i.exec(String(dataUrl || ''));
      if (!m) return { ok: false, erro: 'captura inválida' };
      const ext = /jpe?g/i.test(m[2]) ? '.jpg' : '.png';
      const buf = Buffer.from(m[3], 'base64');
      const f = path.join(os.tmpdir(), 'furana-screenshot-' + Date.now() + ext);
      fs.writeFileSync(f, buf);
      // Não devolve dataUrl gigante por padrão para não despejar centenas de KB de base64 no terminal do agente.
      return inline ? { ok: true, path: f, dataUrl } : { ok: true, path: f, bytes: buf.length };
    }
    return { ok: false, erro: 'captura não disponível (Electron)' };
  } catch (e) {
    return { ok: false, erro: e.message };
  }
}

async function anexarScreenshotSePedido(res, opcoes) {
  if (!opcoes || !opcoes.screenshot) return res;
  if (opcoes.esperarMs) await dorme(opcoes.esperarMs);
  const ss = await screenshot({ inline: false });
  return { ...res, screenshot: ss.ok ? ss.path : null, screenshotErro: ss.erro };
}

async function moverMouse(x, y, opcoes) {
  await mouse.setPosition(new nut.Point(+x, +y));
  return anexarScreenshotSePedido({ ok: true, x: +x, y: +y }, opcoes);
}

async function clicar(x, y, botao = 'left', cliques = 1, opcoes) {
  if (x != null && y != null) await mouse.setPosition(new nut.Point(+x, +y));
  const b = botao === 'right' ? Button.RIGHT : botao === 'middle' ? Button.MIDDLE : Button.LEFT;
  for (let i = 0; i < Math.max(1, +cliques || 1); i++) await mouse.click(b);
  return anexarScreenshotSePedido({ ok: true, x: x != null ? +x : undefined, y: y != null ? +y : undefined }, opcoes);
}

async function arrastar(x1, y1, x2, y2, opcoes) {
  await mouse.setPosition(new nut.Point(+x1, +y1));
  await mouse.pressButton(Button.LEFT);
  await mouse.setPosition(new nut.Point(+x2, +y2));
  await mouse.releaseButton(Button.LEFT);
  return anexarScreenshotSePedido({ ok: true }, opcoes);
}

function copiarClipboard(texto) {
  const s = String(texto ?? '');
  if (typeof global.furanaClipboardWrite === 'function') {
    try { global.furanaClipboardWrite(s); return true; } catch {}
  }
  try {
    const { clipboard } = require('electron');
    if (clipboard && typeof clipboard.writeText === 'function') { clipboard.writeText(s); return true; }
  } catch {}
  return false;
}

async function colar(texto, opcoes = {}) {
  const s = String(texto ?? '');
  if (copiarClipboard(s)) {
    await dorme(20);
    await pressionar('ctrl+v');
  } else {
    await keyboard.type(s);
  }
  if (opcoes && opcoes.enter) {
    await dorme(40);
    await pressionar('enter');
  }
  return anexarScreenshotSePedido({ ok: true, texto: s }, opcoes);
}

async function digitar(texto, opcoes = {}) {
  const s = String(texto ?? '');
  // Se tiver acentos/emojis ou texto longo, colar via área de transferência é instantâneo e não perde acentuação no X11.
  const temNaoAscii = /[^\x20-\x7E]/.test(s);
  if ((opcoes && opcoes.colar) || ((temNaoAscii || s.length > 24) && copiarClipboard(s))) {
    await dorme(20);
    await pressionar('ctrl+v');
  } else {
    await keyboard.type(s);
  }
  if (opcoes && opcoes.enter) {
    await dorme(40);
    await pressionar('enter');
  }
  return anexarScreenshotSePedido({ ok: true, texto: s }, opcoes);
}

async function pressionar(tecla, opcoes) {
  const partes = String(tecla).split('+').map(s => s.trim()).filter(Boolean);
  const keys = partes.map(mapearTecla).filter(Boolean);
  if (!keys.length) return { ok: false, erro: 'tecla desconhecida: ' + tecla };
  if (keys.length === 1) {
    await keyboard.pressKey(keys[0]);
    await keyboard.releaseKey(keys[0]);
  } else {
    for (const k of keys) await keyboard.pressKey(k);
    for (const k of [...keys].reverse()) await keyboard.releaseKey(k);
  }
  return anexarScreenshotSePedido({ ok: true, tecla: String(tecla) }, opcoes);
}

async function obterJanelasReais() {
  const ws = await getWindows();
  const lista = [];
  for (const w of ws) {
    let t = '';
    try { t = String(await w.title || '').trim(); } catch {}
    if (!t || JANELAS_IGNORADAS.has(t.toLowerCase())) continue;
    let reg = { left: 0, top: 0, width: 0, height: 0 };
    try { reg = await w.region; } catch {}
    // Ignora janelas auxiliares ocultas 1x1 ou 10x10 do X11/Electron (ex.: tray/helper "Discord" 10x10).
    if ((reg.width || 0) < 80 || (reg.height || 0) < 80) continue;
    lista.push({ win: w, handle: w.windowHandle, titulo: t, left: reg.left || 0, top: reg.top || 0, width: reg.width || 0, height: reg.height || 0 });
  }
  return lista;
}

async function listarJanelas() {
  try {
    const reais = await obterJanelasReais();
    return {
      ok: true,
      janelas: [...new Set(reais.map(x => x.titulo))],
      detalhes: reais.map(({ titulo, handle, left, top, width, height }) => ({ titulo, handle, left, top, width, height })),
    };
  } catch (e) {
    return { ok: false, erro: e.message };
  }
}

async function focarJanela(titulo, opcoes) {
  try {
    const alvo = String(titulo || '').trim().toLowerCase();
    if (!alvo) return { ok: false, erro: 'título vazio' };
    const reais = await obterJanelasReais();
    const candidatos = reais.filter(x => x.titulo.toLowerCase().includes(alvo));
    if (!candidatos.length) return { ok: false, erro: 'janela não encontrada: ' + titulo };
    // Escolhe a maior janela real correspondente (evita popups pequenos).
    candidatos.sort((a, b) => (b.width * b.height) - (a.width * a.height));
    const melhor = candidatos[0];
    ativarJanelaX11(melhor.handle);
    ativarJanelaWin(melhor.handle);
    try { await melhor.win.focus(); } catch {}
    await dorme(60);
    return anexarScreenshotSePedido({ ok: true, janela: melhor.titulo, width: melhor.width, height: melhor.height }, opcoes);
  } catch (e) {
    return { ok: false, erro: e.message };
  }
}

async function tamanhoTela() {
  try {
    const w = await screen.width(), h = await screen.height();
    return { ok: true, width: w, height: h };
  } catch (e) {
    return { ok: false, erro: e.message };
  }
}

function resolverFlatpak(nome) {
  if (process.platform !== 'linux') return null;
  const limpo = String(nome || '').trim().toLowerCase().replace(/^flatpak\s+run\s+/i, '').split(/\s+/)[0];
  if (!limpo) return null;
  if (FLATPAK_MAP[limpo]) return FLATPAK_MAP[limpo];
  if (/^[a-z0-9_]+\.[a-z0-9_]+\.[a-z0-9_.-]+$/i.test(limpo)) return String(nome).trim().split(/\s+/)[0];
  try {
    const out = execFileSync('flatpak', ['list', '--app', '--columns=application,name'], { encoding: 'utf8', timeout: 2000 });
    for (const linha of out.split(/\r?\n/)) {
      const [appId, appName] = linha.split('\t').map(s => String(s || '').trim());
      if (!appId) continue;
      if (appId.toLowerCase().includes(limpo) || (appName && appName.toLowerCase().includes(limpo))) return appId;
    }
  } catch {}
  return null;
}

function ativarJanelaWin(handle) {
  if (process.platform !== 'win32' || !handle) return false;
  try {
    const h = Number(handle) || 0;
    if (!h) return false;
    const ps = `Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public class W{[DllImport("user32.dll")]public static extern bool ShowWindow(IntPtr h,int n);[DllImport("user32.dll")]public static extern bool SetForegroundWindow(IntPtr h);}'; [W]::ShowWindow([IntPtr]${h}, 9); [W]::SetForegroundWindow([IntPtr]${h})`;
    execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 2500, stdio: 'ignore', windowsHide: true });
    return true;
  } catch { return false; }
}

function comandoExiste(cmd) {
  const bin = process.platform === 'win32' ? 'where' : 'which';
  try {
    execFileSync(bin, [cmd], { stdio: 'ignore', timeout: 1000, windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

async function abrirApp(alvo, args, opcoes) {
  const s = String(alvo || '').trim();
  if (!s) return { ok: false, erro: 'alvo vazio' };
  const a = Array.isArray(args) ? args.map(String) : [];

  // 1) Se não for URL, verifica primeiro se a janela já está aberta no X11/XWayland e apenas foca nela (~50 ms)!
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
    const nomeJanela = (opcoes && opcoes.titulo) || path.basename(s).replace(/\.(exe|desktop|app)$/i, '');
    const jaAberta = await focarJanela(nomeJanela);
    if (jaAberta.ok) {
      return anexarScreenshotSePedido({ ok: true, jaAberto: true, janela: jaAberta.janela }, opcoes);
    }
  }

  try {
    let p;
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
      const cmd = process.platform === 'win32' ? 'cmd' : (process.platform === 'darwin' ? 'open' : 'xdg-open');
      const aa = process.platform === 'win32' ? ['/c', 'start', '', s, ...a] : [s, ...a];
      p = spawn(cmd, aa, { detached: true, stdio: 'ignore', windowsHide: true });
    } else if (process.platform === 'linux' && !fs.existsSync(s) && !comandoExiste(s)) {
      const flatpakId = resolverFlatpak(s);
      if (!flatpakId) return { ok: false, erro: `Aplicativo não encontrado: ${s}` };
      // Garante que o app Flatpak rode em XWayland (X11) para ficar visível e controlável pelo mouse/teclado.
      try {
        execFileSync('flatpak', ['override', '--user', '--nosocket=wayland', '--socket=x11', '--unset-env=WAYLAND_DISPLAY', '--env=ELECTRON_OZONE_PLATFORM_HINT=x11', flatpakId], { stdio: 'ignore', timeout: 2000 });
      } catch {}
      // Se havia uma instância rodando em Wayland puro (invisível ao X11), encerra para subir em X11.
      try {
        execFileSync('flatpak', ['kill', flatpakId], { stdio: 'ignore', timeout: 1500 });
        await dorme(400);
      } catch {}
      const extraArgs = a.some(x => x.includes('ozone-platform')) ? a : ['--ozone-platform=x11', ...a];
      p = spawn('flatpak', ['run', '--nosocket=wayland', '--socket=x11', flatpakId, ...extraArgs], { detached: true, stdio: 'ignore' });
    } else {
      p = spawn(s, a, { detached: true, stdio: 'ignore', windowsHide: false, shell: process.platform === 'win32' });
    }

    const erroSpawn = await new Promise((resolve) => {
      let finalizado = false;
      p.on('error', (e) => { if (!finalizado) { finalizado = true; resolve(e); } });
      p.unref();
      setTimeout(() => { if (!finalizado) { finalizado = true; resolve(null); } }, 180);
    });
    if (erroSpawn) return { ok: false, erro: erroSpawn.message };

    // Aguarda a janela aparecer e já traz para a frente automaticamente.
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
      const nomeJanela = (opcoes && opcoes.titulo) || path.basename(s).replace(/\.(exe|desktop|app)$/i, '');
      const esperaMax = (opcoes && +opcoes.esperarJanelaMs) || 5500;
      const t0 = Date.now();
      while (Date.now() - t0 < esperaMax) {
        const focou = await focarJanela(nomeJanela);
        if (focou.ok) return anexarScreenshotSePedido({ ok: true, janela: focou.janela }, opcoes);
        await dorme(250);
      }
    }
    return anexarScreenshotSePedido({ ok: true }, opcoes);
  } catch (e) {
    return { ok: false, erro: e.message };
  }
}

// Executa vários passos de tela/teclado/mouse em uma única chamada HTTP para evitar dezenas de idas e vindas do LLM.
async function executarLote(passos = [], opcoes = {}) {
  if (!Array.isArray(passos) || !passos.length) return { ok: false, erro: 'lista de passos vazia' };
  const resultados = [];
  for (let i = 0; i < passos.length; i++) {
    const p = passos[i] || {};
    const acao = String(p.acao || p.action || p.tipo || '').toLowerCase();
    let r = { ok: true, acao };
    if (acao === 'wait' || acao === 'esperar' || acao === 'sleep') {
      await dorme(p.ms ?? p.tempo ?? 200);
    } else if (acao === 'open' || acao === 'abrir' || acao === 'open_or_focus') {
      r = await abrirApp(p.alvo || p.app || p.titulo, p.args, { titulo: p.titulo });
    } else if (acao === 'focus' || acao === 'focar') {
      r = await focarJanela(p.titulo || p.janela || p.alvo);
    } else if (acao === 'move' || acao === 'mover') {
      r = await moverMouse(p.x, p.y);
    } else if (acao === 'click' || acao === 'clicar') {
      r = await clicar(p.x, p.y, p.botao, p.cliques);
    } else if (acao === 'drag' || acao === 'arrastar') {
      r = await arrastar(p.x1, p.y1, p.x2, p.y2);
    } else if (acao === 'type' || acao === 'digitar') {
      r = await digitar(p.texto, { enter: p.enter, colar: p.colar });
    } else if (acao === 'paste' || acao === 'colar') {
      r = await colar(p.texto, { enter: p.enter });
    } else if (acao === 'press' || acao === 'pressionar' || acao === 'key') {
      r = await pressionar(p.tecla || p.key);
    } else if (acao === 'screenshot' || acao === 'print') {
      r = await screenshot({ inline: false });
    } else {
      r = { ok: false, acao, erro: 'ação desconhecida: ' + acao };
    }
    resultados.push({ passo: i + 1, acao, ...r });
    if (!r.ok && p.continuarEmErro !== true) {
      return anexarScreenshotSePedido({ ok: false, erro: r.erro, passoFalhou: i + 1, resultados }, { screenshot: opcoes.screenshot !== false, esperarMs: 100 });
    }
    if (p.esperarMs) await dorme(p.esperarMs);
  }
  return anexarScreenshotSePedido({ ok: true, resultados }, { screenshot: opcoes.screenshot !== false, esperarMs: opcoes.esperarMs ?? 180 });
}

module.exports = {
  screenshot, moverMouse, clicar, arrastar, digitar, colar, pressionar, listarJanelas, focarJanela, tamanhoTela, abrirApp, executarLote
};
