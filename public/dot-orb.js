/* DotOrb: esfera de pontos que reage à fala do agente. Sem dependências.
 *
 * Uso:
 *   const orb = new DotOrb(document.querySelector('canvas'));
 *   orb.setState('thinking');        // 'idle' | 'listening' | 'thinking' | 'speaking'
 *   orb.attachAudio(audioElement);   // anima com o volume real do áudio (liga/desliga sozinha no play/pause)
 *   orb.attachAudio(mediaStream);    // idem com microfone/stream (use setState('speaking') você mesmo)
 *   orb.setLevel(0.7);               // opcional: força o nível (0 a 1), por exemplo vindo de um websocket
 *   orb.setState('speaking');        // sem áudio anexado, usa uma fala simulada
 */
class DotOrb {
  constructor(canvas, opts = {}) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d');
    this.N = opts.dots || 70;
    this.tint = (opts.tint || [255, 255, 255]).slice(0, 3);
    this.tintAlvo = this.tint.slice();
    this.autoState = opts.autoState !== false;
    this.state = 'idle';
    this.yaw = 0.6; this.pitch = -0.25; this.vy = 0; this.vp = 0;
    this.level = 0; this.manual = null; this.playing = false;
    this.t = 0; this.last = performance.now();
    this.drag = false;
    this.analyser = null; this.buf = null; this.srcNode = null; this.cleanup = null;
    this.S = 0; this.dpr = 1; this.visible = true;
    this.reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.L = (() => { const v = [-0.5, 0.55, 0.67], n = Math.hypot(...v); return v.map(x => x / n); })();

    this._onResize = () => this.resize();
    addEventListener('resize', this._onResize);

    let lx = 0, ly = 0;
    canvas.style.touchAction = 'none';
    canvas.addEventListener('pointerdown', e => { this.drag = true; lx = e.clientX; ly = e.clientY; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', e => {
      if (!this.drag) return;
      const dx = e.clientX - lx, dy = e.clientY - ly; lx = e.clientX; ly = e.clientY;
      this.yaw += dx * 0.008; this.pitch += dy * 0.008; this.vy = dx * 0.008; this.vp = dy * 0.008;
    });
    const end = () => { this.drag = false; };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);

    // Redimensiona quando o layout muda (painéis, transições, abas) e pausa o desenho quando escondido.
    if ('ResizeObserver' in window) {
      this._ro = new ResizeObserver(() => this.resize());
      this._ro.observe(canvas);
    }
    if ('IntersectionObserver' in window) {
      this._io = new IntersectionObserver(es => {
        this.visible = !!(es[0] && es[0].isIntersecting);
        if (this.visible) this.resize();
      }, { threshold: 0 });
      this._io.observe(canvas);
    }

    this.resize();
    this._loop = this._loop.bind(this);
    this._raf = requestAnimationFrame(this._loop);
  }

  setState(s) { this.state = s; }
  setLevel(v) { this.manual = v == null ? null : Math.max(0, Math.min(1, v)); }
  setTint(rgb) { if (Array.isArray(rgb) && rgb.length >= 3) this.tintAlvo = rgb.slice(0, 3); }
  resume() { if (this.ac && this.ac.state === 'suspended') this.ac.resume().catch(() => {}); }

  /* Anexa um <audio>/<video> ou um MediaStream para medir o volume em tempo real. */
  attachAudio(source) {
    this.detachAudio();
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ac = this.ac || new AC();
    const ac = this.ac;
    const an = ac.createAnalyser();
    an.fftSize = 512; an.smoothingTimeConstant = 0.4;

    if (typeof MediaStream !== 'undefined' && source instanceof MediaStream) {
      this.srcNode = ac.createMediaStreamSource(source); // não vai pro alto-falante (evita microfonia)
      this.srcNode.connect(an);
      this.playing = true;
    } else {
      // createMediaElementSource só pode ser chamado 1x por elemento
      DotOrb._nodes = DotOrb._nodes || new WeakMap();
      let node = DotOrb._nodes.get(source);
      if (!node) { node = ac.createMediaElementSource(source); DotOrb._nodes.set(source, node); }
      this.srcNode = node;
      node.connect(an);
      an.connect(ac.destination);
      this.playing = !source.paused && !source.ended;
      const on = () => { this.resume(); this.playing = true; if (this.autoState) this.state = 'speaking'; };
      const off = () => { this.playing = false; if (this.autoState) this.state = 'idle'; };
      source.addEventListener('play', on);
      source.addEventListener('playing', on);
      source.addEventListener('pause', off);
      source.addEventListener('ended', off);
      this.cleanup = () => {
        source.removeEventListener('play', on);
        source.removeEventListener('playing', on);
        source.removeEventListener('pause', off);
        source.removeEventListener('ended', off);
      };
    }
    this.analyser = an;
    this.buf = new Uint8Array(an.fftSize);
    this.resume();
  }

  detachAudio() {
    if (this.cleanup) { this.cleanup(); this.cleanup = null; }
    if (this.srcNode && this.analyser) { try { this.srcNode.disconnect(this.analyser); } catch (e) {} }
    if (this.analyser) { try { this.analyser.disconnect(); } catch (e) {} }
    this.analyser = null; this.srcNode = null; this.playing = false;
  }

  destroy() {
    cancelAnimationFrame(this._raf);
    removeEventListener('resize', this._onResize);
    if (this._ro) { this._ro.disconnect(); this._ro = null; }
    if (this._io) { this._io.disconnect(); this._io = null; }
    this.detachAudio();
  }

  resize() {
    const r = this.cv.getBoundingClientRect();
    if (!r.width || !r.height) return;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    const S = Math.max(2, Math.round(Math.min(r.width, r.height) * this.dpr));
    if (S === this.S) return;
    this.S = S;
    this.cv.width = S; this.cv.height = S;
  }

  /* Nível de voz alvo (0 a 1) */
  _target() {
    if (this.manual != null) return this.manual;
    if (this.state !== 'speaking') return 0;
    if (this.analyser && this.playing) {
      this.analyser.getByteTimeDomainData(this.buf);
      let sum = 0;
      for (let i = 0; i < this.buf.length; i++) { const v = (this.buf[i] - 128) / 128; sum += v * v; }
      return Math.min(1, Math.sqrt(sum / this.buf.length) * 4.5);
    }
    // fala simulada: sílabas dentro de "palavras", com pausas
    const t = this.t;
    const syl = Math.abs(Math.sin(t * 9)) * 0.6 + Math.abs(Math.sin(t * 3.7 + 1)) * 0.4;
    const word = Math.min(1, Math.max(0, (Math.sin(t * 1.4) + 0.35) * 2.5));
    return Math.min(1, 0.12 + 0.88 * syl * word);
  }

  _loop(now) {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;

    if (this.visible) {
      this.t += dt;

      // suaviza: sobe rápido, desce devagar
      const tg = this._target();
      this.level += (tg - this.level) * (tg > this.level ? 0.4 : 0.12);

      for (let i = 0; i < 3; i++) this.tint[i] += (this.tintAlvo[i] - this.tint[i]) * 0.08;

      if (!this.drag) {
        const base = this.reduce ? 0 : 0.25 + (this.state === 'thinking' ? 0.9 : 0) + this.level * 0.8;
        this.vy += (base * dt - this.vy) * 0.05;
        this.yaw += this.vy;
        this.pitch += this.vp; this.vp *= 0.95;
      }
      this._draw();
    }
    this._raf = requestAnimationFrame(this._loop);
  }

  _draw() {
    if (!this.S) return;
    const { ctx, S, N, dpr, t, state, L, tint } = this;
    const a = this.level;
    const breath = state === 'idle' ? 0.012 * Math.sin(t * 1.2) : 0;
    const R = S * 0.345 * (1 + breath + 0.05 * a);
    const cx = S / 2, cy = S / 2;
    ctx.clearRect(0, 0, S, S);

    // sombra / blur esférico em volta da esfera, sempre contido dentro do canvas para não cortar
    const shR = Math.min(S * 0.5, R * 1.35);
    const sh = ctx.createRadialGradient(cx, cy, R * 0.85, cx, cy, shR);
    sh.addColorStop(0, 'rgba(0,0,0,0.55)');
    sh.addColorStop(0.55, 'rgba(0,0,0,0.18)');
    sh.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = sh;
    ctx.beginPath(); ctx.arc(cx, cy, shR, 0, Math.PI * 2); ctx.fill();

    // casca
    const body = ctx.createRadialGradient(cx - R * 0.35, cy - R * 0.4, R * 0.1, cx, cy, R);
    body.addColorStop(0, '#2a2a2a'); body.addColorStop(0.55, '#101010'); body.addColorStop(1, '#030303');
    ctx.fillStyle = body;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();

    const cyw = Math.cos(this.yaw), syw = Math.sin(this.yaw);
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const cell = (2 * R) / N;

    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const x = ((i + 0.5) / N) * 2 - 1;
        const y = 1 - ((j + 0.5) / N) * 2;
        const r2 = x * x + y * y;
        if (r2 > 0.97) continue;
        const z = Math.sqrt(1 - r2);
        const dist = Math.sqrt(r2);

        let diff = x * L[0] + y * L[1] + z * L[2];
        if (diff < 0) diff = 0;

        const x1 = x * cyw - z * syw, z1 = x * syw + z * cyw;
        const y2 = y * cp - z1 * sp, z2 = y * sp + z1 * cp;
        let tt = 0.5 + 0.5 * (0.6 * Math.sin(x1 * 2.6 + Math.sin(y2 * 1.9 + 0.7) * 1.6) + 0.4 * Math.sin(z2 * 3.1 + x1 * 1.3 + 1.1));
        tt = tt * tt * (3 - 2 * tt);

        let b = (0.08 + 0.92 * Math.pow(diff, 1.3)) * (0.12 + 0.88 * tt);
        b *= Math.pow(z, 0.6);
        let grow = 1;

        if (a > 0.001) {
          // ondas saindo do centro, com força proporcional à voz
          const ripple = 0.5 + 0.5 * Math.sin(dist * 10 - t * 9);
          const w = a * ripple * (1 - 0.35 * dist);
          b = Math.min(1, b + 0.55 * w + 0.22 * a * z);
          grow += 0.9 * w;
        }
        if (state === 'thinking') {
          const p = 0.5 + 0.5 * Math.sin(t * 3 - dist * 5);
          b = Math.min(1, b + 0.2 * p * p);
        } else if (state === 'listening') {
          const p = 0.5 + 0.5 * Math.sin(t * 2.2 + dist * 6);
          b = Math.min(1, b + 0.1 * p);
          grow += 0.08 * p;
        }

        const rad = cell * 0.5 * (0.12 + 0.88 * Math.sqrt(b)) * (0.45 + 0.55 * z) * grow;
        if (rad < 0.35 * dpr) continue;

        const k = (38 + 217 * b) / 255;
        ctx.fillStyle = `rgb(${tint[0] * k | 0},${tint[1] * k | 0},${tint[2] * k | 0})`;
        ctx.beginPath(); ctx.arc(cx + x * R, cy - y * R, rad, 0, Math.PI * 2); ctx.fill();
      }
    }

    // brilho de vidro
    const hl = ctx.createRadialGradient(cx - R * 0.42, cy - R * 0.48, 0, cx - R * 0.42, cy - R * 0.48, R * 0.5);
    hl.addColorStop(0, 'rgba(255,255,255,0.26)'); hl.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = hl; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();

    // bordas escuras + filete de luz
    const edge = ctx.createRadialGradient(cx, cy, R * 0.7, cx, cy, R);
    edge.addColorStop(0, 'rgba(0,0,0,0)'); edge.addColorStop(1, 'rgba(0,0,0,0.65)');
    ctx.fillStyle = edge; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = Math.max(1, dpr);
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    ctx.beginPath(); ctx.arc(cx, cy, R - 0.5, 0, Math.PI * 2); ctx.stroke();
  }
}
if (typeof module !== 'undefined') module.exports = DotOrb;
