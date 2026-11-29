(async function () {
  const KEY = 'furana_auth_v1';
  const CONSIST = 0.55;

  const cam = document.getElementById('cam');
  const statusEl = document.getElementById('status');
  const dica = document.getElementById('dica');
  const senhaEl = document.getElementById('senha');
  const btn = document.getElementById('btnCad');

  let stream = null, modelsReady = false, auth = null, ocupado = false;

  const setStatus = (msg, cls) => { statusEl.textContent = msg; statusEl.className = 'status' + (cls ? ' ' + cls : ''); };
  const loadAuth = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } };
  const saveAuth = a => localStorage.setItem(KEY, JSON.stringify(a));

  async function sha256(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  }

  const euclid = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; s += d * d; } return Math.sqrt(s); };

  function esperarVideo(ms = 7000) {
    return new Promise(ok => {
      const t0 = Date.now();
      (function tenta() {
        if (cam.videoWidth > 0 && cam.readyState >= 2) return ok(true);
        if (Date.now() - t0 > ms) return ok(false);
        setTimeout(tenta, 120);
      })();
    });
  }

  async function startCam() {
    if (stream) return true;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' }, audio: false,
      });
      cam.srcObject = stream;
      const ok = await esperarVideo();
      if (!ok) setStatus('A câmera demorou para responder.', 'err');
      return ok;
    } catch (e) {
      setStatus('Não consegui acessar a câmera: ' + (e.message || e), 'err');
      return false;
    }
  }

  async function loadModels() {
    if (modelsReady) return true;
    try {
      setStatus('Carregando modelos de reconhecimento…');
      await faceapi.nets.tinyFaceDetector.loadFromUri('/models');
      await faceapi.nets.faceLandmark68Net.loadFromUri('/models');
      await faceapi.nets.faceRecognitionNet.loadFromUri('/models');
      modelsReady = true;
      return true;
    } catch (e) {
      setStatus('Falha ao carregar os modelos: ' + (e.message || e), 'err');
      return false;
    }
  }

  async function capturar(tentativas = 8) {
    if (!modelsReady && !(await loadModels())) return null;
    if (!(await startCam())) return null;
    const opts = new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.55 });
    const boas = [];
    for (let i = 0; i < tentativas; i++) {
      try {
        const d = await faceapi.detectSingleFace(cam, opts).withFaceLandmarks().withFaceDescriptor();
        if (d && d.detection.score >= 0.55 && d.detection.box.width >= 80) boas.push(d);
      } catch {}
      if (boas.length >= 3) break;
      await new Promise(r => setTimeout(r, 280));
    }
    if (!boas.length) return null;
    const base = boas[0].descriptor;
    const iguais = boas.filter(d => euclid(d.descriptor, base) < CONSIST);
    if (iguais.length < 2) return Array.from(base);
    const soma = new Array(128).fill(0);
    for (const d of iguais) for (let i = 0; i < 128; i++) soma[i] += d.descriptor[i];
    return soma.map(v => v / iguais.length);
  }

  btn.onclick = async () => {
    if (ocupado) return;
    if (auth && auth.passHash) {
      const h = await sha256(senhaEl.value);
      if (h !== auth.passHash) { setStatus('Senha incorreta.', 'err'); return; }
    }
    ocupado = true; btn.disabled = true;
    try {
      setStatus('Olhe para a câmera, de frente e com boa luz…');
      const d = await capturar();
      if (!d) { setStatus('Não consegui ver seu rosto. Melhore a luz e tente de novo.', 'err'); return; }
      auth = auth || { descriptor: null, passHash: null };
      auth.descriptor = d;
      saveAuth(auth);
      setStatus('Rosto cadastrado. Abrindo a Furana…', 'ok');
      if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
      setTimeout(() => location.replace('/'), 1400);
    } finally {
      ocupado = false; btn.disabled = false;
    }
  };

  document.getElementById('btnVoltar').onclick = () => location.replace('/');

  // init
  auth = loadAuth();
  if (auth && auth.passHash) {
    senhaEl.classList.remove('hidden');
    dica.textContent = 'Confirme sua senha para trocar o rosto cadastrado.';
  } else {
    dica.textContent = 'Ainda não há senha neste computador; o rosto será o seu acesso principal.';
  }
  await startCam();
  loadModels(); // pré-carrega para a captura ser rápida
})();
