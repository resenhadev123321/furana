# Furana — assistente de voz sobre o OpenCode

App de desktop (Electron): abre numa janela própria, sem navegador. Você fala → o navegador transcreve → a ponte manda ao OpenCode → a resposta volta falada, com o rosto da Furana mudando a cada frase. Gráficos, agenda, tarefas e pesquisas aparecem no painel.

## Requisitos
- Node.js 18+ (só para rodar ou gerar o instalador) e o OpenCode instalado (o modelo é gratuito, sem chave).
- A chave do ElevenLabs no `.env`: ela dá a voz da Furana e também **ouve você** no app (veja “Voz”).

## Rodar como app
1. Dê dois cliques em **`iniciar.bat`** (ou, no terminal, `npm install` na primeira vez e depois `npm start`). Abre a janela da Furana.
2. Toque em **Acordar a Furana**. Ela começa em modo de voz.

O app inicia o `opencode serve` sozinho, dentro da pasta de trabalho dela. É isso que carrega o agente rápido (veja “Modelo e velocidade”).

## Gerar o instalador (Windows)
Dê dois cliques em **`gerar-instalador.bat`** (ou `npm run dist`). O instalador sai em `dist/` (“Furana Setup 0.2.0.exe”). Depois de instalar, abre pelo atalho, sem terminal. Para Mac/Linux: `npm run dist:mac` / `npm run dist:linux`.
- O `.env` com a sua chave **entra dentro do instalador**. Não distribua o instalador para outras pessoas sem antes apagar o `.env` (ou gere uma chave só para elas).
- Se o Windows reclamar de “symbolic link” ao gerar, ative o Modo de Desenvolvedor do Windows ou rode o terminal como administrador.
- No app instalado, configurações e dados ficam em `%APPDATA%\Furana` (menu **Furana → Abrir pasta de configuração**): `.env`, `dados/furana.json` e `workspace/` (com `opencode.json` e `persona.md`).
- O OpenCode que a Furana usa é o instalado no computador; o app o inicia sozinho e o encerra ao fechar.

## Se a Furana não conectar ao OpenCode
A tela mostra o motivo real (barra de avisos e pílula “OPENCODE OFFLINE”). A Furana tenta subir o OpenCode sozinha sempre que ele estiver fora do ar, inclusive no meio da conversa. As causas mais comuns:
- **“Não encontrei o programa opencode”**: a Furana precisa da versão de **linha de comando** do OpenCode (o app de janela do OpenCode não basta). Instale com `npm i -g opencode-ai` (ou scoop/choco). Se já está instalado em outro lugar, copie o caminho (`where opencode` no Windows) e coloque no `.env`: `OPENCODE_BIN=C:\caminho\opencode.cmd`.
- **“O OpenCode encerrou sozinho … Ele disse: …”**: o próprio OpenCode reclamou de algo (por exemplo, erro no `opencode.json`). Tudo o que ele imprime fica em `opencode.log`, ao lado de `furana.json` (`data/` no projeto; `%APPDATA%\Furana\dados\` no app instalado).
- **“Não respondeu em 60 s”**: primeiro start lento (antivírus, banco novo). Espere e fale de novo; ela continua tentando.
- **“Está pedindo senha”**: já existe um OpenCode rodando com `OPENCODE_SERVER_PASSWORD`. Coloque a mesma senha no `.env`.
- **Porta 4096 ocupada por outro programa**: ela escolhe outra porta sozinha.

## Obsidian (conexão automática)
A Furana acha o seu cofre sozinha (pela lista que o próprio Obsidian guarda) e, ao abrir, mostra “Obsidian conectado”. Dentro do cofre ela mexe só na pasta **`Furana/`**:
- **`Furana/Notas/*.md`**: as suas notas, **nos dois sentidos**. Escreveu na Furana, aparece no Obsidian; editou ou criou um `.md` nessa pasta pelo Obsidian, aparece na Furana em até 8 s. Vale a edição mais recente. Renomear a nota também vale. O frontmatter que você puser (tags etc.) é preservado; a Furana só acrescenta `furana_id`.
- **`Furana/Tarefas.md`** (formato do plugin Tasks, com datas e prioridades), **`Furana/Agenda.md`** e **`Furana/Mapas/*.md`**: só da Furana para o Obsidian (são reescritos a cada mudança; edite na Furana).
- Nota excluída na Furana não é apagada: o arquivo vai para `Furana/Excluídas/`.
- **Pesquisar o cofre por voz:** “O que eu anotei sobre o projeto X?” faz o assistente procurar no cofre inteiro (somente leitura, por instrução).
- **Ajustes:** menu **Furana → Escolher o cofre do Obsidian…**, ou no `.env`: `OBSIDIAN_VAULT=C:\caminho\do\cofre` (ou `off` para desligar) e `OBSIDIAN_PASTA=Furana` (nome da pasta).
- Novidade: a Furana agora começa **zerada** (só os 4 calendários, sem eventos, tarefas, mapas ou notas de exemplo).

## Rodar no navegador (modo antigo)
`node server.js` e abra http://localhost:3000 no Chrome ou Edge. Continua funcionando; lá o reconhecimento de voz é o do próprio navegador.

## Voz (ElevenLabs)
A Furana fala com a API do ElevenLabs: voz feminina, jovem, com sotaque britânico (falando português).
- A chave fica no arquivo `.env` (`ELEVENLABS_API_KEY=...`). O servidor lê esse arquivo ao iniciar e faz as chamadas; o navegador nunca vê a chave. O `.env` já está no `.gitignore`.
- **Escolha da voz:** sem `ELEVENLABS_VOICE_ID`, o servidor procura na sua conta uma voz marcada como britânica + feminina (de preferência “young”) e mostra o nome no terminal (“Voz da Furana: …”). Se não achar, usa a Alice (britânica). Para fixar uma voz, copie o Voice ID no site do ElevenLabs e coloque no `.env`.
- **Modelo:** `eleven_flash_v2_5` (padrão, rápido). Troque por `eleven_multilingual_v2` em `ELEVENLABS_MODEL` se quiser mais expressividade (fica mais lento).
- **Velocidade:** ela pede o áudio de cada frase e já carrega a próxima enquanto toca a atual.
- **Várias chaves:** além de `ELEVENLABS_API_KEY`, o `.env` aceita `ELEVENLABS_API_KEY_2`, `_3` … até `_20`. A Furana usa a primeira; quando os créditos dela acabam (ou a chave é recusada), passa sozinha para a próxima e avisa na tela qual está em uso. Uma chave sem créditos fica de lado por 1 hora e depois é testada de novo; uma chave com limite de requisições, por 1 minuto. Vale para a voz e para a transcrição.
- **Voz em cada chave:** em cada conta ela escolhe sozinha uma voz **feminina e jovem** (sotaque britânico desempata). Se você fixar `ELEVENLABS_VOICE_ID`, essa voz precisa existir em todas as contas; nas que não a tiverem, ela escolhe outra feminina e jovem.
- **Reserva:** se o ElevenLabs falhar (chave errada, créditos acabando, limite), aparece um aviso, ela usa a voz do navegador e tenta o ElevenLabs de novo depois de 1 minuto (com todas as chaves sem créditos, é isso que acontece).
- **Ouvir você (no app):** o app não tem o reconhecimento de voz do Chrome, então ele grava a sua fala, espera cerca de 1,3 s de silêncio e transcreve no ElevenLabs (Scribe, em português). Sem a chave, use o modo texto. Em ambientes muito barulhentos ele pode confundir ruído com fala.
- **Permissões da chave:** se der “sem permissão”, ative **Text to Speech** e **Speech to Text** nas permissões da chave no painel do ElevenLabs.
- **Custo:** o ElevenLabs cobra por caractere falado e por minuto transcrito. As frases curtas que se repetem (“Hm… só um instante.”) ficam em cache.

## Modelo e velocidade
- Modelo: `opencode/deepseek-v4.1-flash-free` (DeepSeek V4.1 Flash, grátis no OpenCode Zen).
- Por que ficou mais rápida: o `opencode.json` define um agente `furana` com **raciocínio desligado** (`reasoningEffort: none` e `thinking: disabled`), prompt curto e sem as ferramentas que ela não usa. A data e a hora vão na mensagem, e não no prompt do sistema, para o cache do modelo funcionar.
- Enquanto ela trabalha, a pílula mostra os segundos (“PENSANDO 7s”) e ela avisa por voz aos 3,5 s, 15 s e 45 s. **Toque no microfone vermelho para cancelar.**
- Se aparecer o aviso **“Modo rápido desligado”**, já havia um OpenCode rodando em outra pasta. Feche-o e reinicie o `node server.js`.
- O plano grátis tem limite de uso. Se estourar, ela avisa; é só esperar um pouco.
- Quer raciocínio de volta (respostas mais lentas e mais cuidadosas)? Apague `reasoningEffort` e `thinking` do agente e do `provider` no `opencode.json`.

## A interface
- **Abas no centro:** **Furana** (ela, a legenda e os painéis de análise), **Mapa mental**, **Tarefas**, **Notas** e **Estatísticas**. Nas outras abas, uma Furana pequena fica no canto, falando e mudando de expressão, e o microfone continua valendo.
- **Esquerda:** números reais da sessão, o **próximo compromisso**, a caixa vermelha de **alertas** (insights que ela detecta) e o quadro de **controle**.
- **Direita:** atividade da conversa (clique numa linha para ver o texto inteiro) e **avisos** do sistema.
- **Sino (canto superior direito):** central de **notificações** e configurações dos lembretes.
- **Menu (☰):** busca de comandos, tema, densidade, modo texto, câmera, compartilhar tela, nova conversa, tela cheia, cadastro do rosto, bloqueio, backup dos dados e remoção dos exemplos.

### Novidades da interface (0.5.0)
- **Busca de comandos (Ctrl+K):** uma paleta central para achar qualquer coisa do app — trocar de aba, modo texto, tema, densidade, microfone, câmera, backup — sem caçar no menu. Navegue com **↑ ↓**, execute com **Enter** e marque favoritos com **Tab**. O que você mais usa sobe para o topo.
- **Tema claro e escuro:** botão de sol/lua no cabeçalho (ou no menu). A escolha fica salva.
- **Densidade da informação:** **Compacta**, **Normal** ou **Confortável** — muda o tamanho da letra e o espaço entre as colunas. Fica salva.
- **Atalhos de teclado:** `Ctrl+K` busca · `Ctrl+1…5` troca de aba · `Ctrl+Tab` próxima aba · `Ctrl+M` microfone · `Ctrl+Shift+N` nova conversa · `Esc` interrompe a Furana · `F1` abre a busca de comandos.
- **Tela de abertura:** uma animação curta enquanto ela acorda, em vez de tela preta piscando.
- **Visual:** cartões com gradiente e sombra suave, título com degradê, transições curtas no hover, foco de teclado visível em todo o app, barras de rolagem discretas e respeito à opção de **movimento reduzido** do sistema.


## Conversar por texto (sem microfone e sem voz)
- Toque no botão **⌨** (teclado) ou escolha **Modo texto** no menu (☰). A Furana entra em modo texto: o microfone e a voz são desligados, e a barra inferior vira uma caixa de digitação. Escreva e tecle **Enter** (ou clique em **→**).
- As respostas ficam na **legenda** (centro da tela) sem sumir — você lê no seu ritmo — e na **atividade da conversa** (direita) as mensagens nascem abertas, sem precisar clicar.
- **Esc** cancela enquanto ela pensa. Para voltar à voz, toque de novo no botão **⌨** (ou no menu).
- A preferência fica salva no navegador: ao reabrir, a Furana já começa em modo texto e **não exibe a tela de “Acordar”** (não precisa de permissão de microfone nem de toque para som).
- O Stream Deck no celular continua funcionando; o botão de microfone dele não tem efeito nesse modo.

## Globo 3D (God's Eye View)
A Furana agora traz o **God's Eye View** integrado: um globo 3D com dados reais do planeta (voos, navios, satélites, câmeras públicas, clima e muito mais).
- Abra pelo menu **☰ → Abrir Globo 3D (God's Eye)** ou pela busca de comandos (`Ctrl+K` → "Globo").
- O globo roda em `http://localhost:4173` (porta configurável por `FURANA_GLOBE_PORT`).
- É keyless por padrão (Esri + OpenStreetMap). Para 3D fotorealístico, adicione um token do Cesium ion ou uma chave do Google Maps no `.env` do `gods-eye-view` e rode `npm run build` na pasta `gods-eye-view`, copiando o `dist/` para `globe/`.

## Já vem configurado
- **Calendários:** Pessoal, Trabalho, Estudos e Saúde. A agenda é mantida pela Furana pelo chat (“marque dentista amanhã às 10h”), com lembretes por evento, evento de dia inteiro e a maior janela livre do dia — a tela do calendário não é mais exibida.
- **Notificações:** lembretes de evento (antecedência padrão de 10 min e no horário), resumo de tarefas do dia (vencendo e atrasadas), aviso falado pela Furana, toast na tela e, se você permitir, aviso do navegador.
- **Estatísticas:** eventos de hoje, da semana e do mês, horas agendadas, dia mais cheio, tempo livre de hoje, tarefas (percentual concluído, atrasadas, por prioridade), uso da Furana nos últimos 14 dias (mensagens, tokens, custo, tempo médio) e quantidade de mapas e notas.
- **Mapa mental:** arraste o fundo para mover e use a roda do mouse para o zoom. **Tab** cria um filho, **Enter** cria um irmão, **F2** (ou duplo clique) renomeia, **Delete** apaga e **Espaço** recolhe. Também exporta em SVG e copia como texto.
- **Tarefas:** quadro com A fazer, Em andamento e Feito. Arraste os cartões, e cada um tem prioridade e prazo.
- **Exemplos:** na primeira vez vêm eventos, tarefas, um mapa e uma nota de exemplo. Eles somem com um clique em **Remover exemplos** (o que você editar deixa de ser exemplo e fica).

## O que pedir por voz
- “Marque dentista amanhã às 10h” · “Remarque a reunião para sexta” · “O que eu tenho esta semana?” · “Tenho tempo livre amanhã à tarde?”
- “Crie uma tarefa para pagar o aluguel até dia 5, prioridade alta” · “Conclua a tarefa do relatório”
- “Faça um mapa mental sobre lançamento de produto” · “Acrescente ramos em Marketing”
- “Anote que preciso ligar para o contador”

## Seus dados
Ficam em `data/furana.json` (criado sozinho). Faça backup pelo menu ☰ ou copiando o arquivo. Para mudar o local: `FURANA_DATA=/caminho/arquivo.json`.

## Discord (bot da Furana)
- Ative com `DISCORD_BOT_TOKEN` no `.env` (e opcionalmente `DISCORD_PREFIX`, `DISCORD_CHANNEL_ID`).
- Para adicionar o bot a um servidor com permissão de administrador, use este link:
  https://discord.com/oauth2/authorize?client_id=1567317712898625716&permissions=8&scope=bot%20applications.commands
- Dentro do servidor, use `!furana setup` (ou `configurar`) para criar cargos/canais/permissões. Apenas administradores podem rodar.

## Ajustes (variáveis de ambiente)
- `FURANA_MODEL=provedor/modelo` — troque também o `model` do agente no `opencode.json`.
- `FURANA_TRATAMENTO=chefe` — como ela chama você.
- `FURANA_DIR=/pasta` — onde o OpenCode trabalha (lê o `opencode.json` de lá).
- `FURANA_DATA=/arquivo.json` — onde ficam agenda, tarefas, mapas, notas e histórico.
- `FURANA_PORT=3000`, `OPENCODE_URL`, `OPENCODE_SERVER_PASSWORD` — se você já roda o OpenCode por conta própria.
- `OPENCODE_BIN=/caminho/do/opencode` — se a Furana não achar o programa sozinha.
- `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID`, `ELEVENLABS_MODEL`, `ELEVENLABS_STT_MODEL` — voz e transcrição (podem ir no `.env`).
- `FURANA_PORT` — no app a porta padrão é 3741.

## Integrações (no `opencode.json`)
- **GitHub:** crie um token, exporte `GITHUB_TOKEN` e mude `"enabled"` do `github` para `true`.
- **Navegador:** `playwright` para `true`.
- **E-mail e agenda:** adicione o servidor MCP do seu provedor em `mcp`, no mesmo formato.
- **Computador:** o OpenCode já usa shell e arquivos. Para mouse e teclado, adicione um MCP de controle de desktop.

## Câmera e tela
Os botões do menu (câmera e compartilhar tela funcionam no app; a tela principal é compartilhada direto) enviam uma imagem junto com cada fala enquanto estiverem ligados. Desligue quando não precisar: gasta mais tokens.

## Segurança
- A ponte só aceita conexões do próprio computador, com uma exceção: o Stream Deck no celular (token + Furana desbloqueada).
- O OpenCode roda comandos sem perguntar, exceto os bloqueados em `permission.bash`. Ajuste a lista ao seu gosto.
- A persona manda ela pedir confirmação falada antes de apagar, enviar ou fazer push.

## Trocar os sprites
Coloque os 24 PNGs numerados numa pasta (`01_neutra.png` … `24_vitoriosa.png`) e rode:
`python tools/prepare_sprites.py pasta_com_os_pngs` (precisa de pillow, numpy e scipy).
Ele limpa, recorta todos na mesma caixa, reduz para 1024 px e otimiza. As 24 expressões estão listadas no `persona.md`.

## Stream Deck no celular (APK)

Um controle remoto para a Furana, em tela horizontal, com 6 botões: abrir a janela da Furana, mutar o microfone, trocar o modelo, abrir o Obsidian (cofre Furana), abrir/fechar apps escolhidos e abrir o OpenCode.

**Instalar:** passe o arquivo `android/dist/FuranaStreamDeck.apk` para o celular (cabo, Google Drive, WhatsApp) e toque nele para instalar. O Android vai pedir para permitir a instalação de apps desconhecidos. Se preferir pelo cabo: `adb install -r android/dist/FuranaStreamDeck.apk`.

**Usar:**
1. Abra a Furana no PC e deixe o celular na **mesma rede Wi-Fi**.
2. Abra o app. Ele procura a Furana sozinho (descoberta UDP na porta 38471) e mostra **CONECTADO**.
3. Enquanto a Furana estiver bloqueada no PC, o app fica coberto pela tela de cadeado. Desbloqueie no PC (rosto ou senha) e os botões liberam sozinhos.
4. No botão **Modelo**, toque para passar para o próximo; **segure** para escolher na lista.
5. No botão **Apps**: toque para ver **os apps abertos no PC agora** (a mesma lista do Alt+Tab) — toque em um deles para fechar, com confirmação. Logo abaixo ficam os seus apps cadastrados: toque para abrir/fechar, segure para remover. Use o botão **“Adicionar app…”** (ou segure o botão Apps) para cadastrar nome, caminho e o processo que deve ser fechado.

**Como funciona por dentro:**
- A ponte da Furana escuta em `0.0.0.0`, mas só libera para a rede as rotas `/api/streamdeck/*`, e apenas com o token que o próprio app descobre. Todo o resto continua restrito ao PC.
- O app nunca guarda senha: ele só pergunta ao PC se a sessão está desbloqueada (HTTP 423 quando não está).
- O microfone e o modelo são controlados pelo celular; a janela da Furana reage na hora (o servidor avisa a interface por SSE).
- A lista de apps cadastrados fica em `data/streamdeck.json` (no app instalado: `%APPDATA%\Furana\dados\streamdeck.json`).
- **Apps abertos:** o PC enumera as janelas visíveis de verdade (`EnumWindows` do Windows, como o Alt+Tab), então não aparecem serviços em segundo plano nem janelas escondidas de apps como Raycast/Electron. O celular só pode fechar um processo que esteja nessa lista na hora do toque. `explorer` (a área de trabalho), a própria Furana e componentes do Windows nunca aparecem e são recusados pelo servidor.
- App rodando **como administrador** não pode ser fechado por quem está sem elevação: a ponte responde com “não consegui fechar… pode estar rodando como administrador”.

**Se o celular não encontrar o PC:**
- Rode **`android/liberar-firewall.ps1`** como Administrador (libera o TCP 3741 e o UDP 38471 na rede privada).
- Confirme que o Wi-Fi do celular não é uma rede de convidados/isolada e que o PC está na mesma faixa (ex.: 192.168.3.x).
- Se o PC tiver VPN, ela pode atrapalhar a descoberta; o app já tenta todos os endereços que a Furana informa.
- A porta da ponte é a `FURANA_PORT` (3741 no app instalado, 3000 no `node server.js`). Para fixar o token entre reinícios, coloque `STREAMDECK_TOKEN=alguma-senha` no `.env`.

**Gerar o APK de novo:** `powershell -ExecutionPolicy Bypass -File android/build-apk.ps1` (precisa de JDK 17+ e Android SDK com `platforms;android-34` e `build-tools;34.0.0`; o script usa `C:\Users\<você>\AppData\Local\Temp\opencode\android-sdk` por padrão ou o `ANDROID_HOME`). O APK sai em `android/dist/FuranaStreamDeck.apk` e é assinado com `android/furana-streamdeck.keystore` (senha `furana123` — troque se for distribuir).
