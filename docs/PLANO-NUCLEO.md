# Furana — Núcleo de Agentes, Memória e Autonomia
## Diagnóstico técnico e plano de implementação

> Documento de planejamento. Escrito antes das alterações estruturais, conforme a Fase 1.

## 1. Diagnóstico do projeto existente

### 1.1 Arquitetura atual

| Camada | Arquivo(s) | Responsabilidade |
|---|---|---|
| Desktop | `main.js` | Electron, janela, menu, permissões, captura de tela, ponte local |
| Ponte HTTP | `server.js` (~1.426 linhas) | API local, chat, OpenCode, voz, dados, Stream Deck, email, Spotify, PC, Tor, Globo |
| Inteligência | OpenCode (processo externo, API V1/V2) | Sessões, agentes, ferramentas, modelos, MCP, permissões |
| Persona | `persona.md` + `opencode.json` | Identidade, comportamento, agente `furana` |
| Interface | `public/index.html`, `public/*.js`, `public/*.css` | Voz, chat, abas, tarefas, notas, mapa mental, estatísticas, configurações |
| Dados do usuário | `data/furana.json` | Agenda, tarefas, mapas, notas, notificações, uso |
| Integrações | `email.js`, `spotify.js`, `musica.js`, `obsidian.js`, `pc.js`, `discord.js`, `tor.js` | Serviços externos e controle do PC |
| Globo 3D | `globe-server.mjs`, `gods-eye-view/` | God's Eye View e câmeras públicas |

### 1.2 O que já existe e será reutilizado

- **Inteligência e personalidade**: agente `furana` no OpenCode, `persona.md`, fallback de modelos, visão multimodal.
- **Ferramentas**: leitura/escrita/glob/grep/bash/task/websearch/webfetch via OpenCode; MCP `rea`.
- **Controle do PC**: `pc.js` (mouse, teclado, janelas, screenshot) e `main.js` (abrir apps/janelas).
- **Visão e audição**: webcam/tela no front-end, STT/TTS (ElevenLabs + navegador).
- **Memória atual**: sessão contínua do OpenCode, `contexto()` com agenda/tarefas, Obsidian como cofre de notas.
- **Projetos/tarefas**: kanban em `public/tarefas.js` persistido em `data/furana.json`.
- **Eventos/notificações**: `Trabalho.notificar`, sino, toasts, lembretes.
- **Segurança existente**: bloqueio por rosto/senha, permissões do OpenCode, `opencode.json`, auditoria inexistente.
- **Tor**: `tor.js` com garantia de conexão e watchdog.
- **Stream Deck**: API própria com token e desbloqueio.

### 1.3 Lacunas identificadas

1. Não há orquestração de múltiplos agentes nem execução paralela de tarefas.
2. A memória é apenas a sessão do OpenCode + resumo de agenda; não há índice pesquisável, categorias, retenção ou deduplicação.
3. Não há monitoramento proativo nem níveis de autonomia.
4. Não há entidade “projeto” nem ambientes de trabalho persistentes.
5. Não há aprendizado de padrões de trabalho.
6. Não há previsões, custos por tarefa ou análise de gargalos.
7. O gerenciador de modelos é uma lista fixa em `server.js`, sem capacidades/custos/estatísticas.
8. Não há política central de permissões, aprovações ou trilha de auditoria para ações autônomas.
9. A interface não expõe execuções, agentes, memória, projetos, sugestões ou custos.

### 1.4 Restrições e decisões de arquitetura

- **Não recriar** inteligência, persona, visão, audição, PC, email, Spotify, Obsidian ou Tor. O novo núcleo **usa** esses módulos.
- **OpenCode é o motor de execução**: cada agente especializado é um agente nativo do OpenCode (`agents` no `opencode.json`), executado em sessão própria via API V1/V2. Não será criado um runtime de LLM paralelo.
- **Sem novas dependências**: apenas Node 18+ (fs, crypto, http, child_process, node:test). Persistência em JSON atômico + JSONL de auditoria.
- **Baixo acoplamento**: `core/` não importa `server.js`; recebe um *adapter* com funções de sessão/modelos e callbacks de dados/apps.
- **Compatibilidade**: `data/furana.json` permanece intacto. O núcleo usa `data/core/` próprio.
- **Segurança primeiro**: endpoints do núcleo só aceitam loopback (ou token local); ações sensíveis exigem aprovação explícita; agentes têm permissões mínimas.
- **Nada de placeholders**: cada módulo persiste, executa e é testável. Quando não há dados suficientes, retorna confiança baixa e explica a base — nunca inventa certeza.

## 2. Plano de implementação

### Fase 2 — Núcleo inteligente
- `core/modelos.js`: catálogo de modelos com capacidades, custo, classificação de tarefa, seleção, fallback, preferência manual, estatísticas de uso.
- `core/agentes.js`: 7 agentes especializados + coordenador + validador, com prompts e permissões.
- `core/orquestrador.js`: plano em DAG, execução paralela, dependências, blackboard, retry, validação, relatório, pausa/cancelamento/retomada.
- `core/eventos.js`: barramento de eventos para progresso em tempo real.
- `core/adaptador-opencode.js` (no `server.js`): sessões filhas reais no OpenCode.

### Fase 3 — Inteligência contextual
- `core/memoria.js`: 6 categorias, indexação TF-IDF + embeddings opcionais (Gemini), deduplicação, atualização, retenção, busca contextual.
- `core/projetos.js`: CRUD de projetos, varredura de arquivos/git, tarefas e memórias relacionadas, preparação de ambiente, resumo.
- Integração no `chat()`: injeta memória/projeto/padrões e registra a conversa.

### Fase 4 — Automação
- `core/proativo.js`: prazos, tarefas esquecidas, erros recorrentes, projetos parados, relatórios periódicos, sugestões.
- `core/clone.js`: padrões de trabalho aprendidos mediante autorização, com revisão/exclusão.
- Níveis de autonomia 1–4 e aprovações.

### Fase 5 — Inteligência analítica
- `core/previsao.js`: prazos, custos, gargalos, cenários e tendências, sempre com confiança e base.

### Fase 6 — Interface e segurança
- `core/seguranca.js`: permissões por agente, aprovações, autonomia, auditoria encadeada, redação de credenciais.
- Aba **Núcleo** em `public/nucleo.js` + `public/nucleo.css`: objetivos, execuções, agentes, memória, projetos, sugestões, modelos, padrões, previsões, aprovações e auditoria.

### Fase 7 — Testes e documentação
- `core/tests/*.test.js` com `node:test` (armazenamento, memória, segurança, modelos, previsão, orquestrador com adapter falso).
- `docs/NUCLEO.md`: arquitetura, APIs, autonomia, permissões, dados e operação.
- Scripts npm `test` e `test:core`; inclusão de `core/` no empacotamento.

## 3. Contratos principais

### 3.1 Adapter do OpenCode (fornecido pelo `server.js`)

```js
{
  listarAgentes(): Promise<string[]>,
  listarModelos(): Promise<Array<{ id, nome, ... }>>,
  executarTarefa({ agente, prompt, modelo, projetoId, timeoutMs, sinal }):
    Promise<{ texto, uso: { tokens, custo, modelo }, sessaoId }>,
  abortar(sessaoId): Promise<void>
}
```

### 3.2 Dados persistidos em `data/core/`

- `seguranca.json` — autonomia, aprovações, ações autoautorizadas.
- `auditoria.jsonl` — trilha encadeada por hash.
- `modelos.json` — preferências e uso agregado.
- `memoria.json` — itens e vetores.
- `projetos.json` — projetos e estado de ambiente.
- `clone.json` — padrões aprendidos.
- `execucoes.json` — planos, tarefas, eventos e relatórios.
- `proativo.json` — sugestões e relatórios.
- `logs/*.jsonl` — logs estruturados por módulo.

## 4. Critérios de validação

- `node --check` em todos os arquivos novos/alterados.
- `node --test core/tests` verde.
- Teste do orquestrador com adapter falso: paralelismo, dependências, retry, cancelamento, retomada e relatório.
- Teste de memória: inserção, deduplicação, busca, retenção e redação de segredos.
- Teste de segurança: agente sem permissão é bloqueado; ação sensível gera aprovação; auditoria íntegra.
- Teste de previsão: sem histórico → confiança 0; com histórico → faixa e base explícitas.
- Smoke test HTTP do app: `/api/core/estado`, criação de projeto, memória, execução e aprovação.

## 5. Fora do escopo desta entrega

- Substituir o OpenCode ou criar um runtime próprio de LLM.
- Treinar modelos locais.
- Comunicação externa autônoma em nome do usuário.
- UI 3D espacial completa (a aba Núcleo entrega painéis funcionais, não uma cena 3D decorativa).
