# Núcleo da Furana

O Núcleo é a camada de agentes, memória, projetos, proatividade, padrões e previsões da Furana.
Ele não substitui o OpenCode nem a sessão de chat: o OpenCode continua sendo o motor de inteligência,
e o Núcleo orquestra tarefas em cima dele.

## Arquitetura

- `core/armazenamento.js`: persistência JSON atômica (tmp + rename), fila por arquivo, JSONL com rotação.
- `core/eventos.js`: barramento de eventos in-process com histórico.
- `core/seguranca.js`: 4 níveis de autonomia, permissões por agente, aprovações de uso único, auditoria encadeada por SHA-256, redação de segredos.
- `core/modelos.js`: catálogo, classificação de tarefa, pontuação, preferência manual, fallback, bloqueio por cota, estatísticas.
- `core/agentes.js`: 9 papéis (coordenador, validador, dev, pesquisa, dados, arquivos, plano, problemas, automação) com prompts e permissões lógicas.
- `core/memoria.js`: 6 categorias, TF-IDF + embeddings opcionais, deduplicação, retenção, contexto para o chat.
- `core/projetos.js`: CRUD de projetos, tarefas, varredura somente leitura de pasta/git, resumos, detecção de projetos parados.
- `core/orquestrador.js`: planos em DAG, execução paralela, dependências, blackboard, retry, timeout, validação, consolidação, relatório, pausa/retomada/cancelamento.
- `core/proativo.js`: sugestões, relatórios, análise periódica.
- `core/clone.js`: aprendizado de padrões repetidos com confirmação explícita do usuário.
- `core/previsao.js`: carga, risco, tempo disponível, velocidade de projetos, custos, gargalos, tendências, cenários, confiança e limitações.

O `server.js` instancia todos os módulos em `core/`, expõe `/api/core/*` e injeta contexto do Núcleo no chat.

## Aba Núcleo (UI)

A aba `Núcleo` em `public/index.html` expõe:

- Visão geral: autonomia, execuções, memória, projetos, sugestões, padrões, previsão, modelos e agentes.
- Execuções: criação, detalhes, pausa, retomada, cancelamento.
- Memória: registro, busca, promoção, retenção.
- Projetos: criação, tarefas, sincronização de pasta, status.
- Sugestões: aceitar/dispensar, analisar, relatório.
- Padrões: confirmar/ignorar/excluir, aprender.
- Previsão: gerar e visualizar.
- Segurança: autonomia, aprovações, auditoria, permissões.

Arquivos: `public/nucleo.js`, `public/nucleo.css`. Registrado em `ABAS` (`public/dados.js`) e visibilidade em `public/trabalho.css`.

## Endpoints `/api/core`

- `GET /estado`
- `GET /eventos`
- `GET|POST /seguranca`, `POST /seguranca/autonomia`, `POST /seguranca/autoautorizado`
- `GET /modelos`, `POST /modelos/preferir|bloquear|desbloquear`
- `GET|POST|PATCH|DELETE /memoria`, `GET /memoria/buscar`, `POST /memoria/retencao|configurar`, `POST /memoria/:id/promover`
- `GET|POST|PATCH|DELETE /projetos`, `POST /projetos/:id/sincronizar`, `POST|PATCH|DELETE /projetos/:id/tarefas...`
- `GET|POST /execucoes`, `GET /execucoes/:id`, `POST /execucoes/:id/iniciar|pausar|retomar|cancelar`
- `GET|POST /proativo`, `POST /proativo/analisar|configurar|relatorio`, `POST /proativo/sugestoes/:id/decidir`
- `GET /clone`, `POST /clone/analisar|configurar`, `POST /clone/:id/decidir`, `DELETE /clone/:id`
- `GET|POST /previsao`, `GET /previsao/historico`, `POST /previsao/configurar`
- `GET /aprovacoes`, `POST /aprovacoes/:id`

## Segurança

- Ações sensíveis (PC, externo, excluir, abrir app, credencial) exigem autonomia 3 ou 4 e aprovação explícita.
- Aprovações são de uso único e expiram.
- Auditoria é encadeada por SHA-256; `verificarAuditoria()` valida a cadeia.
- Segredos são redigidos nos logs e na auditoria.
- Proatividade nunca executa ações sensíveis sem autorização.

## Testes

`npm test` roda `node --test core/tests/*.test.js` (13 testes). Cobrem armazenamento, segurança, modelos, agentes, memória, projetos, orquestrador, proativo, clone e previsão.

## Encerramento

`server.js` registra `pararNucleo()` em `exit`/`SIGINT`/`SIGTERM`: para o timer proativo, encerra a memória e faz flush do armazenamento. O Electron chama `pararNucleo()` no `will-quit`.