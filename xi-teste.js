// Furana — teste do ElevenLabs (usado pelo diagnóstico do app e pelo diagnostico.bat). Não imprime as chaves inteiras.
try { const { Agent, setGlobalDispatcher } = require("undici"); setGlobalDispatcher(new Agent({ connect: { rejectUnauthorized: false } })); } catch {}
const VOZ_TESTE = 'cgSgspJ2msm6clMCkdW9'; // Jessica (voz pronta); só serve para o teste de fala

const descreve = (r, j) => {
  const d = j?.detail, cod = typeof d === 'string' ? d : d?.status || '';
  return `HTTP ${r.status}${cod ? ' ' + cod : ''}${d?.message ? ' — ' + d.message : ''}`;
};
const incomum = t => /unusual_activity|abuse|free_users_not_allowed|too_many_free|detected/i.test(t);

async function testarElevenLabs(keys, url = 'https://api.elevenlabs.io') {
  const out = { rede: '', chaves: [], dica: '' };
  if (!keys.length) { out.rede = 'nenhuma chave configurada (ELEVENLABS_API_KEY no .env)'; out.dica = 'Coloque a chave do ElevenLabs no arquivo .env.'; return out; }
  try { const r = await fetch(url + '/v1/models', { headers: { 'xi-api-key': keys[0] }, signal: AbortSignal.timeout(12000) }); out.rede = `alcançou o ElevenLabs (HTTP ${r.status})`; }
  catch (e) {
    out.rede = 'NÃO alcançou o ElevenLabs: ' + (e.cause?.code || e.cause?.message || e.message);
    out.dica = 'Este computador não está conseguindo acessar api.elevenlabs.io. Verifique a internet, VPN/proxy, firewall ou antivírus (libere o Furana/Node).';
    return out;
  }
  let incomumVisto = false, algumOk = false;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i], h = { 'xi-api-key': k }, it = { n: i + 1, chave: '…' + k.slice(-4), creditos: '', fala: '' };
    try {
      const r = await fetch(url + '/v1/user/subscription', { headers: h, signal: AbortSignal.timeout(12000) }), j = await r.json().catch(() => ({}));
      it.creditos = r.ok ? `${Math.max(0, (j.character_limit || 0) - (j.character_count || 0))} de ${j.character_limit} caracteres restantes (plano ${j.tier || '?'})` : 'não consegui ler os créditos: ' + descreve(r, j);
      if (!r.ok && incomum(JSON.stringify(j))) incomumVisto = true;
    } catch (e) { it.creditos = 'erro de rede: ' + (e.cause?.code || e.message); }
    try { // fala mínima ("oi" = 2 caracteres) para provar que a chave consegue sintetizar
      const r = await fetch(`${url}/v1/text-to-speech/${VOZ_TESTE}?output_format=mp3_22050_32`, { method: 'POST', signal: AbortSignal.timeout(20000),
        headers: { ...h, 'content-type': 'application/json' }, body: JSON.stringify({ text: 'oi', model_id: 'eleven_flash_v2_5', language_code: 'pt' }) });
      if (r.ok) { it.fala = 'OK'; algumOk = true; }
      else {
        const j = await r.json().catch(() => ({}));
        if ((r.status === 404 || r.status === 400) && /voice/i.test(JSON.stringify(j))) { it.fala = 'OK (a chave foi aceita; só a voz de teste não existe nesta conta)'; algumOk = true; } // erro de voz, não de chave
        else { it.fala = 'FALHOU: ' + descreve(r, j); if (incomum(JSON.stringify(j))) incomumVisto = true; }
      }
    } catch (e) { it.fala = 'erro de rede: ' + (e.cause?.code || e.message); }
    out.chaves.push(it);
  }
  if (!algumOk) out.dica = incomumVisto
    ? 'O ElevenLabs bloqueou o uso GRATUITO por "atividade incomum". Isso acontece com VPN/proxy, rede compartilhada ou várias contas gratuitas no mesmo IP. Desligue a VPN; se continuar, só um plano pago libera.'
    : 'Nenhuma chave conseguiu falar. Veja o motivo de cada chave acima (créditos zerados, chave inválida ou sem permissão de Text to Speech).';
  return out;
}
const formatar = x => [`Rede: ${x.rede}`, ...x.chaves.map(c => `  chave ${c.n} (${c.chave}): fala ${c.fala} | créditos: ${c.creditos}`), x.dica ? `>> ${x.dica}` : ''].filter(Boolean).join('\n');

module.exports = { testarElevenLabs, formatar };
