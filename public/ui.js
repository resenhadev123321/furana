/* ============================================================================
   Furana 0.5.0 — camada de interface
   Busca global (Ctrl+K), navegação por teclado, tema, densidade, favoritos,
   histórico de comandos e utilidades. Tudo defensivo: falha em silêncio.
   ========================================================================== */
(() => {
  'use strict';

  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /* ---------- preferências persistentes ---------- */
  const LS = {
    tema: 'furana-tema',
    dens: 'furana-dens',
    ultimoAcesso: 'furana-ultimo-acesso',
    favoritos: 'furana-favoritos',
    historicoCmd: 'furana-cmd-historico'
  };
  const ler = (k, pad) => { try { return localStorage.getItem(k) ?? pad; } catch { return pad; } };
  const gravar = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

  /* ---------- abas (usa o roteador real do app) ---------- */
  const irParaAba = nome => {
    try {
      if (window.Trabalho && typeof Trabalho.aba === 'function') return Trabalho.aba(nome);
    } catch {}
    const p = $('#palco');
    if (p) p.dataset.aba = nome;
    $$('.aba').forEach(b => b.setAttribute('aria-selected', String(b.dataset.a === nome)));
  };

  /* ---------- tema ---------- */
  function aplicarTema(t) {
    if (t !== 'claro') t = 'escuro';
    document.body.dataset.tema = t;
    gravar(LS.tema, t);
    const meta = $('#meta-tema');
    if (meta) meta.setAttribute('content', t === 'claro' ? '#eef0f6' : '#08080b');
    const bt = $('#bt-tema');
    if (bt) {
      bt.querySelector('.ic').innerHTML = t === 'claro' ? Icones.svg('moon', { tamanho: 15 }) : Icones.svg('sun', { tamanho: 15 });
      bt.querySelector('.rot').textContent = t === 'claro' ? 'Tema escuro' : 'Tema claro';
    }
    try { window.dispatchEvent(new CustomEvent('furana:tema', { detail: t })); } catch {}
    if (typeof window.aplicarFiltroOrb === 'function') window.aplicarFiltroOrb();
  }
  const temaAtual = () => document.body.dataset.tema === 'claro' ? 'claro' : 'escuro';
  const alternarTema = () => {
    const novo = temaAtual() === 'claro' ? 'escuro' : 'claro';
    aplicarTema(novo);
    try { fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tema: novo }) }).catch(() => {}); } catch {}
  };
  window.addEventListener('storage', e => {
    if (e.key === LS.tema && e.newValue) aplicarTema(e.newValue);
    if (e.key === 'furana-cor' && e.newValue && typeof window.aplicarCor === 'function') window.aplicarCor(e.newValue);
  });

  /* ---------- densidade ---------- */
  function aplicarDensidade(d) {
    if (!['compacta', 'normal', 'confortavel'].includes(d)) d = 'normal';
    document.body.dataset.dens = d;
    gravar(LS.dens, d);
    $$('[data-dens-opt]').forEach(b => {
      const on = b.dataset.densOpt === d;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    });
  }
  const densAtual = () => document.body.dataset.dens || 'normal';

  /* ---------- favoritos / recentes ---------- */
  const lerFavoritos = () => { try { return JSON.parse(ler(LS.favoritos, '[]')); } catch { return []; } };
  const alternarFavorito = id => {
    const f = lerFavoritos();
    const i = f.indexOf(id);
    if (i >= 0) f.splice(i, 1); else f.unshift(id);
    gravar(LS.favoritos, JSON.stringify(f.slice(0, 12)));
    return i < 0;
  };
  const pushHistorico = id => {
    let h; try { h = JSON.parse(ler(LS.historicoCmd, '[]')); } catch { h = []; }
    h = [id, ...h.filter(x => x !== id)].slice(0, 12);
    gravar(LS.historicoCmd, JSON.stringify(h));
  };
  const lerHistorico = () => { try { return JSON.parse(ler(LS.historicoCmd, '[]')); } catch { return []; } };

  /* ---------- relógio e data ---------- */
  const atualizarDataTopo = () => {
    const el = $('#data-topo');
    if (!el) return;
    const d = new Date();
    el.textContent = d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' }).replace('.', '');
    el.title = d.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  };

  /* ---------- comandos ---------- */
  const nomeAss = () => window.nomeAssistente || 'Furana';
  const CMD = () => [
    { id: 'ir-furana', nome: 'Ir para ' + nomeAss(), desc: 'A tela principal', grupo: 'Navegação', ic: Icones.svg('house'), tecla: 'Ctrl+1', exe: () => irParaAba('furana') },
    { id: 'ir-mapa', nome: 'Ir para Mapa mental', desc: 'Ramos e ideias', grupo: 'Navegação', ic: Icones.svg('brain'), tecla: 'Ctrl+2', exe: () => irParaAba('mapa') },
    { id: 'ir-tar', nome: 'Ir para Tarefas', desc: 'Quadro com cartões', grupo: 'Navegação', ic: Icones.svg('circle-check'), tecla: 'Ctrl+3', exe: () => irParaAba('tar') },
    { id: 'ir-notas', nome: 'Ir para Notas', desc: 'Suas anotações', grupo: 'Navegação', ic: Icones.svg('notebook-pen'), tecla: 'Ctrl+4', exe: () => irParaAba('notas') },
    { id: 'ir-est', nome: 'Ir para Estatísticas', desc: 'Números, tarefas e uso', grupo: 'Navegação', ic: Icones.svg('chart-column'), tecla: 'Ctrl+5', exe: () => irParaAba('est') },

    { id: 'nova', nome: 'Nova conversa', desc: 'Reinicia a conversa com ela', grupo: 'Conversa', ic: Icones.svg('sparkles'), tecla: 'Ctrl+Shift+N', exe: () => window.nova && nova() },
    { id: 'modo', nome: 'Alternar modo texto / voz', desc: 'Troca a forma de conversar', grupo: 'Conversa', ic: Icones.svg('keyboard'), exe: () => window.modo && modo() },
    { id: 'mic', nome: 'Ligar / desligar microfone', desc: 'Muta ou retoma a escuta', grupo: 'Conversa', ic: Icones.svg('mic'), tecla: 'Ctrl+M', exe: () => window.setMic && setMic(!window.muted) },
    { id: 'cam', nome: 'Câmera', desc: 'Mostra o que a câmera vê', grupo: 'Conversa', ic: Icones.svg('camera'), exe: () => window.olhar && olhar('cam') },
    { id: 'tela', nome: 'Compartilhar tela', desc: 'Ela vê a sua tela', grupo: 'Conversa', ic: Icones.svg('monitor'), exe: () => window.olhar && olhar('tela') },
    { id: 'interromper', nome: 'Interromper a fala', desc: 'Corta o áudio e o pensamento', grupo: 'Conversa', ic: Icones.svg('hand'), tecla: 'Esc', exe: () => window.interrupt && interrupt() },

    { id: 'tema', nome: 'Alternar tema claro / escuro', desc: 'Muda o visual do app', grupo: 'Aparência', ic: Icones.svg('palette'), exe: alternarTema },
    { id: 'dens-c', nome: 'Densidade compacta', desc: 'Mais informação na tela', grupo: 'Aparência', ic: Icones.svg('rows-4'), exe: () => aplicarDensidade('compacta') },
    { id: 'dens-n', nome: 'Densidade normal', desc: 'Equilíbrio entre espaço e detalhe', grupo: 'Aparência', ic: Icones.svg('rows-3'), exe: () => aplicarDensidade('normal') },
    { id: 'dens-k', nome: 'Densidade confortável', desc: 'Alvos maiores, leitura folgada', grupo: 'Aparência', ic: Icones.svg('rows-2'), exe: () => aplicarDensidade('confortavel') },
    { id: 'full', nome: 'Tela cheia', desc: 'Maximiza a janela', grupo: 'Aparência', ic: Icones.svg('maximize'), exe: () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen() },

    { id: 'rosto', nome: 'Cadastrar meu rosto', desc: 'Para desbloquear com o rosto', grupo: 'Segurança', ic: Icones.svg('smile'), exe: () => location.href = '/enroll.html' },
    { id: 'bloquear', nome: 'Bloquear agora', desc: 'Protege ' + nomeAss() + ' com cadeado', grupo: 'Segurança', ic: Icones.svg('lock'), exe: () => location.href = '/lock.html' },

    { id: 'backup', nome: 'Baixar backup dos dados', desc: 'Exporta agenda, tarefas e notas', grupo: 'Dados', ic: Icones.svg('save'), exe: () => window.Trabalho && Trabalho.backup() },
    { id: 'exemplos', nome: 'Remover dados de exemplo', desc: 'Limpa os dados de demonstração', grupo: 'Dados', ic: Icones.svg('eraser'), exe: () => window.Trabalho && Trabalho.removerExemplos() },
    { id: 'notif', nome: 'Abrir central de notificações', desc: 'Lembretes e configurações', grupo: 'Dados', ic: Icones.svg('bell'), exe: () => { const n = $('#sino'); if (n) n.click(); } },
    { id: 'globo', nome: 'Abrir God\'s Eye View (Globo 3D)', desc: 'Globo 3D com dados reais do planeta', grupo: 'Sistema', ic: Icones.svg('globe'), exe: () => fetch('/api/globe/open', { method: 'POST' }).catch(() => {}) }
  ];

  /* ---------- paleta ---------- */
  const wrap = $('#cmdk'), campo = $('#cmd-in'), lista = $('#cmd-lista');
  let sel = 0, filtrados = [];

  const filtrar = q => {
    const todas = CMD();
    const t = (q || '').trim().toLowerCase();
    if (!t) {
      // sem busca: favoritos e recentes primeiro, depois todo o resto
      const fav = lerFavoritos(), his = lerHistorico();
      const ordem = new Map();
      [...fav, ...his].forEach((id, i) => { if (!ordem.has(id)) ordem.set(id, i); });
      return [...todas].sort((a, b) => {
        const oa = ordem.has(a.id) ? ordem.get(a.id) : 999;
        const ob = ordem.has(b.id) ? ordem.get(b.id) : 999;
        return oa - ob;
      });
    }
    // pontua por Correspondência direta no nome > descrição > grupo
    return todas.map(c => {
      const n = c.nome.toLowerCase(), d = (c.desc || '').toLowerCase(), g = c.grupo.toLowerCase();
      let p = 0;
      if (n.startsWith(t)) p = 100;
      else if (n.includes(t)) p = 70;
      else if (c.id.includes(t)) p = 60;
      else if (d.includes(t)) p = 40;
      else if (g.includes(t)) p = 20;
      return p ? { c, p } : null;
    }).filter(Boolean).sort((a, b) => b.p - a.p).map(x => x.c);
  };

  function render() {
    if (!filtrados.length) {
      lista.innerHTML = '<p class="cmd-vazio">Nada encontrado. Tente “tema”, “tarefas” ou “microfone”.</p>';
      return;
    }
    const favs = lerFavoritos();
    const hist = lerHistorico();
    let grupoAnterior = null;
    let html = '';
    filtrados.forEach((c, i) => {
      let cab = '';
      const ehFav = favs.includes(c.id);
      const chave = !campo.value.trim() ? (ehFav ? '★ Favoritos' : hist.includes(c.id) ? 'Recentes' : c.grupo) : c.grupo;
      if (chave !== grupoAnterior) { cab = `<div class="cmd-grp">${esc(chave)}</div>`; grupoAnterior = chave; }
      html += `${cab}<button type="button" class="cmd-it" role="option" data-i="${i}" aria-selected="${i === sel}">
        <span class="ci">${c.ic}</span>
        <span class="ct"><b>${esc(c.nome)}</b><small>${esc(c.desc || '')}</small></span>
        ${c.tecla ? `<kbd>${esc(c.tecla)}</kbd>` : ''}
        <span class="cg">${ehFav ? '★' : esc(c.grupo)}</span>
      </button>`;
    });
    lista.innerHTML = html;
    const alvo = lista.querySelector('.cmd-it[aria-selected=true]');
    if (alvo) alvo.scrollIntoView({ block: 'nearest' });
  }

  function abrir() {
    if (!wrap) return;
    wrap.hidden = false;
    campo.value = '';
    sel = 0;
    filtrados = filtrar('');
    render();
    requestAnimationFrame(() => campo.focus());
  }
  function fechar() {
    if (!wrap) return;
    wrap.hidden = true;
    const p = $('#palco'); if (p) p.focus?.();
  }
  const estaAberto = () => wrap && !wrap.hidden;

  function executar(i) {
    const c = filtrados[i];
    if (!c) return;
    pushHistorico(c.id);
    fechar();
    setTimeout(() => { try { c.exe(); } catch (e) { console.error('[comando]', c.id, e); } }, 10);
  }

  if (wrap) {
    campo.addEventListener('input', () => { filtrados = filtrar(campo.value); sel = 0; render(); });
    campo.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); fechar(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(sel + 1, filtrados.length - 1); render(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(sel - 1, 0); render(); }
      else if (e.key === 'Enter') { e.preventDefault(); executar(sel); }
      else if (e.key === 'Tab' && e.shiftKey === false && filtrados[sel]) {
        // Tab alterna favorito do item selecionado
        e.preventDefault();
        const on = alternarFavorito(filtrados[sel].id);
        filtrados = filtrar(campo.value); render();
        if (window.Trabalho) Trabalho.toast(on ? 'Favoritado' : 'Removido dos favoritos', filtrados[sel]?.nome || '');
      }
    });
    lista.addEventListener('mouseover', e => {
      const b = e.target.closest('.cmd-it');
      if (b && +b.dataset.i !== sel) { sel = +b.dataset.i; lista.querySelectorAll('.cmd-it').forEach(x => x.setAttribute('aria-selected', String(+x.dataset.i === sel))); }
    });
    lista.addEventListener('click', e => {
      const b = e.target.closest('.cmd-it');
      if (b) executar(+b.dataset.i);
    });
    wrap.addEventListener('mousedown', e => { if (e.target === wrap) fechar(); });
  }

  /* ---------- atalhos globais ---------- */
  addEventListener('keydown', e => {
    const alvo = document.activeElement;
    const digitando = alvo && (/^(INPUT|TEXTAREA|SELECT)$/.test(alvo.tagName) || alvo.isContentEditable);
    const ctrl = e.ctrlKey || e.metaKey;

    if (ctrl && !e.shiftKey && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); estaAberto() ? fechar() : abrir(); return; }
    if (e.key === 'F1') { e.preventDefault(); abrir(); return; }
    if (estaAberto() && e.key === 'Escape') { e.preventDefault(); fechar(); return; }
    if (digitando) return;

    if (ctrl && !e.shiftKey && /^[1-5]$/.test(e.key)) {
      e.preventDefault();
      irParaAba(['furana', 'mapa', 'tar', 'notas', 'est'][+e.key - 1]);
      return;
    }
    if (ctrl && e.shiftKey && (e.key === 'n' || e.key === 'N')) { e.preventDefault(); window.nova && nova(); return; }
    if (ctrl && !e.shiftKey && (e.key === 'm' || e.key === 'M')) { e.preventDefault(); window.setMic && setMic(!window.muted); return; }
    if (ctrl && e.key === 'Tab') {
      const ordem = ['furana', 'mapa', 'tar', 'notas', 'est'];
      const atual = $('#palco')?.dataset.aba || 'furana';
      e.preventDefault();
      irParaAba(ordem[(ordem.indexOf(atual) + 1) % ordem.length]);
      return;
    }
    if (e.key === '?' && e.shiftKey) { e.preventDefault(); abrir(); }
  });

  /* ---------- data no cabeçalho ---------- */
  atualizarDataTopo();
  setInterval(atualizarDataTopo, 30000);

  /* ---------- inicialização silenciosa ---------- */
  try {
    aplicarTema(ler(LS.tema, 'escuro'));
    aplicarDensidade(ler(LS.dens, 'normal'));

    // exibe o último acesso, se houver
    const ultimo = ler(LS.ultimoAcesso, '');
    const kU = $('#k-ultimo');
    if (kU) kU.textContent = ultimo
      ? new Date(ultimo).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
      : 'agora';
    gravar(LS.ultimoAcesso, new Date().toISOString());
  } catch {}

  /* ---------- API pública ---------- */
  window.FuranaUI = {
    abrirBusca: abrir, fecharBusca: fechar,
    aplicarTema, alternarTema, temaAtual,
    aplicarDensidade, densAtual,
    alternarFavorito, comandos: CMD
  };
})();
