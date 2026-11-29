/* Furana: anexos de imagem e vídeo (nas notas e nos nós do mapa mental).
   O arquivo vai cru para o servidor (POST /api/midia) e fica em <dados>/midia; no banco só ficam os metadados. */
window.Midia = (() => {
  const MAX = 200 * 1024 * 1024; // o mesmo limite do servidor
  const tipo = f => /^image\//i.test(f?.type || '') ? 'imagem' : /^video\//i.test(f?.type || '') ? 'video' : '';
  const mb = n => (n / 1048576).toFixed(1).replace('.', ',') + ' MB';
  const aviso = (t, x) => window.Trabalho?.toast ? Trabalho.toast(t, x) : console.warn(t, x);

  async function enviar(file) {
    const t = tipo(file);
    if (!t) throw new Error(`“${file.name || 'arquivo'}” não é imagem nem vídeo.`);
    if (file.size > MAX) throw new Error(`“${file.name}” tem ${mb(file.size)} — o limite é 200 MB.`);
    const r = await fetch('/api/midia?nome=' + encodeURIComponent(file.name || 'anexo'), {
      method: 'POST', headers: { 'content-type': file.type || 'application/octet-stream' }, body: file,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.midia) throw new Error(j.error || 'não consegui salvar o anexo');
    return j.midia;
  }

  function arquivos(ev) { // arquivos vindos de colar (Ctrl+V) ou de arrastar e soltar
    const dt = ev?.clipboardData || ev?.dataTransfer; if (!dt) return [];
    const out = [...(dt.files || [])];
    if (!out.length && dt.items) for (const it of dt.items) if (it.kind === 'file') { const f = it.getAsFile(); if (f) out.push(f); }
    return out.filter(f => tipo(f));
  }

  async function receber(ev, lista, mudou) { // devolve true se havia mídia (para o chamador não inserir texto)
    const arqs = arquivos(ev); if (!arqs.length) return false;
    ev.preventDefault();
    for (const f of arqs) {
      try { lista.push(await enviar(f)); mudou?.(); }
      catch (e) { aviso('Anexo não entrou', e.message); }
    }
    return true;
  }

  function html(lista) {
    return (lista || []).map((m, i) => {
      const dentro = m.tipo === 'video'
        ? `<video src="${esc(m.url)}" muted preload="metadata" playsinline></video>`
        : `<img src="${esc(m.url)}" alt="${esc(m.nome || 'anexo')}" loading="lazy">`;
      return `<figure class="mid" data-i="${i}" title="${esc(m.nome || '')}">${dentro}`
        + `<button class="mid-x" type="button" data-i="${i}" title="Remover anexo" aria-label="Remover anexo">×</button>`
        + `<figcaption>${esc(m.nome || (m.tipo === 'video' ? 'vídeo' : 'imagem'))}</figcaption></figure>`;
    }).join('');
  }

  async function remover(lista, i, mudou) {
    const m = lista[i]; if (!m) return;
    lista.splice(i, 1); mudou?.();
    try { await fetch(m.url, { method: 'DELETE' }); } catch {}
  }

  function ligar(el, lista, mudou) { // desenha a grade e trata remover / ampliar
    if (!el) return;
    el.innerHTML = html(lista);
    el.classList.toggle('vazia', !(lista || []).length);
    el.onclick = e => {
      const x = e.target.closest('.mid-x');
      if (x) { e.stopPropagation(); remover(lista, +x.dataset.i, mudou); return; }
      const f = e.target.closest('.mid');
      if (f) ver(lista[+f.dataset.i]);
    };
  }

  let caixa = null;
  function ver(m) { // ampliar: imagem inteira ou vídeo com controles
    if (!m) return;
    if (!caixa) {
      caixa = document.createElement('dialog');
      caixa.id = 'dlg-midia';
      caixa.innerHTML = '<div id="dm-caixa"></div><button class="btn" id="dm-fechar" type="button">Fechar</button>';
      caixa.addEventListener('click', e => { if (e.target === caixa || e.target.id === 'dm-fechar') caixa.close(); });
      document.body.append(caixa);
    }
    $('#dm-caixa').innerHTML = m.tipo === 'video'
      ? `<video src="${esc(m.url)}" controls autoplay playsinline></video>`
      : `<img src="${esc(m.url)}" alt="${esc(m.nome || 'anexo')}">`;
    if (!caixa.open) caixa.showModal();
  }

  function abrirSeletor(input, lista, mudou) { // botão “+ Imagem/vídeo”
    if (!input) return;
    input.value = '';
    input.onchange = async () => {
      for (const f of [...(input.files || [])]) {
        try { lista.push(await enviar(f)); mudou?.(); }
        catch (e) { aviso('Anexo não entrou', e.message); }
      }
    };
    input.click();
  }

  return { tipo, enviar, arquivos, receber, html, ligar, remover, ver, abrirSeletor };
})();

/* soltar arquivo fora de uma área de anexo não pode trocar a página pelo arquivo */
for (const ev of ['dragover', 'drop']) document.addEventListener(ev, e => {
  if ([...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault();
});
