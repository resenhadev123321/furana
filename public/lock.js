(async function () {
  const KEY = 'furana_auth_v1';
  const THRESH = 0.6;    // distância máxima para reconhecer o mesmo rosto
  const CONSIST = 0.55;  // capturas usadas no cadastro precisam concordar entre si

  const cam = document.getElementById('cam');
  const statusEl = document.getElementById('status');
  const modo = document.getElementById('modo');
  const tabs = document.getElementById('tabs');
  const facePanel = document.getElementById('facePanel');
  const passPanel = document.getElementById('passPanel');
  const setupPanel = document.getElementById('setupPanel');
  const btnFaceUnlock = document.getElementById('btnFaceUnlock');
  const cadBox = document.getElementById('cadBox');
  const cadDica = document.getElementById('cadDica');
  const senhaCad = document.getElementById('senhaCad');
  const tabFace = document.getElementById('tabFace');
  const tabPass = document.getElementById('tabPass');

  let stream = null;
  let modelsReady = false;
  let auth = null; // { descriptor: number[]|null, passHash: string|null }
  let ocupado = false;

  function setStatus(msg, cls) {
    statusEl.textContent = msg;
    statusEl.className = 'status' + (cls ? ' ' + cls : '');
  }

  function loadAuth() {
    try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; }
  }
  function saveAuth(a) { localStorage.setItem(KEY, JSON.stringify(a)); }

  async function sha256(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  }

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
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('Este ambiente não tem câmera disponível.', 'err');
      return false;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
        audio: false,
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

  function stopCam() {
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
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

  function euclid(a, b) {
    let s = 0;
    for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; s += d * d; }
    return Math.sqrt(s);
  }

  // tenta algumas detecções e devolve um descritor confiável (média das capturas coerentes)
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

  function atualizarPainel() {
    const temRosto = !!(auth && auth.descriptor);
    btnFaceUnlock.classList.toggle('hidden', !temRosto);
    cadBox.classList.remove('hidden');
    senhaCad.classList.toggle('hidden', !(auth && auth.passHash));
    cadDica.textContent = temRosto
      ? 'Quer atualizar o rosto? Confirme a senha e cadastre de novo.'
      : 'Nenhum rosto cadastrado neste computador. Cadastre o seu agora.';
  }

  async function cadastrar(semSenha) {
    if (ocupado) return false;
    if (!semSenha && auth && auth.passHash) {
      const h = await sha256(senhaCad.value);
      if (h !== auth.passHash) { setStatus('Senha incorreta.', 'err'); return false; }
    }
    ocupado = true;
    try {
      setStatus('Olhe para a câmera, de frente e com boa luz…');
      const d = await capturar();
      if (!d) { setStatus('Não consegui ver seu rosto. Melhore a luz e tente de novo.', 'err'); return false; }
      auth = auth || { descriptor: null, passHash: null };
      auth.descriptor = d;
      saveAuth(auth);
      atualizarPainel();
      setStatus('Rosto cadastrado. Da próxima vez é só olhar para a câmera.', 'ok');
      return true;
    } finally { ocupado = false; }
  }

  async function unlockByFace() {
    if (ocupado) return;
    if (!auth || !auth.descriptor) { setStatus('Nenhum rosto cadastrado.', 'err'); return; }
    ocupado = true;
    try {
      setStatus('Procurando seu rosto…');
      const d = await capturar(5);
      if (!d) return;
      if (euclid(d, auth.descriptor) < THRESH) {
        setStatus('Rosto reconhecido. Liberando…', 'ok');
        stopCam();
        setTimeout(entrar, 350);
      } else {
        setStatus('Rosto não reconhecido.', 'err');
      }
    } finally { ocupado = false; }
  }

  async function unlockByPass() {
    const val = document.getElementById('senha').value;
    if (!auth || !auth.passHash) { setStatus('Nenhuma senha cadastrada.', 'err'); return; }
    const h = await sha256(val);
    if (h !== auth.passHash) { setStatus('Senha incorreta.', 'err'); return; }
    if (!auth.descriptor) {
      setStatus('Senha correta. Fique de frente para a câmera: cadastrando seu rosto…');
      await cadastrar(true);
    } else {
      setStatus('Senha correta. Liberando…', 'ok');
    }
    stopCam();
    entrar();
  }

  async function setup() {
    const senha = document.getElementById('novaSenha').value;
    if (!senha || senha.length < 4) { setStatus('A senha precisa ter ao menos 4 caracteres.', 'err'); return; }
    auth = { descriptor: null, passHash: await sha256(senha) };
    saveAuth(auth);
    setStatus('Senha salva. Fique de frente para a câmera…');
    await cadastrar(true);
    stopCam();
    entrar();
  }

  function entrar() { avisar('/api/unlock'); window.location.replace('/'); }

  // O Stream Deck no celular só funciona quando a Furana está desbloqueada aqui.
  function avisar(rota) { try { fetch(rota, { method: 'POST' }).catch(() => {}); } catch {} }


  tabFace.onclick = () => {
    tabFace.classList.add('active'); tabPass.classList.remove('active');
    facePanel.classList.remove('hidden'); passPanel.classList.add('hidden');
  };
  tabPass.onclick = () => {
    tabPass.classList.add('active'); tabFace.classList.remove('active');
    passPanel.classList.remove('hidden'); facePanel.classList.add('hidden');
  };

  document.getElementById('btnCapturar').onclick = () => cadastrar(false);
  btnFaceUnlock.onclick = unlockByFace;
  document.getElementById('btnPassUnlock').onclick = unlockByPass;
  document.getElementById('btnSetup').onclick = setup;

  // init
  avisar('/api/lock'); // enquanto esta tela está aberta, o Stream Deck fica bloqueado
  auth = loadAuth();
  if (auth) {
    modo.textContent = auth.descriptor ? 'Desbloqueie para continuar' : 'Cadastre seu rosto para entrar sem senha';
    setupPanel.classList.add('hidden');
    tabPass.classList.toggle('hidden', !auth.passHash);
    tabs.classList.remove('hidden');
    facePanel.classList.remove('hidden');
    passPanel.classList.add('hidden');
    if (!auth.passHash) { tabFace.classList.add('active'); }
    atualizarPainel();
    await startCam();
  } else {
    modo.textContent = 'Primeiro acesso — configure seu acesso';
    tabs.classList.add('hidden');
    facePanel.classList.add('hidden');
    passPanel.classList.add('hidden');
    setupPanel.classList.remove('hidden');
    await startCam();
  }
})();
