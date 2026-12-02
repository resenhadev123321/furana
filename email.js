// Furana — módulo de integração de email (IMAP + SMTP via nodemailer)
// Suporta Gmail, Outlook/Hotmail e servidores IMAP genéricos.
'use strict';

const Imap  = require('imap');
const { simpleParser } = (() => { try { return require('mailparser'); } catch { return { simpleParser: null }; } })();
const path  = require('path');
const fs    = require('fs');

// ---- Estado em memória ----
let contas = [];          // [{ id, nome, tipo, host, port, user, password, tls, smtp }]
let cacheEmails = {};     // id → [{ uid, assunto, de, para, data, lido, corpo }]
let listeners = [];       // callbacks de atualização: (id) => void

const DATA_DIR = process.env.FURANA_DATA ? path.dirname(process.env.FURANA_DATA) : path.join(__dirname, 'data');
const CONTAS_FILE = path.join(DATA_DIR, 'email-contas.json');

function lerContas() {
  try { return JSON.parse(fs.readFileSync(CONTAS_FILE, 'utf8')); } catch { return []; }
}
function gravarContas(c) {
  try {
    fs.mkdirSync(path.dirname(CONTAS_FILE), { recursive: true });
    fs.writeFileSync(CONTAS_FILE, JSON.stringify(c, null, 2));
  } catch (e) { console.warn('email: não consegui gravar contas', e.message); }
}

contas = lerContas();

// ---- Helpers ----
const PROVIDERS = {
  gmail:    { host: 'imap.gmail.com',   port: 993, tls: true,  smtpHost: 'smtp.gmail.com',   smtpPort: 465, smtpTls: true  },
  outlook:  { host: 'outlook.office365.com', port: 993, tls: true, smtpHost: 'smtp.office365.com', smtpPort: 587, smtpTls: false },
  yahoo:    { host: 'imap.mail.yahoo.com',   port: 993, tls: true, smtpHost: 'smtp.mail.yahoo.com', smtpPort: 465, smtpTls: true },
  hotmail:  { host: 'outlook.office365.com', port: 993, tls: true, smtpHost: 'smtp.office365.com', smtpPort: 587, smtpTls: false },
  icloud:   { host: 'imap.mail.me.com',      port: 993, tls: true, smtpHost: 'smtp.mail.me.com', smtpPort: 587, smtpTls: true  },
};

function providerParaConta(tipo, hostCustom, portCustom) {
  const p = PROVIDERS[tipo] || {};
  return {
    host: hostCustom || p.host || '',
    port: portCustom || p.port || 993,
    tls:  p.tls !== false,
    smtpHost: p.smtpHost || '',
    smtpPort: p.smtpPort || 587,
    smtpTls:  p.smtpTls || false,
  };
}

// ---- Testar conexão IMAP ----
function testarConexao(cfg) {
  return new Promise((resolve, reject) => {
    const imap = new Imap({
      user:     cfg.user,
      password: cfg.password,
      host:     cfg.host,
      port:     cfg.port,
      tls:      cfg.tls !== false,
      tlsOptions: { rejectUnauthorized: false },
      connTimeout: 10000,
      authTimeout: 8000,
    });
    const done = (ok, err) => { try { imap.end(); } catch {} ok ? resolve({ ok: true }) : reject(err || new Error('falha')); };
    imap.once('ready', () => done(true));
    imap.once('error', e => done(false, e));
    imap.connect();
  });
}

// ---- Buscar emails de uma caixa de entrada ----
function buscarEmails(conta, caixa = 'INBOX', limite = 20) {
  return new Promise((resolve, reject) => {
    const imap = new Imap({
      user:     conta.user,
      password: conta.password,
      host:     conta.host,
      port:     conta.port,
      tls:      conta.tls !== false,
      tlsOptions: { rejectUnauthorized: false },
      connTimeout: 15000,
      authTimeout: 10000,
    });

    imap.once('ready', () => {
      imap.openBox(caixa, true, (err, box) => {
        if (err) { imap.end(); return reject(err); }
        const total = box.messages.total;
        if (!total) { imap.end(); return resolve([]); }

        const inicio = Math.max(1, total - limite + 1);
        const f = imap.seq.fetch(`${inicio}:${total}`, {
          bodies: ['HEADER.FIELDS (FROM TO SUBJECT DATE MESSAGE-ID)', 'TEXT'],
          struct: true,
        });

        const msgs = [];
        f.on('message', (msg, seqno) => {
          const m = { seqno, assunto: '', de: '', para: '', data: '', lido: false, corpo: '' };
          msg.on('body', (stream, info) => {
            let buf = '';
            stream.on('data', c => buf += c.toString());
            stream.once('end', () => {
              if (info.which.startsWith('HEADER')) {
                const h = Imap.parseHeader(buf);
                m.assunto = (h.subject?.[0] || '(sem assunto)').replace(/=\?[^?]+\?[BQ]\?[^?]+\?=/gi, s => {
                  try { return Buffer.from(s.replace(/.*\?B\?/i,'').replace(/\?=$/,''), 'base64').toString('utf8'); } catch { return s; }
                });
                m.de   = (h.from?.[0]  || '').replace(/"?([^"<]*)"?\s*<?[^>]*>?/, '$1').trim();
                m.para = (h.to?.[0]    || '');
                m.data = (h['date']?.[0] || '');
                m.msgId = (h['message-id']?.[0] || '');
              } else {
                // pega apenas as primeiras linhas do corpo (texto simples)
                m.corpo = buf.replace(/=\r?\n/g, '').replace(/=[0-9A-F]{2}/gi, h => {
                  try { return Buffer.from(h.slice(1), 'hex').toString('utf8'); } catch { return h; }
                }).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 500);
              }
            });
          });
          msg.once('attributes', attrs => { m.uid = attrs.uid; m.lido = attrs.flags?.includes('\\Seen') || false; });
          msg.once('end', () => msgs.push(m));
        });
        f.once('error', e => { imap.end(); reject(e); });
        f.once('end', () => { imap.end(); resolve(msgs.reverse()); });
      });
    });
    imap.once('error', e => reject(e));
    imap.connect();
  });
}

// ---- Marcar como lido ----
function marcarLido(conta, uid) {
  return new Promise((resolve, reject) => {
    const imap = new Imap({
      user: conta.user, password: conta.password, host: conta.host,
      port: conta.port, tls: conta.tls !== false, tlsOptions: { rejectUnauthorized: false },
    });
    imap.once('ready', () => {
      imap.openBox('INBOX', false, (err) => {
        if (err) { imap.end(); return reject(err); }
        imap.addFlags(uid, ['\\Seen'], e2 => { imap.end(); e2 ? reject(e2) : resolve({ ok: true }); });
      });
    });
    imap.once('error', reject);
    imap.connect();
  });
}

// ---- Enviar email via SMTP (usando somente http+child_process, sem nodemailer) ----
// Usa o comando `sendmail` se disponível, senão usa net/tls diretamente de forma simples.
// Para Gmail/Outlook com App Password basta o SMTP padrão.
async function enviarEmail(conta, { para, assunto, corpo }) {
  // tenta usar nodemailer se instalado
  try {
    const nodemailer = require('nodemailer');
    const transporter = nodemailer.createTransport({
      host: conta.smtpHost,
      port: conta.smtpPort,
      secure: conta.smtpTls,
      auth: { user: conta.user, pass: conta.password },
      tls: { rejectUnauthorized: false },
    });
    const info = await transporter.sendMail({
      from: conta.user,
      to: para,
      subject: assunto,
      text: corpo,
    });
    return { ok: true, messageId: info.messageId };
  } catch (e) {
    if (e.code === 'MODULE_NOT_FOUND') {
      return { ok: false, erro: 'Para enviar emails instale o nodemailer: npm install nodemailer' };
    }
    throw e;
  }
}

// ---- API pública ----
module.exports = {
  PROVIDERS,
  providerParaConta,

  listarContas() {
    return contas.map(c => ({ id: c.id, nome: c.nome, tipo: c.tipo, user: c.user, host: c.host, port: c.port }));
  },

  obterConta(id) {
    return contas.find(c => c.id === id);
  },

  async adicionarConta(dados) {
    const { nome, tipo, user, password, hostCustom, portCustom } = dados;
    if (!user || !password) throw new Error('usuário e senha são obrigatórios');
    const p = providerParaConta(tipo, hostCustom, portCustom ? +portCustom : undefined);
    if (!p.host) throw new Error(`host IMAP não reconhecido para tipo "${tipo}" — informe o host manualmente`);
    // testa conexão antes de salvar
    await testarConexao({ user, password, ...p });
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const conta = { id, nome: nome || user, tipo: tipo || 'generico', user, password, ...p };
    contas.push(conta);
    gravarContas(contas);
    return { ok: true, id, nome: conta.nome };
  },

  removerConta(id) {
    contas = contas.filter(c => c.id !== id);
    delete cacheEmails[id];
    gravarContas(contas);
    return { ok: true };
  },

  async listarEmails(id, caixa = 'INBOX', limite = 20) {
    const conta = contas.find(c => c.id === id);
    if (!conta) throw new Error('conta não encontrada');
    const emails = await buscarEmails(conta, caixa, +limite);
    cacheEmails[id] = emails;
    return emails;
  },

  async marcarLido(id, uid) {
    const conta = contas.find(c => c.id === id);
    if (!conta) throw new Error('conta não encontrada');
    return marcarLido(conta, +uid);
  },

  async enviarEmail(id, dados) {
    const conta = contas.find(c => c.id === id);
    if (!conta) throw new Error('conta não encontrada');
    return enviarEmail(conta, dados);
  },

  async testarConexao(dados) {
    const { tipo, user, password, hostCustom, portCustom } = dados;
    const p = providerParaConta(tipo, hostCustom, portCustom ? +portCustom : undefined);
    if (!p.host) throw new Error(`host não encontrado para tipo "${tipo}"`);
    return testarConexao({ user, password, ...p });
  },

  // Resumo para o agente (usado no contexto do chat)
  async resumoParaAgente(limite = 5) {
    const linhas = [];
    for (const c of contas) {
      try {
        const emails = await buscarEmails(c, 'INBOX', limite);
        const naoLidos = emails.filter(e => !e.lido);
        linhas.push(`📧 ${c.nome} (${c.user}): ${naoLidos.length} não lido(s)`);
        for (const e of emails.slice(0, 3)) {
          linhas.push(`  ${e.lido ? '•' : '🔵'} [${e.de}] ${e.assunto}`);
        }
      } catch (err) {
        linhas.push(`📧 ${c.nome}: erro ao conectar (${err.message})`);
      }
    }
    return linhas.length ? linhas.join('\n') : 'Nenhuma conta de email configurada.';
  },
};
