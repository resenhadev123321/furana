/* Furana: aba de configurações */
function _cfgInit() {
const T = window.Trabalho;
  const I = window.Icones || { svg: () => '', marca: () => '', persona: () => '', provedor: () => '' };
  const ic = (n, t) => I.svg(n, { tamanho: t || 15 });
  const br = (n, t) => I.marca(n, { tamanho: t || 18 });
  // Botão de olho: alterna a visibilidade do campo e o ícone.
  function ligarOlho(botao, input) {
    if (!botao || !input) return;
    botao.onclick = () => {
      const mostrar = input.type === 'password';
      input.type = mostrar ? 'text' : 'password';
      botao.innerHTML = ic(mostrar ? 'eye-off' : 'eye');
    };
  }
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let settings = { elevenlabs: [], gemini: '', openai: '', anthropic: '', agnes: '', cloudflareToken: '', cloudflareAccountId: '', tema: '', cor: '#b9a2ff', homeAssistant: { url: '', token: '' }, voicestudio: { ativo: false, url: 'http://127.0.0.1:3900', chave: 'local', voz: 'default', modelo: 'tts-1', formato: 'mp3', modo: 'rapido', passos: 16, velocidade: 1.05 }, porcupine: { ativo: false, accessKey: '', phrase: 'Furana', sensitivities: 0.5, modelo: '' }, sherpaonnx: { ativo: false, modeloDir: '', keywords: 'furana', numThreads: 2, threshold: 0.25 }, discord: { ativo: false, token: '', prefixo: '!furana ', canalId: '', status: { conectado: false, tag: '', erro: '' } } };
  let dirty = false, ultimaMudancaModeloEm = 0, timerAutoSave = null, filtroModelo = '';
  let secaoSel = 'aparencia';
  try { secaoSel = localStorage.getItem('furana-cfg-secao') || 'aparencia'; } catch {}
  let ha = { entidades: [], erro: '' }, haFiltro = '';
  let ww = { rodando: false, deteccoes: [], ambiente: null, erro: '' };
  let emailCarregado = false, contasEmail = [];

  async function carregarContas() {
    try {
      const r = await fetch('/api/email/contas');
      if (r.ok) { const j = await r.json(); contasEmail = j.contas || []; }
    } catch {}
    emailCarregado = true;
  }

  function renderizarEmailCard(root) {
    const el = root.querySelector('#cfg-email-card');
    if (!el) return;

    const PROVIDERS = [
      { v: 'gmail',   l: 'Gmail',          hint: 'Use uma senha de app do Google' },
      { v: 'outlook', l: 'Outlook/Hotmail', hint: 'Senha normal ou senha de app Microsoft' },
      { v: 'yahoo',   l: 'Yahoo Mail',      hint: 'Senha de app do Yahoo' },
      { v: 'icloud',  l: 'iCloud Mail',     hint: 'Senha de app da Apple' },
      { v: 'generico',l: 'Outro (IMAP)',     hint: 'Informe o host IMAP manualmente' },
    ];

    const listHtml = contasEmail.length
      ? contasEmail.map(c => `
        <div class="cfg-email-conta" data-email-id="${esc(c.id)}">
          <span class="cfg-email-ic">${ic('mail', 20)}</span>
          <div class="cfg-email-info">
            <b>${esc(c.nome)}</b><small>${esc(c.user)}</small>
          </div>
          <button type="button" class="cfg-email-btn-ver" data-id="${esc(c.id)}" title="Ver emails">${ic('inbox')} Ver</button>
          <button type="button" class="cfg-email-btn-rm" data-id="${esc(c.id)}" title="Remover conta" aria-label="Remover">${ic('x')}</button>
        </div>`).join('')
      : '<p class="cfg-help">Nenhuma conta conectada.</p>';

    const nomeAss = window.nomeAssistente || 'Furana';
    el.innerHTML = `
      <p class="cfg-help">Conecte sua caixa de entrada para que ${esc(nomeAss)} possa ler, resumir e responder emails por você.</p>
      <div class="cfg-email-lista">${listHtml}</div>

      <details class="cfg-email-form" id="cfg-email-form">
        <summary><b>+ Adicionar conta</b></summary>
        <div class="cfg-email-fields">
          <label class="cfg-label">Provedor
            <select class="cfg-input" id="cfg-email-tipo">
              ${PROVIDERS.map(p => `<option value="${p.v}">${p.l}</option>`).join('')}
            </select>
          </label>
          <label class="cfg-label">Nome da conta (apelido)
            <input type="text" class="cfg-input" id="cfg-email-nome" placeholder="ex: Trabalho, Pessoal…">
          </label>
          <label class="cfg-label">Endereço de email
            <input type="email" class="cfg-input" id="cfg-email-user" placeholder="voce@gmail.com" autocomplete="off">
          </label>
          <label class="cfg-label">Senha / senha de app
            <div class="cfg-key-row">
              <input type="password" class="cfg-input" id="cfg-email-pass" placeholder="Senha de app recomendada" autocomplete="off">
              <button type="button" class="cfg-eye" id="cfg-email-eye" title="Mostrar/ocultar">${ic('eye')}</button>
            </div>
          </label>
          <div id="cfg-email-host-extra" style="display:none">
            <label class="cfg-label">Host IMAP
              <input type="text" class="cfg-input" id="cfg-email-host" placeholder="imap.seudominio.com">
            </label>
            <label class="cfg-label">Porta IMAP
              <input type="number" class="cfg-input" id="cfg-email-port" placeholder="993" value="993">
            </label>
          </div>
          <div class="cfg-email-hint" id="cfg-email-hint"></div>
          <div style="display:flex;gap:8px;margin-top:8px">
            <button type="button" class="btn" id="cfg-email-testar">${ic('plug')} Testar conexão</button>
            <button type="button" class="btn pri" id="cfg-email-add">${ic('circle-check')} Conectar</button>
          </div>
          <div class="cfg-email-status" id="cfg-email-status"></div>
        </div>
      </details>`;

    // Mostrar/ocultar campo host para "generico"
    const tipoSel = el.querySelector('#cfg-email-tipo');
    const hostExtra = el.querySelector('#cfg-email-host-extra');
    const hintEl = el.querySelector('#cfg-email-hint');
    const setHint = () => {
      const p = PROVIDERS.find(x => x.v === tipoSel.value);
      hintEl.textContent = p?.hint || '';
      hostExtra.style.display = tipoSel.value === 'generico' ? '' : 'none';
    };
    tipoSel.onchange = setHint;
    setHint();

    // olho
    ligarOlho(el.querySelector('#cfg-email-eye'), el.querySelector('#cfg-email-pass'));

    const getForm = () => ({
      tipo: el.querySelector('#cfg-email-tipo').value,
      nome: el.querySelector('#cfg-email-nome').value.trim(),
      user: el.querySelector('#cfg-email-user').value.trim(),
      password: el.querySelector('#cfg-email-pass').value,
      hostCustom: el.querySelector('#cfg-email-host').value.trim(),
      portCustom: el.querySelector('#cfg-email-port').value.trim(),
    });
    const statusEl = el.querySelector('#cfg-email-status');
    const setStatus = (txt, ok) => {
      statusEl.textContent = txt;
      statusEl.style.color = ok ? 'var(--vd)' : 'var(--vm)';
    };

    // Testar conexão
    el.querySelector('#cfg-email-testar').onclick = async () => {
      setStatus('Testando conexão…', true);
      try {
        const r = await fetch('/api/email/testar', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(getForm()) });
        const j = await r.json();
        if (r.ok) setStatus('✓ Conexão bem-sucedida!', true);
        else setStatus('✗ ' + (j.error || 'falha'), false);
      } catch (e) { setStatus('✗ ' + e.message, false); }
    };

    // Adicionar conta
    el.querySelector('#cfg-email-add').onclick = async () => {
      const f = getForm();
      if (!f.user || !f.password) { setStatus('Preencha email e senha.', false); return; }
      setStatus('Conectando…', true);
      try {
        const r = await fetch('/api/email/contas', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(f) });
        const j = await r.json();
        if (r.ok) {
          setStatus('✓ Conta adicionada!', true);
          await carregarContas();
          renderizarEmailCard(root);
        } else { setStatus('✗ ' + (j.error || 'falha'), false); }
      } catch (e) { setStatus('✗ ' + e.message, false); }
    };

    // Remover conta
    el.querySelectorAll('.cfg-email-btn-rm').forEach(b => {
      b.onclick = async () => {
        if (!confirm('Remover esta conta de email?')) return;
        await fetch('/api/email/contas/' + encodeURIComponent(b.dataset.id), { method: 'DELETE' });
        await carregarContas();
        renderizarEmailCard(root);
      };
    });

    // Ver emails
    el.querySelectorAll('.cfg-email-btn-ver').forEach(b => {
      b.onclick = () => abrirVisualizadorEmail(b.dataset.id, root);
    });
  }

  async function abrirVisualizadorEmail(id, root) {
    const painel = root.querySelector('#cfg-email-painel');
    if (!painel) return;
    painel.innerHTML = '<div class="cfg-help">Carregando emails…</div>';
    painel.style.display = '';
    try {
      const r = await fetch('/api/email/inbox/' + encodeURIComponent(id) + '?limite=20');
      const j = await r.json();
      if (!r.ok) { painel.innerHTML = `<div class="cfg-email-status" style="color:var(--vm)">Erro: ${esc(j.error)}</div>`; return; }
      const emails = j.emails || [];
      painel.innerHTML = `
        <div class="cfg-email-painel-head">
          <b>${ic('inbox')} Caixa de entrada</b>
          <button type="button" class="cfg-eye" id="cfg-email-painel-fechar" title="Fechar">${ic('x')}</button>
        </div>
        <div class="cfg-email-lista-msgs">
          ${emails.length ? emails.map(e => `
            <div class="cfg-email-msg ${e.lido ? '' : 'nao-lido'}" data-uid="${e.uid}" data-id="${esc(id)}">
              <div class="cfg-email-msg-head">
                <span class="cfg-email-de">${esc(e.de || '?')}</span>
                <span class="cfg-email-data">${esc(String(e.data).slice(0, 16))}</span>
              </div>
              <div class="cfg-email-assunto">${esc(e.assunto)}</div>
              ${e.corpo ? `<div class="cfg-email-corpo">${esc(e.corpo)}</div>` : ''}
            </div>`).join('') : '<p class="cfg-help">Caixa vazia.</p>'}
        </div>`;
      painel.querySelector('#cfg-email-painel-fechar').onclick = () => { painel.style.display = 'none'; painel.innerHTML = ''; };
      // Marcar como lido ao clicar
      painel.querySelectorAll('.cfg-email-msg.nao-lido').forEach(m => {
        m.onclick = async () => {
          await fetch('/api/email/lido/' + encodeURIComponent(m.dataset.id), {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ uid: +m.dataset.uid }),
          });
          m.classList.remove('nao-lido');
        };
      });
    } catch (e) { painel.innerHTML = `<div class="cfg-email-status" style="color:var(--vm)">Erro: ${esc(e.message)}</div>`; }
  }

  function card(titulo, icone, corpo, selo = '') {
    return `<section class="cfg-card">
      <header class="cfg-card-head"><span class="cfg-ic">${icone}</span><h3>${esc(titulo)}</h3>${selo ? ' ' + selo : ''}</header>
      <div class="cfg-card-body">${corpo}</div>
    </section>`;
  }

  function desenhar() {
    const root = $('#cfg');
    if (!root) return;
    const temaAtual = document.body.dataset.tema === 'claro' ? 'claro' : 'escuro';
    const corAtual = localStorage.getItem('furana-cor') || settings.cor || '#b9a2ff';
    const xiCount = (settings.elevenlabs || []).filter(Boolean).length;

    // garante 15 slots (preenchidos com as chaves existentes + vazios)
    const slots = [...(settings.elevenlabs || [])];
    while (slots.length < 15) slots.push('');

    const xiHtml = slots.map((k, i) => `
      <div class="cfg-key-row">
        <span class="cfg-key-num">${i + 1}</span>
        <input type="password" class="cfg-input cfg-key" data-xi="${i}" value="${esc(k)}" placeholder="sk_…  (chave ${i + 1}${i === 0 ? ' — principal' : ''})" autocomplete="off" spellcheck="false">
        <button type="button" class="cfg-eye" data-eye="${i}" title="Mostrar/ocultar" aria-label="Mostrar/ocultar chave">${ic('eye')}</button>
      </div>`).join('');

    const fastHtml = (id, label, desc, icon, valor, placeholder) => `
      <div class="cfg-fast">
        <div class="cfg-fast-head">
          <span class="cfg-fast-ic">${icon}</span>
          <div><b>${label}</b><small>${desc}</small></div>
          ${valor ? '<span class="cfg-badge ok">configurada</span>' : '<span class="cfg-badge off">não configurada</span>'}
        </div>
        <div class="cfg-key-row">
          <input type="${id === 'gemini' ? 'text' : 'password'}" class="cfg-input cfg-fast-key" data-fast="${id}" value="${esc(valor)}" placeholder="${placeholder}" autocomplete="off" spellcheck="false">
          <button type="button" class="cfg-eye" data-fast-eye="${id}" title="Mostrar/ocultar" aria-label="Mostrar/ocultar">${ic('eye')}</button>
        </div>
      </div>`;

    const cfgHA = Object.assign({ url: '', token: '' }, settings.homeAssistant || {});
    const cfgDiscord = Object.assign({ ativo: false, token: '', prefixo: '!furana ', canalId: '' }, settings.discord || {});
    const stDiscord = Object.assign({ conectado: false, tag: '', erro: '' }, (settings.discord && settings.discord.status) || {});
    const cfgWw = Object.assign({ ativo: false, modelos: ['hey_jarvis'], limiar: 0.5, python: '', framework: 'onnx', dispositivo: '' }, settings.wakeword || {});
    const cfgVs = Object.assign({ ativo: false, url: 'http://127.0.0.1:3900', chave: 'local', voz: 'default', modelo: 'tts-1', formato: 'mp3', modo: 'rapido', passos: 16, velocidade: 1.05 }, settings.voicestudio || {});
    const ha = { entidades: [], erro: '' };
    const ww = { rodando: false, deteccoes: [], ambiente: null, erro: '' };

    root.innerHTML = `
      <div class="cfg">
        <h2>Configurações</h2>
        <p class="cfg-help">Tema, voz (ElevenLabs) e APIs rápidas. As mudanças são salvas no servidor e aplicadas na hora.</p>

        <div class="cfg-secoes">
          <button type="button" class="cfg-secao-btn ${secaoSel === 'aparencia' ? 'on' : ''}" data-secao="aparencia">${ic('palette')} Aparência</button>
          <button type="button" class="cfg-secao-btn ${secaoSel === 'assistente' ? 'on' : ''}" data-secao="assistente">${ic('drama')} Assistente</button>
          <button type="button" class="cfg-secao-btn ${secaoSel === 'voz' ? 'on' : ''}" data-secao="voz">${ic('mic')} Voz</button>
          <button type="button" class="cfg-secao-btn ${secaoSel === 'modelos' ? 'on' : ''}" data-secao="modelos">${ic('brain')} Modelos</button>
          <button type="button" class="cfg-secao-btn ${secaoSel === 'integracoes' ? 'on' : ''}" data-secao="integracoes">${ic('plug')} Integrações</button>
          <button type="button" class="cfg-secao-btn ${secaoSel === 'email' ? 'on' : ''}" data-secao="email">${ic('mail')} E-mail</button>
          <button type="button" class="cfg-secao-btn ${secaoSel === 'sistema' ? 'on' : ''}" data-secao="sistema">${ic('rocket')} Sistema</button>
        </div>

        <div class="cfg-secao ${secaoSel === 'aparencia' ? 'ativa' : ''}" data-secao="aparencia">
        ${card('Aparência', ic('palette', 18), `
          <div class="cfg-theme">
            <button type="button" class="cfg-theme-btn ${temaAtual === 'escuro' ? 'on' : ''}" data-tema="escuro"><b>Escuro</b><small>padrão</small></button>
            <button type="button" class="cfg-theme-btn ${temaAtual === 'claro' ? 'on' : ''}" data-tema="claro"><b>Claro</b><small>diurno</small></button>
          </div>
          <div class="cfg-color">
            <span class="cfg-color-label">Cor de destaque</span>
            <div class="cfg-color-palette">
              ${['#b9a2ff','#ff6b9d','#4ade80','#60a5fa','#fbbf24','#f87171','#a78bfa','#34d399'].map(c => `<button type="button" class="cfg-color-swatch ${corAtual === c ? 'on' : ''}" data-cor="${c}" style="background:${c}" title="${c}"></button>`).join('')}
              <input type="color" class="cfg-color-custom" id="cfg-cor-custom" value="${esc(corAtual)}" title="Cor personalizada">
            </div>
          </div>
        `)}

        </div>

        <div class="cfg-secao ${secaoSel === 'assistente' ? 'ativa' : ''}" data-secao="assistente">
        ${card('Personalidade — ' + ((settings.personalidades || []).find(p => p.id === (settings.personalidade || 'furana'))?.nome || window.nomeAssistente || 'Furana'), ic('drama', 18), `
          <div class="cfg-personalidades">
            ${(settings.personalidades || []).map(p => `
              <label class="cfg-pers ${settings.personalidade === p.id ? 'on' : ''}">
                <input type="radio" name="cfg-pers" value="${esc(p.id)}" ${settings.personalidade === p.id ? 'checked' : ''}>
                <span class="cfg-pers-emoji">${I.persona(p.id)}</span>
                <span class="cfg-pers-info"><b>${esc(p.nome)}</b><small>${esc(p.especialidade)}</small>${p.falaInicial ? `<small class="cfg-pers-fala" style="display:block;margin-top:3px;opacity:.75;font-style:italic">“${esc(p.falaInicial)}”</small>` : ''}</span>
                <span class="cfg-pers-voz">voz dedicada</span>
              </label>
            `).join('')}
          </div>
        `)}

        </div>

        <div class="cfg-secao ${secaoSel === 'voz' ? 'ativa' : ''}" data-secao="voz">
        ${card('Voz — ElevenLabs (até 15 chaves)', br('elevenlabs', 18), `
          <p class="cfg-help">Furana usa a primeira chave disponível e passa para a próxima quando os créditos acabam. Cole até 15 chaves (uma por linha).</p>
          <div class="cfg-xi-list">${xiHtml}</div>
          <div class="cfg-help">${xiCount} chaves ativas</div>
        `)}

        ${card('Voz local — VoiceStudio (fallback do ElevenLabs)', ic('audio-lines', 18), `
          <p class="cfg-help">Quando as chaves do ElevenLabs não têm créditos ou internet, a Furana pode usar o <b>VoiceStudio</b> rodando localmente (TTS OpenAI-compatível em <code>http://127.0.0.1:3900</code>). Configure-o no <b>modo rápido</b> (preset Fast, 16 passos) para respostas em segundos.</p>
          <label class="cfg-label"><input type="checkbox" id="cfg-vs-ativo" ${cfgVs.ativo ? 'checked' : ''}> Ativar VoiceStudio como voz local</label>
          <label class="cfg-label">URL do VoiceStudio
            <input type="url" class="cfg-input" id="cfg-vs-url" placeholder="http://127.0.0.1:3900" value="${esc(cfgVs.url || '')}" autocomplete="off" spellcheck="false">
          </label>
          <label class="cfg-label">Chave (local)
            <input type="text" class="cfg-input" id="cfg-vs-chave" placeholder="local" value="${esc(cfgVs.chave || 'local')}" autocomplete="off" spellcheck="false">
          </label>
          <label class="cfg-label">Voz
            <input type="text" class="cfg-input" id="cfg-vs-voz" placeholder="default" value="${esc(cfgVs.voz || 'default')}" autocomplete="off" spellcheck="false">
          </label>
          <label class="cfg-label">Modo
            <select class="cfg-input" id="cfg-vs-modo">
              <option value="rapido" ${cfgVs.modo === 'rapido' ? 'selected' : ''}>Rápido (16 passos — recomendado)</option>
              <option value="equilibrado" ${cfgVs.modo === 'equilibrado' ? 'selected' : ''}>Equilibrado (32 passos)</option>
            </select>
          </label>
          <label class="cfg-label">Passos (0 = preset do modo)
            <input type="number" class="cfg-input" id="cfg-vs-passos" min="0" max="64" value="${esc(String(cfgVs.passos || 0))}">
          </label>
          <div class="cfg-ext-actions">
            <button type="button" class="btn" id="cfg-vs-testar">${ic('plug')} Testar VoiceStudio</button>
            <button type="button" class="btn pri" id="cfg-vs-salvar">${ic('save')} Salvar</button>
            <span class="cfg-help cfg-ext-status" id="cfg-vs-status" style="margin:0"></span>
          </div>
          <audio id="cfg-vs-audio" controls style="width:100%;margin-top:8px;display:none"></audio>
        `)}

        </div>

        <div class="cfg-secao ${secaoSel === 'modelos' ? 'ativa' : ''}" data-secao="modelos">
        ${card('APIs rápidas (modelos)', ic('zap', 18), `
          <p class="cfg-help">Chaves para os modelos rápidas usados por ${esc(window.nomeAssistente || 'Furana')}. Se já houver uma chave configurada (via .env ou servidor), ela aparece abaixo.</p>
          ${fastHtml('gemini', 'Gemini', 'Google — rápido e multimodal', br('gemini', 22), settings.gemini, 'AIza… / AQ.…')}
          ${fastHtml('openai', 'GPT (OpenAI)', 'OpenAI — GPT-4o e família', br('openai', 22), settings.openai, 'sk-…')}
          ${fastHtml('anthropic', 'Claude (Anthropic)', 'Anthropic — Claude', br('anthropic', 22), settings.anthropic, 'sk-ant-…')}
        `)}

        ${card('Provedores externos — Agnes AI e Cloudflare', ic('cloud', 18), `
          <p class="cfg-help">Conecte modelos na nuvem por API compatível com OpenAI. As chaves digitadas abaixo são <b>salvas automaticamente</b> ao digitar, colar ou clicar em Testar/Salvar, e os modelos entram na fila e no seletor da caixa de chat na hora.</p>
          <div class="cfg-fast">
            <div class="cfg-fast-head">
              <span class="cfg-fast-ic">${br('agnes', 22)}</span>
              <div><b>Agnes AI</b><small>Agnes 3.0 / 2.5 — texto, imagem e raciocínio</small></div>
              <span class="cfg-badge ${settings.agnes ? 'ok' : 'off'}" data-ext-badge="agnes">${settings.agnes ? 'configurada' : 'não configurada'}</span>
            </div>
            <div class="cfg-key-row">
              <input type="password" class="cfg-input" data-ext="agnes" value="${esc(settings.agnes)}" placeholder="sk-… (AGNES_API_KEY)" autocomplete="off" spellcheck="false">
              <button type="button" class="cfg-eye" data-ext-eye="agnes" title="Mostrar/ocultar" aria-label="Mostrar/ocultar chave">${ic('eye')}</button>
            </div>
            <div class="cfg-ext-actions">
              <button type="button" class="btn" data-ext-test="agnes">${ic('plug')} Testar e salvar Agnes</button>
              <span class="cfg-help cfg-ext-status" data-ext-status="agnes" style="margin:0"></span>
            </div>
          </div>
          <div class="cfg-fast">
            <div class="cfg-fast-head">
              <span class="cfg-fast-ic">${br('cloudflare', 22)}</span>
              <div><b>Cloudflare Workers AI</b><small>Llama, Qwen, DeepSeek, GLM, GPT-OSS e geração de imagem (Flux / SDXL)</small></div>
              <span class="cfg-badge ${(settings.cloudflareToken && settings.cloudflareAccountId) ? 'ok' : 'off'}" data-ext-badge="cloudflare">${(settings.cloudflareToken && settings.cloudflareAccountId) ? 'configurado' : 'não configurado'}</span>
            </div>
            <div class="cfg-key-row">
              <input type="text" class="cfg-input" data-ext="cloudflareAccountId" value="${esc(settings.cloudflareAccountId)}" placeholder="Account ID (CLOUDFLARE_ACCOUNT_ID)" autocomplete="off" spellcheck="false">
            </div>
            <div class="cfg-key-row">
              <input type="password" class="cfg-input" data-ext="cloudflareToken" value="${esc(settings.cloudflareToken)}" placeholder="API Token (CLOUDFLARE_API_TOKEN)" autocomplete="off" spellcheck="false">
              <button type="button" class="cfg-eye" data-ext-eye="cloudflareToken" title="Mostrar/ocultar" aria-label="Mostrar/ocultar token">${ic('eye')}</button>
            </div>
            <div class="cfg-ext-actions">
              <button type="button" class="btn" data-ext-test="cloudflare">${ic('plug')} Testar e salvar Cloudflare</button>
              <span class="cfg-help cfg-ext-status" data-ext-status="cloudflare" style="margin:0"></span>
            </div>
          </div>
          <div class="cfg-ext-actions" style="margin-top:8px;justify-content:space-between">
            <button type="button" class="btn pri" id="cfg-ext-salvar">${ic('save')} Salvar chaves agora</button>
            <span class="cfg-help cfg-ext-status" id="cfg-ext-save-status" style="margin:0"></span>
          </div>
        `)}

        ${card('Modelos de IA (OpenCode + Agnes + Cloudflare)', ic('brain', 18), `
          <p class="cfg-help">Selecione os modelos que ${esc(window.nomeAssistente || 'Furana')} pode usar. Todo modelo marcado aqui é salvo automaticamente na hora e aparece no seletor de modelos da caixa de chat. Você também pode clicar em <b>Usar no chat</b> para definir o modelo ativo imediatamente.</p>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:6px">
            <input type="search" id="cfg-modelo-filtro" class="cfg-input" placeholder="Filtrar modelos (ex: gemini, deepseek, agnes, cloudflare…)" value="${esc(filtroModelo)}" autocomplete="off" spellcheck="false" style="padding:7px 10px;font-size:12px;flex:1 1 220px">
            <button type="button" class="btn" id="cfg-modelo-padrao" style="padding:6px 10px;font-size:11.5px">Recomendados</button>
            <button type="button" class="btn" id="cfg-modelo-limpar" style="padding:6px 10px;font-size:11.5px">Limpar</button>
            <span class="cfg-help" id="cfg-modelo-contagem" style="margin:0;white-space:nowrap">${(settings.modelosPreferidos || []).length} selecionado(s)</span>
          </div>
          <div class="cfg-modelos-lista" id="cfg-modelos-lista">
            ${(settings.modelosDisponiveis || []).map(m => {
              const selecionado = (settings.modelosPreferidos || []).includes(m);
              const ativoChat = (settings.modeloAtivoChat || window.modeloChatAtual || '') === m;
              const meta = (settings.provedoresExternos || []).find(x => x.id === m);
              const prov = meta?.provedor === 'agnes' ? 'Agnes AI' : meta?.provedor === 'cloudflare' ? 'Cloudflare' : '';
              const semChave = meta && !meta.disponivel;
              return `<label class="cfg-modelo ${selecionado ? 'on' : ''}" data-modelo-row="${esc(m)}"${meta ? ` title="${esc(meta.nome)}${semChave ? ' — configure a chave em Provedores externos' : ''}"` : ''}>
                <input type="checkbox" data-modelo="${esc(m)}" ${selecionado ? 'checked' : ''}>
                <span class="cfg-modelo-logo">${I.provedor(m)}</span>
                <span class="cfg-modelo-nome">${esc(m)}</span>
                ${prov ? `<span class="cfg-modelo-prov${semChave ? ' off' : ''}">${esc(prov + (semChave ? ' · sem chave' : ''))}</span>` : ''}
                <button type="button" class="btn ${ativoChat ? 'pri' : ''}" data-usar-modelo="${esc(m)}" style="padding:3px 9px;font-size:10.5px;flex:none">${ativoChat ? 'Ativo no chat' : 'Usar no chat'}</button>
              </label>`;
            }).join('') || '<p class="cfg-help">Nenhum modelo descoberto ainda. Abra a aba Núcleo → Modelos.</p>'}
          </div>
          <span class="cfg-help" id="cfg-modelo-save-status" style="display:block;margin-top:6px"></span>
        `)}

        ${card('Kimi K3 — inferência local (2.78T parâmetros)', br('kimi', 18), `
          <p class="cfg-help">Modelo <b>Kimi K3</b> rodando localmente em C (sem GPU, sem framework). Requer o binário <code>k3</code> e o checkpoint (~1.5 TB). Repositório: <a href="https://github.com/FareedKhan-dev/kimi-k3-in-c" target="_blank" rel="noopener">kimi-k3-in-c</a>.</p>
          <div class="cfg-ext-actions">
            <button type="button" class="btn" id="cfg-k3-status">${ic('search')} Verificar disponibilidade</button>
            <span class="cfg-help cfg-ext-status" id="cfg-k3-status-txt" style="margin:0"></span>
          </div>
          <p class="cfg-help" style="margin:8px 0 0">Para baixar o modelo: <code>scripts/download-kimi-k3.sh</code>. O binário já foi compilado em <code>kimi-k3-in-c/bin/k3</code>.</p>
        `)}

        </div>

        <div class="cfg-secao ${secaoSel === 'integracoes' ? 'ativa' : ''}" data-secao="integracoes">
        ${card('Home Assistant', br('homeassistant', 18), `
          <p class="cfg-help">Conecte a sua instalação do <b>Home Assistant</b> (home-assistant/core) para ver e controlar luzes, tomadas, cenas e scripts pela Furana. Crie um <b>token de longa duração</b> no seu perfil: Perfil → Tokens de acesso.</p>
          <label class="cfg-label">URL da instalação
            <input type="url" class="cfg-input" id="cfg-ha-url" placeholder="http://homeassistant.local:8123" value="${esc(cfgHA.url || '')}" autocomplete="off" spellcheck="false">
          </label>
          <label class="cfg-label">Token de acesso
            <div class="cfg-key-row">
              <input type="password" class="cfg-input" id="cfg-ha-token" placeholder="eyJ0eXAiOiJKV1Qi…" value="${esc(cfgHA.token || '')}" autocomplete="off" spellcheck="false">
              <button type="button" class="cfg-eye" id="cfg-ha-eye" title="Mostrar/ocultar" aria-label="Mostrar/ocultar token">${ic('eye')}</button>
            </div>
          </label>
          <div class="cfg-ext-actions">
            <button type="button" class="btn" id="cfg-ha-testar">${ic('plug')} Testar conexão</button>
            <button type="button" class="btn pri" id="cfg-ha-salvar">${ic('save')} Salvar e conectar</button>
            <span class="cfg-help cfg-ext-status" id="cfg-ha-status"></span>
          </div>
        `)}

        ${card('Discord — bot individual', br('discord', 18), `
          <p class="cfg-help">Cada pessoa usa o <b>próprio bot</b>. Crie um aplicativo em <a href="https://discord.com/developers/applications" target="_blank" rel="noopener">discord.com/developers/applications</a>, abra <b>Bot</b>, ative o <b>Message Content Intent</b>, copie o token e convide o bot para o seu servidor.</p>
          <label class="cfg-label">Token do bot
            <div class="cfg-key-row">
              <input type="password" class="cfg-input" id="cfg-dc-token" placeholder="token do seu bot" value="${esc(cfgDiscord.token || '')}" autocomplete="off" spellcheck="false">
              <button type="button" class="cfg-eye" id="cfg-dc-eye" title="Mostrar/ocultar" aria-label="Mostrar/ocultar token">${ic('eye')}</button>
            </div>
          </label>
          <label class="cfg-label">Prefixo dos comandos
            <input type="text" class="cfg-input" id="cfg-dc-prefixo" placeholder="!furana " value="${esc(cfgDiscord.prefixo || '!furana ')}" autocomplete="off" spellcheck="false">
          </label>
          <label class="cfg-label">ID do canal (opcional)
            <input type="text" class="cfg-input" id="cfg-dc-canal" placeholder="Deixe vazio para responder em qualquer canal" value="${esc(cfgDiscord.canalId || '')}" autocomplete="off" spellcheck="false">
          </label>
          <label style="display:flex;align-items:center;gap:10px;cursor:pointer;margin:6px 0">
            <input type="checkbox" id="cfg-dc-ativo" ${cfgDiscord.ativo ? 'checked' : ''} style="width:auto;margin:0">
            <span>Ativar bot do Discord</span>
          </label>
          <div class="cfg-ext-actions">
            <button type="button" class="btn pri" id="cfg-dc-salvar">${ic('save')} Salvar e conectar</button>
            <button type="button" class="btn" id="cfg-dc-parar">${ic('circle-x')} Desconectar</button>
            <span class="cfg-help cfg-ext-status" id="cfg-dc-status" style="color:${stDiscord.conectado ? 'var(--vd)' : (stDiscord.erro ? 'var(--vm)' : 'var(--mu)')}">${esc(stDiscord.conectado ? 'Conectado como ' + (stDiscord.tag || 'bot') : (stDiscord.erro || (cfgDiscord.ativo ? 'Desconectado' : 'Bot desativado')))}</span>
          </div>
          <p class="cfg-help" style="margin:8px 0 0">No convite, use os escopos <code>bot</code> e <code>applications.commands</code>. O bot responde a mensagens com o prefixo ou que mencionem ele.</p>
        `)}

        ${card('Picovoice Porcupine — wake word "Furana"', br('picovoice', 18), `
          <p class="cfg-help">Wake word customizado via <b>Picovoice Porcupine</b> (treina "Furana" de verdade). Requer uma <b>Access Key gratuita</b> de <a href="https://console.picovoice.ai/" target="_blank" rel="noopener">console.picovoice.ai</a>.</p>
          <label class="cfg-label">Access Key do Picovoice
            <input type="password" class="cfg-input" id="cfg-pp-accesskey" placeholder="sua access key" value="${esc((settings.porcupine || {}).accessKey || '')}" autocomplete="off" spellcheck="false">
          </label>
          <label class="cfg-label">Frase de ativação
            <input type="text" class="cfg-input" id="cfg-pp-phrase" placeholder="Furana" value="${esc((settings.porcupine || {}).phrase || 'Furana')}" autocomplete="off" spellcheck="false">
          </label>
          <label class="cfg-label">Sensibilidade (0–1)
            <input type="number" class="cfg-input" id="cfg-pp-sens" min="0" max="1" step="0.05" value="${esc(String((settings.porcupine || {}).sensitivities ?? 0.5))}">
          </label>
          <div class="cfg-ext-actions">
            <button type="button" class="btn" id="cfg-pp-treinar">${ic('brain')} Treinar wake word "Furana"</button>
            <button type="button" class="btn" id="cfg-pp-testar">${ic('search')} Testar (5 s)</button>
            <span class="cfg-help cfg-ext-status" id="cfg-pp-status" style="margin:0"></span>
          </div>
        `)}

        ${card('sherpa-onnx — reconhecimento offline + wake word', ic('audio-lines', 18), `
          <p class="cfg-help">Toolkit de reconhecimento de fala <b>offline</b> (k2-fsa/sherpa-onnx). Suporta keyword spotting (wake word) e ASR sem internet. Requer os arquivos de modelo baixados.</p>
          <label class="cfg-label">Diretório dos modelos (tokens.txt, encoder*.onnx, decoder*.onnx, joiner*.onnx)
            <input type="text" class="cfg-input" id="cfg-sh-modelodir" placeholder="/caminho/para/modelos" value="${esc((settings.sherpaonnx || {}).modeloDir || '')}" autocomplete="off" spellcheck="false">
          </label>
          <label class="cfg-label">Palavras-chave (separadas por espaço)
            <input type="text" class="cfg-input" id="cfg-sh-keywords" placeholder="furana" value="${esc((settings.sherpaonnx || {}).keywords || 'furana')}" autocomplete="off" spellcheck="false">
          </label>
          <label class="cfg-label">Limiar (0.05–1.0)
            <input type="number" class="cfg-input" id="cfg-sh-threshold" min="0.05" max="1" step="0.05" value="${esc(String((settings.sherpaonnx || {}).threshold ?? 0.25))}">
          </label>
          <div class="cfg-ext-actions">
            <button type="button" class="btn" id="cfg-sh-verificar">${ic('search')} Verificar instalação</button>
            <button type="button" class="btn" id="cfg-sh-testar">${ic('mic')} Testar (5 s)</button>
            <span class="cfg-help cfg-ext-status" id="cfg-sh-status" style="margin:0"></span>
          </div>
          <p class="cfg-help" style="margin:8px 0 0">Baixe os modelos em <a href="https://github.com/k2-fsa/sherpa-onnx/releases" target="_blank" rel="noopener">github.com/k2-fsa/sherpa-onnx/releases</a> (ex.: <code>sherpa-onnx-kws-zipformer-wenetspeech-3.3M</code>).</p>
        `)}

        ${card('LocalSend — compartilhamento de arquivos na rede local', br('localsend', 18), `
          <p class="cfg-help">Binário <code>localsend-cli</code> instalado em <code>~/.local/bin</code>. Permite enviar arquivos, pastas ou texto para outros dispositivos na mesma rede local (alternativa ao AirDrop).</p>
          <div class="cfg-ext-actions">
            <button type="button" class="btn" id="cfg-ls-status">${ic('plug')} Verificar status</button>
            <span class="cfg-help cfg-ext-status" id="cfg-ls-status-txt" style="margin:0"></span>
          </div>
          <p class="cfg-help" style="margin:8px 0 0">Comandos: <code>localsend-cli send --to ALIAS_OU_IP ARQUIVO</code> · <code>localsend-cli send --text "mensagem"</code>. Peça à Furana para enviar arquivos e ela executa via bash/curl.</p>
        `)}

        ${card('Mickey — KVM (teclado/mouse entre PCs)', ic('mouse-pointer', 18), `
          <p class="cfg-help">Binário <code>mickey</code> instalado em <code>~/.local/bin</code>. Compartilha um único teclado/mouse entre vários PCs da rede local, com clipboard compartilhado.</p>
          <div class="cfg-ext-actions">
            <button type="button" class="btn" id="cfg-mk-status">${ic('plug')} Verificar status</button>
            <button type="button" class="btn pri" id="cfg-mk-discover">${ic('search')} Descobrir PCs</button>
            <span class="cfg-help cfg-ext-status" id="cfg-mk-status-txt" style="margin:0"></span>
          </div>
          <p class="cfg-help" style="margin:8px 0 0">Comandos: <code>mickey status</code> · <code>mickey peers</code> · <code>mickey go NOME</code> · <code>mickey home</code>. Para ativar, rode <code>mickey run</code> (ou <code>mickey start</code>) em cada PC.</p>
        `)}

        </div>

        <div class="cfg-secao ${secaoSel === 'email' ? 'ativa' : ''}" data-secao="email">
        ${card('Emails', ic('mail', 18), `<div id="cfg-email-card"><div class="cfg-help">Carregando…</div></div><div id="cfg-email-painel" style="display:none"></div>`)}

        </div>

        <div class="cfg-secao ${secaoSel === 'sistema' ? 'ativa' : ''}" data-secao="sistema">
        ${card('Inicialização do PC', ic('rocket', 18), `
          <label style="display:flex;align-items:center;gap:10px;cursor:pointer">
            <input type="checkbox" id="cfg-iniciar-ao-ligar" ${settings.abrirJanelaAoIniciar ? 'checked' : ''}>
            <span>Abrir a Furana automaticamente ao ligar o computador (com a janela visível)</span>
          </label>
          <p class="cfg-help">Na próxima inicialização do PC, a Furana abrirá sozinha. Desmarque para desativar.</p>
        `)}

        </div>

        <div class="cfg-actions">
          <button type="button" class="btn pri" id="cfg-salvar">${ic('save')} Salvar alterações</button>
          <span class="cfg-status" id="cfg-status"></span>
        </div>
      </div>`;

    // tema
    root.querySelectorAll('[data-tema]').forEach(b => b.onclick = () => {
      const t = b.dataset.tema;
      if (window.FuranaUI?.aplicarTema) FuranaUI.aplicarTema(t);
      else document.body.dataset.tema = t;
      settings.tema = t;
      dirty = true;
      desenhar();
    });
    // paleta de cores
    root.querySelectorAll('[data-cor]').forEach(b => b.onclick = () => {
      document.querySelectorAll('[data-cor].on').forEach(x => x.classList.remove('on'));
      b.classList.add('on');
      dirty = true;
    });
    // personalidade (aplica e salva imediatamente ao clicar)
    root.querySelectorAll('input[name="cfg-pers"]').forEach(inp => {
      inp.onchange = async () => {
        sincronizarCamposDoDOM(root);
        settings.personalidade = inp.value;
        const pObj = (settings.personalidades || []).find(x => x.id === inp.value);
        if (pObj && typeof window.aplicarNomeAssistente === 'function') {
          window.aplicarNomeAssistente(pObj.nome, pObj);
        }
        desenhar();
        try {
          await fetch('/api/settings', {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              personalidade: inp.value,
              agnes: settings.agnes,
              cloudflareToken: settings.cloudflareToken,
              cloudflareAccountId: settings.cloudflareAccountId,
            }),
          });
          const st = root.querySelector('#cfg-status');
          if (st) { st.textContent = `✓ Assistente ativo: ${pObj?.nome || inp.value}`; st.style.color = 'var(--vd)'; }
          if (typeof window.saudarPersonalidade === 'function') window.saudarPersonalidade(inp.value);
        } catch {}
      };
    });

    // olho (mostrar/ocultar) para ElevenLabs
    root.querySelectorAll('[data-eye]').forEach(b => {
      ligarOlho(b, root.querySelector(`[data-xi="${b.dataset.eye}"]`));
    });
    // olho para fast APIs
    root.querySelectorAll('[data-fast-eye]').forEach(b => {
      ligarOlho(b, root.querySelector(`[data-fast="${b.dataset.fastEye}"]`));
    });
    // olho dos provedores externos
    root.querySelectorAll('[data-ext-eye]').forEach(b => {
      ligarOlho(b, root.querySelector(`[data-ext="${b.dataset.extEye}"]`));
    });
    // olho do Home Assistant
    ligarOlho(root.querySelector('#cfg-ha-eye'), root.querySelector('#cfg-ha-token'));

    // Discord — bot individual
    ligarOlho(root.querySelector('#cfg-dc-eye'), root.querySelector('#cfg-dc-token'));
    const bDcSalvar = root.querySelector('#cfg-dc-salvar');
    const bDcParar = root.querySelector('#cfg-dc-parar');
    const dcStatus = root.querySelector('#cfg-dc-status');
    if (bDcSalvar) bDcSalvar.onclick = async () => {
      const token = root.querySelector('#cfg-dc-token')?.value.trim() || '';
      const prefixo = root.querySelector('#cfg-dc-prefixo')?.value.trim() || '!furana ';
      const canalId = root.querySelector('#cfg-dc-canal')?.value.trim() || '';
      const ativo = Boolean(root.querySelector('#cfg-dc-ativo')?.checked);
      bDcSalvar.disabled = true;
      if (dcStatus) { dcStatus.textContent = ativo ? 'Conectando…' : 'Salvando…'; dcStatus.style.color = 'var(--mu)'; }
      try {
        const r = await fetch('/api/settings', {
          method: 'PUT', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ discord: { ativo, token, prefixo, canalId } }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'falha ' + r.status);
        const st = (j.discord && j.discord.status) || {};
        settings.discord = Object.assign({}, settings.discord, { ativo, token, prefixo, canalId, status: st });
        if (dcStatus) {
          dcStatus.textContent = st.conectado ? 'Conectado como ' + (st.tag || 'bot') : (st.erro || (ativo ? 'Desconectado' : 'Bot desativado.'));
          dcStatus.style.color = st.conectado ? 'var(--vd)' : (st.erro ? 'var(--vm)' : 'var(--mu)');
        }
      } catch (e) {
        if (dcStatus) { dcStatus.textContent = 'Erro: ' + e.message; dcStatus.style.color = 'var(--vm)'; }
      } finally {
        bDcSalvar.disabled = false;
      }
    };
    if (bDcParar) bDcParar.onclick = async () => {
      bDcParar.disabled = true;
      if (dcStatus) { dcStatus.textContent = 'Desconectando…'; dcStatus.style.color = 'var(--mu)'; }
      try {
        const r = await fetch('/api/discord/parar', { method: 'POST' });
        const st = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(st.error || 'falha ' + r.status);
        settings.discord = Object.assign({}, settings.discord, { status: st });
        if (dcStatus) { dcStatus.textContent = 'Bot desconectado.'; dcStatus.style.color = 'var(--mu)'; }
      } catch (e) {
        if (dcStatus) { dcStatus.textContent = 'Erro: ' + e.message; dcStatus.style.color = 'var(--vm)'; }
      } finally {
        bDcParar.disabled = false;
      }
    };

    function sincronizarCamposDoDOM(rEl) {
      if (!rEl) return;
      const xiInps = [...rEl.querySelectorAll('[data-xi]')];
      if (xiInps.length) settings.elevenlabs = xiInps.map(i => i.value.trim()).filter(Boolean);
      for (const k of ['gemini', 'openai', 'anthropic']) {
        const el = rEl.querySelector(`[data-fast="${k}"]`);
        if (el) settings[k] = el.value.trim();
      }
      for (const k of ['agnes', 'cloudflareToken', 'cloudflareAccountId']) {
        const el = rEl.querySelector(`[data-ext="${k}"]`);
        if (el) settings[k] = el.value.trim();
      }
      try {
        localStorage.setItem('furana-ext-keys', JSON.stringify({
          agnes: settings.agnes || '',
          cloudflareToken: settings.cloudflareToken || '',
          cloudflareAccountId: settings.cloudflareAccountId || '',
        }));
      } catch {}
    }

    function atualizarSelosExternos(rEl) {
      if (Array.isArray(settings.provedoresExternos)) {
        settings.provedoresExternos = settings.provedoresExternos.map(m => {
          const disp = m.provedor === 'agnes' ? Boolean(settings.agnes)
            : m.provedor === 'cloudflare' ? Boolean(settings.cloudflareToken && settings.cloudflareAccountId)
            : m.disponivel;
          return Object.assign({}, m, { disponivel: disp });
        });
      }
      if (rEl) {
        const bAg = rEl.querySelector('[data-ext-badge="agnes"]');
        if (bAg) {
          bAg.className = 'cfg-badge ' + (settings.agnes ? 'ok' : 'off');
          bAg.textContent = settings.agnes ? 'configurada' : 'não configurada';
        }
        const bCf = rEl.querySelector('[data-ext-badge="cloudflare"]');
        const cfOk = Boolean(settings.cloudflareToken && settings.cloudflareAccountId);
        if (bCf) {
          bCf.className = 'cfg-badge ' + (cfOk ? 'ok' : 'off');
          bCf.textContent = cfOk ? 'configurado' : 'não configurado';
        }
        rEl.querySelectorAll('#cfg-modelos-lista .cfg-modelo').forEach(lbl => {
          const inp = lbl.querySelector('input[data-modelo]');
          const badge = lbl.querySelector('.cfg-modelo-prov');
          if (!inp || !badge) return;
          const meta = (settings.provedoresExternos || []).find(x => x.id === inp.dataset.modelo);
          if (!meta) return;
          const prov = meta.provedor === 'agnes' ? 'Agnes AI' : 'Cloudflare';
          const semChave = !meta.disponivel;
          badge.className = 'cfg-modelo-prov' + (semChave ? ' off' : '');
          badge.textContent = prov + (semChave ? ' · sem chave' : '');
        });
      }
      try {
        window.dispatchEvent(new CustomEvent('furana:modelos', {
          detail: {
            preferidos: settings.modelosPreferidos || [],
            disponiveis: settings.modelosDisponiveis || [],
            provedoresExternos: settings.provedoresExternos || [],
            padrao: settings.modelos || [],
            ativo: settings.modeloAtivoChat || '',
          }
        }));
      } catch {}
    }

    let timerAutoSave = null;
    async function salvarChavesAutomatico(rEl, msgOk = '✓ Chaves salvas automaticamente.') {
      sincronizarCamposDoDOM(rEl);
      atualizarSelosExternos(rEl);
      const stExt = rEl?.querySelector('#cfg-ext-save-status');
      const stGeral = rEl?.querySelector('#cfg-status');
      try {
        const r = await fetch('/api/settings', {
          method: 'PUT', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            elevenlabs: settings.elevenlabs,
            gemini: settings.gemini,
            openai: settings.openai,
            anthropic: settings.anthropic,
            agnes: settings.agnes,
            cloudflareToken: settings.cloudflareToken,
            cloudflareAccountId: settings.cloudflareAccountId,
          }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'falha ' + r.status);
        if (Array.isArray(j.provedoresExternos)) settings.provedoresExternos = j.provedoresExternos;
        atualizarSelosExternos(rEl);
        dirty = false;
        if (stExt) { stExt.textContent = msgOk; stExt.style.color = 'var(--vd)'; }
        if (stGeral) { stGeral.textContent = msgOk; stGeral.style.color = 'var(--vd)'; }
      } catch (e) {
        if (stExt) { stExt.textContent = '✗ Erro ao salvar: ' + e.message; stExt.style.color = 'var(--vm)'; }
      }
    }

    const btnExtSalvar = root.querySelector('#cfg-ext-salvar');
    if (btnExtSalvar) {
      btnExtSalvar.onclick = async () => {
        btnExtSalvar.disabled = true;
        await salvarChavesAutomatico(root, '✓ Chaves salvas e ativadas no chat!');
        btnExtSalvar.disabled = false;
      };
    }

    root.querySelectorAll('[data-ext-test]').forEach(b => b.onclick = async () => {
      const provedor = b.dataset.extTest;
      const st = root.querySelector(`[data-ext-status="${provedor}"]`);
      await salvarChavesAutomatico(root, '✓ Salvo.');
      const chave = provedor === 'agnes'
        ? (root.querySelector('[data-ext="agnes"]')?.value.trim() || '')
        : (root.querySelector('[data-ext="cloudflareToken"]')?.value.trim() || '');
      const conta = provedor === 'cloudflare'
        ? (root.querySelector('[data-ext="cloudflareAccountId"]')?.value.trim() || '')
        : '';
      if (st) { st.textContent = 'Salvando e testando…'; st.style.color = 'var(--mu)'; }
      b.disabled = true;
      try {
        const r = await fetch('/api/provedores/testar', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ provedor, chave, conta, salvar: true }),
        });
        const j = await r.json().catch(() => ({}));
        if (Array.isArray(j.provedoresExternos)) settings.provedoresExternos = j.provedoresExternos;
        atualizarSelosExternos(root);
        if (r.ok && j.ok) {
          if (st) {
            st.textContent = `✓ Salvo e conectado${j.modelos ? ` — ${j.modelos} modelo${j.modelos > 1 ? 's' : ''} visível${j.modelos > 1 ? 'is' : ''}` : ''} (${j.ms || 0} ms)`;
            st.style.color = 'var(--vd)';
          }
        } else if (st) {
          st.textContent = '✗ ' + (j.error || `falha ${r.status}`);
          st.style.color = 'var(--vm)';
        }
      } catch (e) {
        if (st) { st.textContent = '✗ ' + e.message; st.style.color = 'var(--vm)'; }
      } finally {
        b.disabled = false;
      }
    });

    // ---- LocalSend / Mickey (status) ----
    const bLsStatus = root.querySelector('#cfg-ls-status');
    const tLsStatus = root.querySelector('#cfg-ls-status-txt');
    if (bLsStatus) bLsStatus.onclick = async () => {
      bLsStatus.disabled = true;
      if (tLsStatus) { tLsStatus.textContent = 'Verificando…'; tLsStatus.style.color = 'var(--mu)'; }
      try {
        const r = await fetch('/api/localsend/estado');
        const j = await r.json().catch(() => ({}));
        if (tLsStatus) {
          tLsStatus.textContent = j.instalado ? `✓ Instalado — ${j.versao}` : '✗ ' + (j.erro || 'não instalado');
          tLsStatus.style.color = j.instalado ? 'var(--vd)' : 'var(--vm)';
        }
      } catch (e) { if (tLsStatus) { tLsStatus.textContent = '✗ ' + e.message; tLsStatus.style.color = 'var(--vm)'; } }
      finally { bLsStatus.disabled = false; }
    };
    const bMkStatus = root.querySelector('#cfg-mk-status');
    const bMkDiscover = root.querySelector('#cfg-mk-discover');
    const tMkStatus = root.querySelector('#cfg-mk-status-txt');
    if (bMkStatus) bMkStatus.onclick = async () => {
      bMkStatus.disabled = true;
      if (tMkStatus) { tMkStatus.textContent = 'Verificando…'; tMkStatus.style.color = 'var(--mu)'; }
      try {
        const r = await fetch('/api/mickey/estado');
        const j = await r.json().catch(() => ({}));
        if (tMkStatus) {
          tMkStatus.textContent = j.instalado ? `✓ ${j.versao} — ${j.status || (j.rodando ? 'rodando' : 'parado')}` : '✗ ' + (j.erro || 'não instalado');
          tMkStatus.style.color = j.instalado ? 'var(--vd)' : 'var(--vm)';
        }
      } catch (e) { if (tMkStatus) { tMkStatus.textContent = '✗ ' + e.message; tMkStatus.style.color = 'var(--vm)'; } }
      finally { bMkStatus.disabled = false; }
    };
    if (bMkDiscover) bMkDiscover.onclick = async () => {
      bMkDiscover.disabled = true;
      if (tMkStatus) { tMkStatus.textContent = 'Descobrindo PCs…'; tMkStatus.style.color = 'var(--mu)'; }
      try {
        const r = await fetch('/api/mickey/discover', { method: 'POST' });
        const j = await r.json().catch(() => ({}));
        if (tMkStatus) {
          tMkStatus.textContent = j.ok ? '✓ ' + (j.stdout || 'concluído').slice(0, 120) : '✗ ' + (j.erro || j.stderr || 'falha');
          tMkStatus.style.color = j.ok ? 'var(--vd)' : 'var(--vm)';
        }
      } catch (e) { if (tMkStatus) { tMkStatus.textContent = '✗ ' + e.message; tMkStatus.style.color = 'var(--vm)'; } }
      finally { bMkDiscover.disabled = false; }
    };

    // ---- Picovoice Porcupine (wake word customizado) ----
    const ppAccessKey = root.querySelector('#cfg-pp-accesskey');
    const ppPhrase = root.querySelector('#cfg-pp-phrase');
    const ppSens = root.querySelector('#cfg-pp-sens');
    const ppStatus = root.querySelector('#cfg-pp-status');

    async function salvarPorcupine() {
      const cfg = {
        ativo: true,
        accessKey: (ppAccessKey?.value || '').trim(),
        phrase: (ppPhrase?.value || '').trim() || 'Furana',
        sensitivities: Number(ppSens?.value || 0.5),
      };
      settings.porcupine = cfg;
      try {
        const r = await fetch('/api/settings', {
          method: 'PUT', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ porcupine: cfg }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'falha ' + r.status);
        if (j.porcupine) settings.porcupine = j.porcupine;
        return true;
      } catch (e) {
        if (ppStatus) { ppStatus.textContent = '✗ ' + e.message; ppStatus.style.color = 'var(--vm)'; }
        return false;
      }
    }

    const bPpTreinar = root.querySelector('#cfg-pp-treinar');
    if (bPpTreinar) bPpTreinar.onclick = async () => {
      bPpTreinar.disabled = true;
      if (ppStatus) { ppStatus.textContent = 'Treinando wake word…'; ppStatus.style.color = 'var(--mu)'; }
      if (!(await salvarPorcupine())) { bPpTreinar.disabled = false; return; }
      try {
        const r = await fetch('/api/porcupine/treinar', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ accessKey: (ppAccessKey?.value || '').trim(), phrase: (ppPhrase?.value || '').trim() || 'Furana', sensitivities: Number(ppSens?.value || 0.5) }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.ok) throw new Error(j.erro || j.error || 'falha ' + r.status);
        if (ppStatus) { ppStatus.textContent = '✓ Wake word treinado: ' + (j.modelo || 'furana.ppn'); ppStatus.style.color = 'var(--vd)'; }
      } catch (e) { if (ppStatus) { ppStatus.textContent = '✗ ' + e.message; ppStatus.style.color = 'var(--vm)'; } }
      finally { bPpTreinar.disabled = false; }
    };

    const bPpTestar = root.querySelector('#cfg-pp-testar');
    if (bPpTestar) bPpTestar.onclick = async () => {
      bPpTestar.disabled = true;
      if (ppStatus) { ppStatus.textContent = 'Escutando por 5 s… diga "Furana".'; ppStatus.style.color = 'var(--mu)'; }
      if (!(await salvarPorcupine())) { bPpTestar.disabled = false; return; }
      try {
        const r = await fetch('/api/porcupine/detectar', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ duracao: 5 }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.ok) throw new Error(j.erro || j.error || 'falha ' + r.status);
        if (ppStatus) {
          ppStatus.textContent = j.detectado ? '✓ "Furana" detectada!' : '✗ Não detectada em 5 s. Tente de novo.';
          ppStatus.style.color = j.detectado ? 'var(--vd)' : 'var(--vm)';
        }
      } catch (e) { if (ppStatus) { ppStatus.textContent = '✗ ' + e.message; ppStatus.style.color = 'var(--vm)'; } }
      finally { bPpTestar.disabled = false; }
    };

    [ppAccessKey, ppPhrase, ppSens].forEach(el => {
      if (el) el.onchange = () => salvarPorcupine();
    });

    // ---- sherpa-onnx (reconhecimento offline) ----
    const shModeloDir = root.querySelector('#cfg-sh-modelodir');
    const shKeywords = root.querySelector('#cfg-sh-keywords');
    const shThreshold = root.querySelector('#cfg-sh-threshold');
    const shStatus = root.querySelector('#cfg-sh-status');

    async function salvarSherpaOnnx() {
      const cfg = {
        ativo: true,
        modeloDir: (shModeloDir?.value || '').trim(),
        keywords: (shKeywords?.value || '').trim() || 'furana',
        threshold: Number(shThreshold?.value || 0.25),
      };
      settings.sherpaonnx = cfg;
      try {
        const r = await fetch('/api/settings', {
          method: 'PUT', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sherpaonnx: cfg }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'falha ' + r.status);
        if (j.sherpaonnx) settings.sherpaonnx = j.sherpaonnx;
        return true;
      } catch (e) {
        if (shStatus) { shStatus.textContent = '✗ ' + e.message; shStatus.style.color = 'var(--vm)'; }
        return false;
      }
    }

    const bShVerificar = root.querySelector('#cfg-sh-verificar');
    if (bShVerificar) bShVerificar.onclick = async () => {
      bShVerificar.disabled = true;
      if (shStatus) { shStatus.textContent = 'Verificando…'; shStatus.style.color = 'var(--mu)'; }
      if (!(await salvarSherpaOnnx())) { bShVerificar.disabled = false; return; }
      try {
        const r = await fetch('/api/sherpaonnx/estado');
        const j = await r.json().catch(() => ({}));
        if (shStatus) {
          shStatus.textContent = j.ok ? `✓ sherpa-onnx OK — modelos ${j.modelosOk ? 'encontrados' : 'NÃO encontrados'} em ${j.modeloDir || '(vazio)'}` : '✗ ' + (j.erro || 'não instalado');
          shStatus.style.color = j.ok && j.modelosOk ? 'var(--vd)' : 'var(--vm)';
        }
      } catch (e) { if (shStatus) { shStatus.textContent = '✗ ' + e.message; shStatus.style.color = 'var(--vm)'; } }
      finally { bShVerificar.disabled = false; }
    };

    const bShTestar = root.querySelector('#cfg-sh-testar');
    if (bShTestar) bShTestar.onclick = async () => {
      bShTestar.disabled = true;
      if (shStatus) { shStatus.textContent = 'Escutando por 5 s… diga a palavra-chave.'; shStatus.style.color = 'var(--mu)'; }
      if (!(await salvarSherpaOnnx())) { bShTestar.disabled = false; return; }
      try {
        const r = await fetch('/api/sherpaonnx/detectar', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ duracao: 5 }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.ok) throw new Error(j.erro || j.error || 'falha ' + r.status);
        if (shStatus) {
          shStatus.textContent = j.detectado ? '✓ Palavra-chave detectada!' : '✗ Não detectada em 5 s. Tente de novo.';
          shStatus.style.color = j.detectado ? 'var(--vd)' : 'var(--vm)';
        }
      } catch (e) { if (shStatus) { shStatus.textContent = '✗ ' + e.message; shStatus.style.color = 'var(--vm)'; } }
      finally { bShTestar.disabled = false; }
    };

    [shModeloDir, shKeywords, shThreshold].forEach(el => {
      if (el) el.onchange = () => salvarSherpaOnnx();
    });

    // renderiza card de email
    if (emailCarregado) renderizarEmailCard(root);
    else carregarContas().then(() => renderizarEmailCard(root));

    // Kimi K3 status
    const bK3Status = root.querySelector('#cfg-k3-status');
    const tK3Status = root.querySelector('#cfg-k3-status-txt');
    if (bK3Status) bK3Status.onclick = async () => {
      bK3Status.disabled = true;
      if (tK3Status) { tK3Status.textContent = 'Verificando…'; tK3Status.style.color = 'var(--mu)'; }
      try {
        const r = await fetch('/api/kimi-k3/status');
        const j = await r.json();
        if (tK3Status) {
          if (j.disponivel) { tK3Status.textContent = '✓ Disponível — binário e modelo encontrados'; tK3Status.style.color = 'var(--vd)'; }
          else { tK3Status.textContent = '✗ Indisponível — ' + (j.bin && !j.modelDir ? 'modelo ausente' : 'binário ausente'); tK3Status.style.color = 'var(--vm)'; }
        }
      } catch (e) { if (tK3Status) { tK3Status.textContent = '✗ ' + e.message; tK3Status.style.color = 'var(--vm)'; } }
      finally { bK3Status.disabled = false; }
    };

    // Seleção e filtro de Modelos de IA (OpenCode + Agnes + Cloudflare)
    const inpFiltroModelo = root.querySelector('#cfg-modelo-filtro');
    function aplicarFiltroModelos() {
      const q = (inpFiltroModelo ? inpFiltroModelo.value : filtroModelo || '').trim().toLowerCase();
      filtroModelo = inpFiltroModelo ? inpFiltroModelo.value : filtroModelo;
      root.querySelectorAll('#cfg-modelos-lista .cfg-modelo').forEach(lbl => {
        const id = (lbl.dataset.modeloRow || '').toLowerCase();
        const txt = (lbl.textContent || '').toLowerCase() + ' ' + (lbl.getAttribute('title') || '').toLowerCase();
        lbl.style.display = (!q || id.includes(q) || txt.includes(q)) ? '' : 'none';
      });
    }
    if (inpFiltroModelo) {
      inpFiltroModelo.oninput = aplicarFiltroModelos;
      if (filtroModelo) aplicarFiltroModelos();
    }

    function atualizarBotoesAtivoModelo() {
      const ativo = settings.modeloAtivoChat || window.modeloChatAtual || '';
      root.querySelectorAll('#cfg-modelos-lista [data-usar-modelo]').forEach(btn => {
        const ehAtivo = btn.dataset.usarModelo === ativo;
        btn.classList.toggle('pri', ehAtivo);
        btn.textContent = ehAtivo ? 'Ativo no chat' : 'Usar no chat';
      });
    }

    async function salvarSelecaoModelos(recemMarcado = '', msgCustom = '') {
      const escolhidos = [...root.querySelectorAll('#cfg-modelos-lista input[data-modelo]:checked')].map(i => i.dataset.modelo);
      root.querySelectorAll('#cfg-modelos-lista .cfg-modelo').forEach(lbl => {
        const c = lbl.querySelector('input[data-modelo]');
        if (c) lbl.classList.toggle('on', c.checked);
      });
      const cntEl = root.querySelector('#cfg-modelo-contagem');
      if (cntEl) cntEl.textContent = `${escolhidos.length} selecionado(s)`;
      settings.modelosPreferidos = escolhidos;
      if (recemMarcado) {
        settings.modeloAtivoChat = recemMarcado;
      } else if (settings.modeloAtivoChat && escolhidos.length && !escolhidos.includes(settings.modeloAtivoChat)) {
        settings.modeloAtivoChat = escolhidos[0] || '';
      } else if (!escolhidos.length) {
        settings.modeloAtivoChat = '';
      }
      ultimaMudancaModeloEm = Date.now();
      atualizarBotoesAtivoModelo();
      try {
        window.dispatchEvent(new CustomEvent('furana:modelos', {
          detail: {
            preferidos: settings.modelosPreferidos,
            disponiveis: settings.modelosDisponiveis || [],
            provedoresExternos: settings.provedoresExternos || [],
            padrao: settings.modelos || [],
            ativo: settings.modeloAtivoChat || '',
            recemMarcado: recemMarcado || '',
            origem: 'usuario',
          },
        }));
      } catch {}
      const stMod = root.querySelector('#cfg-modelo-save-status');
      const stGeral = root.querySelector('#cfg-status');
      try {
        const r = await fetch('/api/settings', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            modelosPreferidos: settings.modelosPreferidos,
            modeloAtivoChat: settings.modeloAtivoChat || '',
          }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'falha ' + r.status);
        const msg = msgCustom || `✓ Modelos atualizados (${escolhidos.length} selecionado(s)${settings.modeloAtivoChat ? ' · ativo: ' + settings.modeloAtivoChat : ''})`;
        if (stMod) { stMod.textContent = msg; stMod.style.color = 'var(--vd)'; }
        if (stGeral) { stGeral.textContent = msg; stGeral.style.color = 'var(--vd)'; }
      } catch (e) {
        if (stMod) { stMod.textContent = '✗ Erro ao salvar modelos: ' + e.message; stMod.style.color = 'var(--vm)'; }
      }
    }

    root.querySelectorAll('#cfg-modelos-lista input[data-modelo]').forEach(inp => {
      inp.onchange = () => {
        salvarSelecaoModelos(inp.checked ? inp.dataset.modelo : '');
      };
    });

    root.querySelectorAll('#cfg-modelos-lista [data-usar-modelo]').forEach(btn => {
      btn.onclick = e => {
        e.preventDefault();
        e.stopPropagation();
        const mod = btn.dataset.usarModelo;
        const inp = root.querySelector(`#cfg-modelos-lista input[data-modelo="${CSS.escape(mod)}"]`);
        if (inp && !inp.checked) inp.checked = true;
        salvarSelecaoModelos(mod, `✓ Modelo ativo no chat: ${mod}`);
      };
    });

    const btnModPadrao = root.querySelector('#cfg-modelo-padrao');
    if (btnModPadrao) btnModPadrao.onclick = () => {
      const padrao = Array.isArray(settings.modelos) && settings.modelos.length
        ? settings.modelos
        : ['google/gemini-3.5-flash-lite', 'opencode/deepseek-v4.1-flash-free', 'opencode-go/mimo-v2.6-flash', 'opencode/beam-free'];
      const extsDisp = (settings.provedoresExternos || []).filter(x => x && x.disponivel).map(x => x.id);
      const alvo = new Set([...extsDisp, ...padrao]);
      root.querySelectorAll('#cfg-modelos-lista input[data-modelo]').forEach(inp => {
        inp.checked = alvo.has(inp.dataset.modelo);
      });
      const primeiro = extsDisp[0] || padrao[0] || '';
      salvarSelecaoModelos(primeiro, '✓ Modelos recomendados selecionados.');
    };

    const btnModLimpar = root.querySelector('#cfg-modelo-limpar');
    if (btnModLimpar) btnModLimpar.onclick = () => {
      root.querySelectorAll('#cfg-modelos-lista input[data-modelo]').forEach(inp => {
        inp.checked = false;
      });
      settings.modeloAtivoChat = '';
      salvarSelecaoModelos('', '✓ Seleção limpa — usando modo automático padrão.');
    };

    // navegação entre seções
    root.querySelectorAll('.cfg-secao-btn').forEach(b => {
      b.onclick = () => {
        secaoSel = b.dataset.secao;
        try { localStorage.setItem('furana-cfg-secao', secaoSel); } catch {}
        root.querySelectorAll('.cfg-secao-btn').forEach(x => x.classList.toggle('on', x.dataset.secao === secaoSel));
        root.querySelectorAll('.cfg-secao').forEach(x => x.classList.toggle('ativa', x.dataset.secao === secaoSel));
      };
    });

    // inicialização do PC
    const chkIniciar = root.querySelector('#cfg-iniciar-ao-ligar');
    if (chkIniciar) chkIniciar.onchange = () => { dirty = true; };

    // detecta mudanças e salva automaticamente chaves externas/rápidas ao digitar ou sair do campo
    root.querySelectorAll('.cfg-key, .cfg-fast-key, [data-ext]').forEach(inp => {
      inp.addEventListener('input', () => {
        dirty = true;
        sincronizarCamposDoDOM(root);
        atualizarSelosExternos(root);
        clearTimeout(timerAutoSave);
        timerAutoSave = setTimeout(() => { salvarChavesAutomatico(root); }, 450);
      });
      inp.addEventListener('change', () => {
        clearTimeout(timerAutoSave);
        salvarChavesAutomatico(root);
      });
      inp.addEventListener('blur', () => {
        if (dirty) {
          clearTimeout(timerAutoSave);
          salvarChavesAutomatico(root);
        }
      });
    });

    // salvar
    const btnSalvar = root.querySelector('#cfg-salvar');
    const status = root.querySelector('#cfg-status');
    if (btnSalvar) btnSalvar.onclick = async () => {
      btnSalvar.disabled = true;
      status.textContent = 'Salvando…';
      const elevenlabs = [...root.querySelectorAll('[data-xi]')].map(i => i.value.trim()).filter(Boolean);
      const gemini = root.querySelector('[data-fast="gemini"]')?.value.trim() || '';
      const openai = root.querySelector('[data-fast="openai"]')?.value.trim() || '';
      const anthropic = root.querySelector('[data-fast="anthropic"]')?.value.trim() || '';
      const agnes = root.querySelector('[data-ext="agnes"]')?.value.trim() || '';
      const cloudflareToken = root.querySelector('[data-ext="cloudflareToken"]')?.value.trim() || '';
      const cloudflareAccountId = root.querySelector('[data-ext="cloudflareAccountId"]')?.value.trim() || '';
      const corEscolhida = root.querySelector('#cfg-cor-custom')?.value || document.querySelector('[data-cor].on')?.dataset.cor || settings.cor || corAtual;
      const personalidadeEscolhida = root.querySelector('input[name="cfg-pers"]:checked')?.value || settings.personalidade || 'furana';
      const modelosEscolhidos = [...root.querySelectorAll('input[data-modelo]:checked')].map(i => i.dataset.modelo);
      const abrirJanelaAoIniciar = root.querySelector('#cfg-iniciar-ao-ligar')?.checked ?? settings.abrirJanelaAoIniciar ?? false;
      const haParaSalvar = {
        url: root.querySelector('#cfg-ha-url')?.value.trim() ?? (settings.homeAssistant && settings.homeAssistant.url) ?? '',
        token: root.querySelector('#cfg-ha-token')?.value.trim() ?? (settings.homeAssistant && settings.homeAssistant.token) ?? '',
      };
      try {
        const r = await fetch('/api/settings', {
          method: 'PUT', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ elevenlabs, gemini, openai, anthropic, agnes, cloudflareToken, cloudflareAccountId, tema: settings.tema || document.body.dataset.tema, cor: corEscolhida, personalidade: personalidadeEscolhida, modelosPreferidos: modelosEscolhidos, homeAssistant: haParaSalvar, abrirJanelaAoIniciar, iniciarEmSegundoPlano: !abrirJanelaAoIniciar })
        });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || 'falha ' + r.status);
        settings.elevenlabs = elevenlabs;
        settings.gemini = gemini;
        settings.openai = openai;
        settings.anthropic = anthropic;
        settings.agnes = agnes;
        settings.cloudflareToken = cloudflareToken;
        settings.cloudflareAccountId = cloudflareAccountId;
        settings.cor = corEscolhida || corAtual;
        settings.personalidade = personalidadeEscolhida;
        settings.modelosPreferidos = modelosEscolhidos;
        settings.abrirJanelaAoIniciar = abrirJanelaAoIniciar;
        if (Array.isArray(settings.provedoresExternos)) {
          settings.provedoresExternos = settings.provedoresExternos.map(m => {
            const disp = m.provedor === 'agnes' ? Boolean(agnes)
              : m.provedor === 'cloudflare' ? Boolean(cloudflareToken && cloudflareAccountId)
              : m.disponivel;
            return Object.assign({}, m, { disponivel: disp });
          });
        }
        const pSalva = (settings.personalidades || []).find(x => x.id === personalidadeEscolhida);
        if (pSalva && typeof window.aplicarNomeAssistente === 'function') {
          window.aplicarNomeAssistente(pSalva.nome, pSalva);
        }
        aplicarCor(settings.cor);
        dirty = false;
        try {
          window.dispatchEvent(new CustomEvent('furana:modelos', {
            detail: {
              preferidos: settings.modelosPreferidos || [],
              disponiveis: settings.modelosDisponiveis || [],
              provedoresExternos: settings.provedoresExternos || [],
              padrao: settings.modelos || [],
              ativo: settings.modeloAtivoChat || '',
            }
          }));
        } catch {}
        desenhar();
        const st = root.querySelector('#cfg-status');
        if (st) { st.textContent = '✓ Salvo.'; st.style.color = 'var(--vd)'; }
        setTimeout(() => { const s2 = root.querySelector('#cfg-status'); if (s2) s2.textContent = ''; }, 4000);
      } catch (e) {
        status.textContent = 'Erro: ' + e.message;
        status.style.color = 'var(--vm)';
      } finally {
        btnSalvar.disabled = false;
      }
    };
  }

  async function carregar() {
    const rootAtual = $('#cfg');
    const digitado = {};
    if (dirty && rootAtual) {
      for (const k of ['agnes', 'cloudflareToken', 'cloudflareAccountId']) {
        const el = rootAtual.querySelector(`[data-ext="${k}"]`);
        if (el && el.value.trim()) digitado[k] = el.value.trim();
      }
      for (const k of ['gemini', 'openai', 'anthropic']) {
        const el = rootAtual.querySelector(`[data-fast="${k}"]`);
        if (el && el.value.trim()) digitado[k] = el.value.trim();
      }
    }
    const antesPreferidos = settings.modelosPreferidos;
    const antesAtivo = settings.modeloAtivoChat;
    try {
      const r = await fetch('/api/settings');
      if (r.ok) {
        const novo = await r.json();
        if (Date.now() - ultimaMudancaModeloEm < 4000) {
          novo.modelosPreferidos = antesPreferidos;
          novo.modeloAtivoChat = antesAtivo;
        }
        settings = Object.assign(novo, digitado);
      }
    } catch (e) { console.warn('configurações: não consegui carregar', e.message); }
    if (!Array.isArray(settings.elevenlabs)) settings.elevenlabs = [];
    for (const k of ['agnes', 'cloudflareToken', 'cloudflareAccountId']) {
      if (typeof settings[k] !== 'string') settings[k] = '';
    }
    if (!Array.isArray(settings.provedoresExternos)) settings.provedoresExternos = [];
    const pAtiva = (settings.personalidades || []).find(x => x.id === (settings.personalidade || 'furana'));
    if (pAtiva && typeof window.aplicarNomeAssistente === 'function') {
      window.aplicarNomeAssistente(pAtiva.nome, pAtiva);
    }
    try {
      window.dispatchEvent(new CustomEvent('furana:modelos', {
        detail: {
          preferidos: settings.modelosPreferidos || [],
          disponiveis: settings.modelosDisponiveis || [],
          provedoresExternos: settings.provedoresExternos || [],
          padrao: settings.modelos || [],
          ativo: settings.modeloAtivoChat || '',
        }
      }));
    } catch {}
    desenhar();
  }

  window.addEventListener('furana:modelo-chat', e => {
    if (e?.detail && e.detail.modelo !== undefined) {
      settings.modeloAtivoChat = e.detail.modelo || '';
      const rootEl = $('#cfg');
      if (rootEl) {
        rootEl.querySelectorAll('#cfg-modelos-lista [data-usar-modelo]').forEach(btn => {
          const ehAtivo = btn.dataset.usarModelo === settings.modeloAtivoChat;
          btn.classList.toggle('pri', ehAtivo);
          btn.textContent = ehAtivo ? 'Ativo no chat' : 'Usar no chat';
        });
      }
    }
  });

  // expõe para o roteador de vistas
  T.vistas.cfg = { desenhar: desenhar, mostrar: function() { carregar(); }, _carregar: carregar, _desenhar: desenhar };
  // carrega ao iniciar (para popular valores iniciais)
  carregar();
}
_cfgInit();
