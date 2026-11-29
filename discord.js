// Furana — bot do Discord. Ativado quando DISCORD_BOT_TOKEN estiver no .env.
// Mensagens que comecem com o prefixo (padrão "!furana ") ou que mencionem o bot são respondidas pela Furana.
module.exports = function iniciarDiscord(chat) {
  const token = process.env.DISCORD_BOT_TOKEN;
  if (!token) return;
  let Discord;
  try { Discord = require('discord.js'); } catch (e) { console.log('⚠ discord.js não instalado; bot do Discord desativado.'); return; }
  const { Client, GatewayIntentBits, PermissionFlagsBits, ChannelType } = Discord;
  const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent] });
  const prefixo = process.env.DISCORD_PREFIX || '!furana ';
  const canalPermitido = process.env.DISCORD_CHANNEL_ID || '';
  client.on('ready', () => console.log(`Discord: bot conectado como ${client.user.tag}`));
  client.on('messageCreate', async (msg) => {
    if (msg.author.bot) return;
    if (canalPermitido && msg.channel.id !== canalPermitido) return;
    // Gate de acesso: só responde se a mensagem/usuário "tiver" o @cachorro_melo2
    const temCachorroMelo = (() => {
      try {
        if (msg.author && (msg.author.username === 'cachorro_melo2' || String(msg.author.tag || '').startsWith('cachorro_melo2'))) return true;
        if (msg.mentions && msg.mentions.users && msg.mentions.users.some(u => u.username === 'cachorro_melo2' || String(u.tag || '').startsWith('cachorro_melo2'))) return true;
        if (msg.mentions && msg.mentions.roles && msg.mentions.roles.some(r => String(r.name || '').toLowerCase() === 'cachorro_melo2')) return true;
        if (msg.member && msg.member.roles && msg.member.roles.cache && msg.member.roles.cache.some(r => String(r.name || '').toLowerCase() === 'cachorro_melo2')) return true;
        if (typeof msg.content === 'string' && msg.content.toLowerCase().includes('@cachorro_melo2')) return true;
      } catch (e) {}
      return false;
    })();
    if (!temCachorroMelo) { console.log('Discord: ignorado (sem @cachorro_melo2)'); return; }
    console.log('Discord MSG:', JSON.stringify(msg.content), 'from', msg.author.tag, 'channel', msg.channel.id);
    let texto = null;
    if (msg.content.startsWith(prefixo)) texto = msg.content.slice(prefixo.length).trim();
    else if (client.user && msg.mentions.has(client.user)) texto = msg.content.replace(/<@!?\d+>/g, '').trim();
    if (!texto) { console.log('Discord: ignorado (sem prefixo/mention)'); return; }
    if (/^setup(\\s|$)/i.test(texto) || /^configurar(\\s|$)/i.test(texto)) {
      if (!msg.guild) { await msg.reply('Esse comando só funciona em servidor.'); return; }
      if (!msg.member?.permissions?.has(PermissionFlagsBits.Administrator)) { await msg.reply('Apenas administradores podem configurar o servidor.'); return; }
      try { await configurarServidor(msg.guild, msg); }
      catch (e) { console.log('Discord setup erro:', e?.stack || e); await msg.reply('Erro na configuração: ' + (e?.message || e)).catch(()=>{}); }
      return;
    }
    console.log('Discord: respondendo ->', texto);
    try {
      await msg.channel.sendTyping();
      const { reply } = await chat({ text: texto }, null);
      console.log('Discord: reply=', String(reply).slice(0, 200));
      const pedacos = String(reply || 'Pronto.').match(/[\s\S]{1,1900}/g) || [''];
      for (const p of pedacos) await msg.reply(p);
    } catch (e) {
      console.log('Discord: erro ao responder:', e?.stack || e);
      await msg.reply('Erro: ' + (e?.message || e)).catch(() => {});
    }
  });
  async function configurarServidor(guild, msg) {
    const say = (t) => msg.reply(t).catch(() => {});
    await say('🔧 Configurando o servidor. Isso pode levar ~1 minuto...');
    const R = PermissionFlagsBits;
    // --- cargos ---
    const roleDefs = [
      { key: 'admin', name: '👑 Irmãozão', color: 0x8B0000 },
      { key: 'youtuber', name: '🎥 Irmão Youtuber', color: 0xFF69B4 },
      { key: 'mods', name: '🧩 Irmão Mods', color: 0x00C853 },
      { key: 'cheats', name: '🧪 Irmão Cheats', color: 0xFFD600 },
      { key: 'pvp', name: '⚔️ Irmão PVP', color: 0xFF6D00 },
      { key: 'rp', name: '🎭 Irmão RP', color: 0x7C4DFF },
      { key: 'member', name: '🐺 Irmão', color: 0x9E9E9E },
      { key: 'bot', name: '🤖 Bot', color: 0x1565C0 },
    ];
    const roles = {};
    for (const rd of roleDefs) {
      let role = guild.roles.cache.find(r => r.name === rd.name);
      if (!role) role = await guild.roles.create({ name: rd.name, colors: { primaryColor: rd.color }, hoist: true, mentionable: false });
      roles[rd.key] = role;
    }
    // hierarquia (topo -> base): admin, youtuber, mods, cheats, pvp, rp, member, bot
    const ordem = ['admin','youtuber','mods','cheats','pvp','rp','member','bot'];
    try {
      let pos = guild.roles.cache.filter(r => r.name !== '@everyone').size;
      for (const key of ordem) {
        await roles[key].setPosition(pos--).catch(() => {});
      }
    } catch {}
    const admin = roles.admin, member = roles.member;
    const everyone = guild.roles.everyone;

    const allowFull = [R.ViewChannel, R.SendMessages, R.ReadMessageHistory, R.Connect, R.Speak];
    const over = (allow = [], deny = []) => ({ allow, deny });

    async function makeCat(name) {
      let c = guild.channels.cache.find(x => x.name === name && x.type === ChannelType.GuildCategory);
      if (!c) c = await guild.channels.create({ name, type: ChannelType.GuildCategory });
      return c;
    }
    async function makeText(name, parent, topic, ow = []) {
      let c = guild.channels.cache.find(x => x.name === name && x.type === ChannelType.GuildText && x.parentId === parent?.id);
      if (c) { if (topic) await c.setTopic(topic).catch(() => {}); return c; }
      return guild.channels.create({ name, type: ChannelType.GuildText, parent, topic, permissionOverwrites: ow });
    }
    async function makeVoice(name, parent, ow = []) {
      let c = guild.channels.cache.find(x => x.name === name && x.type === ChannelType.GuildVoice && x.parentId === parent?.id);
      if (c) return c;
      return guild.channels.create({ name, type: ChannelType.GuildVoice, parent, permissionOverwrites: ow });
    }

    const denyAll = [{ id: everyone.id, deny: [R.ViewChannel] }];
    const adminOnly = [{ id: everyone.id, deny: [R.ViewChannel] }, { id: member.id, deny: [R.ViewChannel] }, { id: admin.id, allow: allowFull }];
    const viewAllSendAdmin = [{ id: everyone.id, allow: [R.ViewChannel], deny: [R.SendMessages] }, { id: admin.id, allow: [R.ViewChannel, R.SendMessages] }];

    // --- categorias públicas ---
    const catGeral = await makeCat('📌 GERAL');
    const catComunidade = await makeCat('🔥 COMUNIDADE');
    const catBots = await makeCat('🤖 BOTS');
    const catVoz = await makeCat('🔊 VOZ PÚBLICA');

    // públicos gerais
    await makeText('📜・regras', catGeral, '📜 Leia antes de tudo. Quebrar regra = anúncio penal.', [{ id: everyone.id, allow: [R.ViewChannel], deny: [R.SendMessages] }, { id: admin.id, allow: [R.ViewChannel, R.SendMessages] }]);
    await makeText('📢・anúncios', catGeral, '📢 Avisos importantes da Irmandade.', [{ id: everyone.id, allow: [R.ViewChannel], deny: [R.SendMessages] }, { id: admin.id, allow: [R.ViewChannel, R.SendMessages] }]);
    await makeText('🛠️・atualizações', catGeral, '🛠️ O que mudou no Frederic.', [{ id: everyone.id, allow: [R.ViewChannel], deny: [R.SendMessages] }, { id: admin.id, allow: [R.ViewChannel, R.SendMessages] }]);
    await makeText('👋・boas-vindas', catGeral, '👋 Bem-vindo à Irmandade, Irmão!');
    await makeText('💡・sugestões', catGeral, '💡 Manda a ideia, a staff avalia.');
    await makeText('❓・dúvidas', catGeral, '❓ Pergunta aí, alguém responde.');
    await makeText('🔥・caos', catComunidade, '🔥 Aqui é bagunça, mas com respeito.');
    await makeText('😂・memes', catComunidade, '😂 Meme ruim = ban de 3s (brincadeira).');
    await makeText('🤖・bot-comandos', catBots, '🤖 Use bots aqui pra não poluir.');
    await makeText('🎵・música', catBots, '🎵 Peça sua música.');
    await makeVoice('🔊 Lobby', catVoz);
    await makeVoice('🎶 Música', catVoz);
    await makeVoice('💤 AFK', catVoz);

    // especiais
    await makeText('🚔・anúncios-penais', catGeral, '🚔 Toda infração vira registro público. Cuidado.', viewAllSendAdmin);
    await makeText('🎁・sorteios', catGeral, '🎁 Sorteios semanais da Irmandade.', viewAllSendAdmin);

    // categorias restritas
    const restritas = [
      { key: 'rp', emoji: '🎭', nome: 'RP', cargo: roles.rp, topic: '🎭 Interpretação e história.' },
      { key: 'pvp', emoji: '⚔️', nome: 'PVP', cargo: roles.pvp, topic: '⚔️ Combate, torneios e desafios.' },
      { key: 'cheats', emoji: '🧪', nome: 'Cheats', cargo: roles.cheats, topic: '🧪 Mods e cheats (só pra quem tem cargo).' },
      { key: 'mods', emoji: '🧩', nome: 'Mods', cargo: roles.mods, topic: '🧩 Discussão de mods.' },
      { key: 'youtubers', emoji: '🎥', nome: 'Youtubers', cargo: roles.youtuber, topic: '🎥 Conteúdo, collabs e divulgação.' },
    ];
    for (const r of restritas) {
      const cat = await makeCat(`${r.emoji} ${r.nome.toUpperCase()}`);
      const ow = [{ id: everyone.id, deny: [R.ViewChannel] }, { id: admin.id, allow: allowFull }, { id: r.cargo.id, allow: allowFull }];
      await makeText(`${r.emoji}・geral-${r.key}`, cat, r.topic, ow);
      await makeVoice(`${r.emoji}・cal-${r.key}`, cat, ow);
    }

    // admin
    const catAdmin = await makeCat('🛡️ ADMIN');
    const adminOw = [{ id: everyone.id, deny: [R.ViewChannel] }, { id: member.id, deny: [R.ViewChannel] }, { id: admin.id, allow: allowFull }];
    await makeText('💬・admin-chat', catAdmin, '💬 Só a Irmandade fala aqui.', adminOw);
    await makeText('📊・admin-logs', catAdmin, '📊 Log geral do servidor.', adminOw);
    await makeText('⚖️・admin-punições', catAdmin, '⚖️ Histórico interno de punições.', adminOw);
    await makeText('🚨・admin-denúncias', catAdmin, '🚨 Toda denúncia aparece aqui.', adminOw);
    await makeText('🎫・admin-tickets', catAdmin, '🎫 Atendimento da staff.', adminOw);
    await makeText('⚙️・admin-config', catAdmin, '⚙️ Configuração do servidor.', adminOw);
    await makeVoice('🔊 🛡️・cal-admin', catAdmin, adminOw);

    // auto-role
    client.on('guildMemberAdd', async (m) => {
      try { await m.roles.add(member); } catch {}
    });

    await say('✅ Servidor configurado! Cargos, categorias, canais e permissões criados.');
  }

  client.login(token).catch(e => console.log('⚠ Discord: falha no login:', e?.message || e, '| Se for "Used disallowed intents", ative o "Message Content Intent" no Discord Developer Portal (Bot → Privileged Gateway Intents).'));
};