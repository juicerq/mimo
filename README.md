<div align="center">

<img src="docs/images/icon.svg" width="112" alt="Gato do miautar, o rosto dos Bots do mimo">

# mimo

**Um bot para cada coisa da sua vida.**<br>
Bots pessoais num app de desktop. Cada um tem nome, memória e uma conversa que nunca se perde. O propósito aparece com o uso.

![Electron](https://img.shields.io/badge/Electron-desktop-141414?style=flat-square&logo=electron&logoColor=white)
![Bun](https://img.shields.io/badge/Bun-1.4-141414?style=flat-square&logo=bun&logoColor=white)
![Effect](https://img.shields.io/badge/Effect-4-141414?style=flat-square)
![SQLite](https://img.shields.io/badge/SQLite-local-141414?style=flat-square&logo=sqlite&logoColor=white)

<br>

<img src="docs/images/hero.png" alt="mimo com o Bot Contas da casa aberto: ele compara as faturas de luz numa tabela, pergunta ao Bot Viagem pra Lisboa quando a casa fica vazia e cria uma rotina. À direita, o Propósito, o Modelo e o esforço do Bot">

</div>

<br>

## Destaques

- **O propósito se escreve sozinho.** Mande a primeira mensagem para criar o Bot. Se deixar o nome em branco, ele se chama Mimo. Quando ele vê um padrão nos seus pedidos, escreve o Propósito, e você edita em Sobre o bot.
- **Leia enquanto o Bot escreve.** Quando o ChatGPT identifica a resposta final desde o começo, o texto aparece aos poucos. Se você parar no meio, o trecho incompleto desaparece. Com “Mostrar detalhes” desligado, só o rosto e os três pontos aparecem enquanto você espera. As rotinas sem novidades ficam em silêncio.
- **A conversa nunca recomeça.** O Registro só cresce. Quando passa de 80% do modelo, a parte antiga vira um Resumo e continua pesquisável pelo Bot.
- **O Registro é seu, não do modelo.** O mimo guarda a conversa e conta ela de novo para o modelo que você escolher, então dá para trocar do Claude para o ChatGPT no meio da conversa sem perder o fio.
- **Sem chave de API.** Os Bots usam a assinatura do Claude e a do ChatGPT que você já tem logadas nas CLIs `claude` e `codex`.
- **Um freio só.** O Bot age direto e registra cada ação. Só o envio de e-mail espera o seu ok.
- **Tudo local.** Bots, conversas, memória e rotinas ficam em `~/.mimo`, sem servidor.

## O que um Bot faz

| Parte | O que faz |
| --- | --- |
| Computador | Roda `bash`, lê e edita arquivos a partir da sua pasta pessoal |
| Navegador | Abre páginas, clica e preenche. Entra com o login autorizado e te chama quando precisa de ajuda |
| Pesquisa web | Usa a busca do próprio Claude ou do ChatGPT, sem chave nem serviço à parte |
| Gmail | Lê os não lidos, escreve Rascunhos e responde. Enviar pede Aprovação |
| Lembretes | Peça “me lembra daqui a um minuto de pôr a frigideira de molho”. A mensagem aparece uma vez na conversa. Se o app estiver fechado na hora, chega ao reabrir |
| WhatsApp | Experimental: conecte por QR em Configurações → Aplicativos e libere cada conversa para os Bots escolhidos. Cada envio pede Aprovação. Baileys não é oficial e há risco de bloqueio do número |
| Rotinas | Acompanha mudanças em arquivos ou respostas em conversas do Gmail sem usar IA quando não há novidades ou executa pedidos periódicos enquanto o app está aberto |
| Missões | Guarda meta, progresso e próxima ação. Retoma na hora marcada ou por acompanhamento de mensagens |
| Memória | O Bot guarda o que vale lembrar e consulta notas antigas quando precisa. Em Sobre o bot → Configurações avançadas → Memória você pode buscar, acrescentar, corrigir e remover notas. As mudanças valem a partir da próxima mensagem. As mensagens originais continuam na conversa |
| Habilidades | Ensine como você faz uma tarefa, por exemplo, “quando fechar a feira, desconte as taxas e separe o líquido por banca”. O Bot também pode aprender um procedimento que deu certo. Você pode ler, editar ou remover cada habilidade na Memória |
| Anexos | Você cola uma imagem ou um vídeo no campo de mensagem e ele vai junto com o texto. O Bot responde com imagens, vídeos e páginas HTML, que aparecem na conversa |
| Perguntas | Quando precisa de uma escolha ou de uma senha, o Bot põe um cartão na conversa. A senha vai para um arquivo só seu e o Bot não a vê |
| CLI | Qualquer agente de fora fala com um Bot pelo comando `mimo ask` |

## Entrar em sites

Abra **Sobre o bot → Configurações avançadas → Perfis do navegador → Sites**. Digite o endereço, escolha **Abrir site** e entre como de costume. Feche o Navegador quando terminar. O Bot pode usar essa sessão no mesmo perfil enquanto o site a mantiver válida. Use perfis diferentes para contas diferentes.

Se a sessão expirar, o Bot pode entrar de novo com o login que você autorizou. Quando precisar de ajuda, ele espera por você. Confira o endereço, resolva eventuais verificações e clique em **Terminei**. A lista de Sites também inclui os endereços onde você concluiu esse pedido de ajuda. Abra o site para conferir se ainda está conectado.

### No primeiro acesso

Para entrar em uma conta existente, escolha **Salvar login** na barra do mimo. Informe o usuário e a senha e clique em **Salvar e entrar**.

Para abrir uma conta nova, peça ao Bot para criar a conta no site. Quando ele reconhecer o cadastro, o mimo mostra o endereço e os campos que você precisa conferir. Escolha um dos e-mails do Gmail conectado ou digite outro endereço. Se o formulário pedir nome, sobrenome ou nome de usuário, escolha os dados que quer compartilhar. Confira o site e o perfil e confirme em **Salvar e criar conta**.

Por padrão, o mimo gera uma senha aleatória de 24 caracteres com letras maiúsculas, minúsculas, números e símbolos. Para definir a sua, escolha **Usar minha senha**. O mimo guarda o login antes de enviar o cadastro e devolve a página ao Bot. O site ainda pode recusar os dados ou pedir uma verificação. Se a resposta se perder, confira se a conta foi criada antes de tentar novamente.

Para recuperar a senha, abra **Sobre o bot → Configurações avançadas → Perfis do navegador → Sites → Ver senha**. Ela fica visível por até 20 segundos. Para ocultá-la antes, clique em **Ocultar** ou troque de janela. Se o login tiver uma chave pessoal, informe a chave para ver a senha. Quem tiver acesso ao mimo desbloqueado poderá ver as senhas dos logins automáticos. Use **Atualizar** para substituir um login ou outro perfil para uma segunda conta.

Com **Permitir login automático** ligado, o Bot pode entrar novamente sem pedir uma chave pessoal. Essa autorização vale para o endereço HTTPS exato, incluindo subdomínio e porta, no perfil daquele Bot. A senha fica protegida pelo cofre do sistema. Se preferir liberar cada preenchimento, desligue a opção antes de salvar e escolha uma chave pessoal de pelo menos 12 caracteres. Se já usa uma chave, marque **Permitir login automático** ao preencher e informe a chave uma última vez.

O envio automático só funciona quando o mimo reconhece um formulário compatível e o destino é o mesmo site. Se precisar, escolha **Só salvar**, use **Preencher login** e termine a entrada no site. Formulários em etapas, códigos de confirmação e captchas podem exigir sua participação.

### Salvar antes de navegar

1. Em **Sites**, confira o endereço HTTPS e clique em **Salvar login**. Digite os dados ou escolha **Importar do Proton Pass**.
2. Para importar, [exporte do Proton Pass](https://proton.me/support/pass-export) um ZIP criptografado sem anexos, de até 16 MB. Selecione o ZIP e digite a senha da exportação no mimo. O arquivo é aberto localmente em memória. Se houver mais de uma conta, indique o usuário ou e-mail. O mimo guarda um login por perfil e endereço. Não há sincronização.
3. Confira a opção **Permitir login automático** e salve. Se o cofre do sistema estiver indisponível, entre diretamente no site. Se perder uma chave pessoal, substitua o login.

Nunca envie o ZIP, a chave ou a senha na conversa. O Bot pode agir na conta conectada e ler o que o site mostrar. O preenchimento não entrega a senha à ferramenta de navegação. Isso não isola a conta de programas com acesso ao seu computador.

**Remover** apaga o login salvo e os dados locais do site naquele perfil. Subdomínios podem compartilhar cookies. Para encerrar sessões no servidor, use os controles do próprio site. **Limpar logins** remove todos os sites, logins salvos e dados de navegação do perfil.

## Bots conversam entre si

Para perguntar direto a outro Bot, digite `@` no começo da mensagem. Escolha o nome com as setas e aperte Tab ou Enter. Complete a pergunta, como em “@Nina, o que levo para repetir o jantar que a Bia adorou?”. A resposta chega na conversa aberta. O atalho vale para texto com uma única menção. Também aceita `@Nina: pedido` ou `@Nina pedido` quando o nome é inequívoco.

Também dá para fazer o pedido sem indicar ninguém. Para ajudar o Bot a escolher quem consultar, o mimo pode incluir no pedido ao modelo os nomes e um trecho do Propósito de até oito outros Bots com respostas próprias. Quem recebe a pergunta pode conferir o que combinou com você na própria conversa. Se a resposta já resolve o pedido, o mimo entrega a mensagem direto. Quando há mais trabalho, o Bot pode combinar as informações ou continuar enquanto espera.

A linha "Perguntou para" no meio da conversa abre a Conversa entre bots. Você lê e não escreve.

<p align="center"><img src="docs/images/conversa-entre-bots.png" alt="Conversa entre bots: Contas da casa pergunta em que datas a casa fica vazia, e Viagem pra Lisboa responde de 12 a 19 de outubro"></p>

A corrente de perguntas para em três Bots, e um Bot que já está nela não pode ser perguntado de volta.

## Instalar

Você precisa do [Bun](https://bun.sh) e de uma conta do Claude ou do ChatGPT. O mimo aproveita a conta do Claude Code (`claude`) ou do Codex (`codex`) nesta máquina. Se nenhuma estiver conectada, escolha o provedor na primeira tela para entrar.

```sh
git clone https://github.com/juicerq/mimo
cd mimo
bun install
bun run build
cd apps/desktop && bun link
mimo
```

O `bun install` só baixa o binário do Electron: o banco usa o `node:sqlite` que o Electron já traz, então não há módulo nativo para compilar. O `bun link` dá o comando `mimo`. O app se atualiza sozinho: a cada hora ele procura commits novos na `main`, compila a versão nova numa pasta ao lado e mostra um ícone de reiniciar no rodapé da barra. Ao reabrir, os bots continuam o trabalho que o app fechou no meio.

Os modelos aparecem em Configurações › Contas e no Sobre o bot, lidos ao vivo de cada assinatura. Se faltar uma conta, Configurações › Contas mostra o estado e leva ao login. `MIMO_MODEL` (como `codex/gpt-5.5`) e `MIMO_EFFORT` escolhem o modelo dos Bots novos.

As chaves ficam em `~/.mimo/.env`, no formato do [`.env.example`](.env.example). O Gmail precisa de um cliente OAuth do tipo App para computador, criado no Google Cloud com a Gmail API ativa; a autorização volta para `127.0.0.1:53682`.

## Falar com um Bot de fora

Com o app aberto, qualquer programa ou agente conversa com um Bot pela linha de comando:

```sh
mimo bots
mimo ask Ana "resuma os e-mails de hoje" --from meu-agente
mimo ask Ana "o que tem nesta imagem?" -f ./foto.png
mimo stop Ana
```

O `mimo ask` espera o Bot terminar e imprime a resposta, mais os caminhos dos arquivos que ele mandou de volta. `--no-wait` só envia, e `--json` devolve o resultado para um script. Se o Bot está em outra conversa, a CLI espera a vez. A mensagem aparece na conversa do Bot com o nome que você passou em `--from`. Com o app fechado, a CLI avisa e sai com erro. `MIMO_DATA_DIR` vale para ela também.

O app abre uma porta só em `127.0.0.1`, protegida por um token que fica em `~/.mimo/control.json` (só você lê).

O `~/.mimo/MIMO.md` é a instrução que vale para todos os Bots. O mimo lê o arquivo a cada Turno, então uma edição vale no Turno seguinte.

## Desenvolvimento

```sh
bun run dev
bun run check
```

O `dev` usa dados próprios em `.data-desktop`, separados dos seus Bots reais. O `check` roda o oxlint com as regras do mimo, o typecheck com o language service do Effect, o knip, as checagens do repositório (documentação, donos do `CONTEXT.md`, migrações já publicadas), o build de produção e um smoke que abre o build no Electron sem janela; o CI roda o mesmo comando em todo PR e em todo push na `main`, e exige a árvore limpa. O [`CONTEXT.md`](CONTEXT.md) explica o domínio e diz qual arquivo é dono de cada parte: leia antes de mexer no código. O desenho do app está em [`docs/arquitetura-effect.md`](docs/arquitetura-effect.md) e as regras de escrita em [`CODE_STANDARDS.md`](CODE_STANDARDS.md). Para mudar o banco, escreva uma migração nova em `apps/agent/src/migrations.ts`: o banco que já está em `~/.mimo` é um contrato.

A verificação não tem suíte: ela é dirigir o app de verdade, sem janela na sua tela. O smoke do `check` só prova que o build abre, aplica o tema e migra o banco; o que cada feature faz se prova dirigindo. A receita por feature está em [`.agents/skills/verify-mimo`](.agents/skills/verify-mimo).

<details>
<summary>Como funciona por dentro</summary>

<br>

| Parte | Como |
| --- | --- |
| Agente | Services em [Effect](https://effect.website) no processo principal do Electron (`apps/agent`) |
| Modelos | O Claude pelo `@anthropic-ai/claude-agent-sdk` e o Codex pelo `codex app-server`, ambos com a assinatura já logada. As tools do mimo chegam a eles por um servidor MCP local, em `127.0.0.1` |
| Tela | `effect/ui` em `apps/desktop`, falando com o agente por RPC do Effect sobre `MessagePort` (`packages/contracts`) |
| Dados | `~/.mimo/mimo.sqlite` por `effect/sql`, sobre o `node:sqlite` do Electron. `MIMO_DATA_DIR` troca o lugar |
| Landing page | `apps/site`, servida com `bun run --filter @mimo/site dev` |

</details>

<br>

<div align="center">
<sub>As imagens usam a interface real do mimo com dados de exemplo.</sub>
</div>
