# Código

O `CONTEXT.md` define a linguagem e o dono de cada palavra no código. Leia antes de decidir onde uma mudança entra, e atualize a linha `_Dono_` quando a posse mudar.

Antes de escrever ou revisar código, leia o [CODE_STANDARDS.md](CODE_STANDARDS.md). O desenho do app em Effect está em [docs/arquitetura-effect.md](docs/arquitetura-effect.md).

# Verificação

Não crie testes por enquanto. A verificação vem de rodar a coisa de verdade e registrar a evidência no PR: o comando, a saída real e, quando houver interface, o que apareceu na tela. Todo PR tem a seção Verificação no corpo.

# Entrega

Só abra um PR quando a pessoa pedir isso especificamente. Sem esse pedido, a entrega é o commit, e quem pediu diz se ele vai direto para a `main`.

# Checks

`bun run check` é o portão, e o CI roda o mesmo comando em todo PR e em todo push na `main`, com árvore limpa: o oxlint com as regras do mimo (`checks/lint.js`), o typecheck, o knip, as checagens do repositório (`checks/repo.ts`), o build de produção, o orçamento de tamanho (`checks/size.json`) e o smoke (`checks/smoke.ts`), que abre o build no Electron sem janela. Corrija os defeitos e rode de novo antes da entrega.

Quando um check fica vermelho, mude o código, não o check. Mudar uma regra, um orçamento, uma exceção ou um workflow é decisão de quem cuida do repositório: um PR que mexe em `.oxlintrc.json`, `tsconfig.json`, `knip.json`, `bunfig.toml`, `checks/`, `.github/` ou nos scripts do `package.json` só passa com o label `regras`, e quem aplica o label é essa pessoa.

# Idioma

README, CONTEXT.md e os corpos de PR ficam em português. Código, nomes de símbolos e mensagens de commit ficam em inglês.
