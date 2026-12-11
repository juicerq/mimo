# Código

O `CONTEXT.md` define a linguagem e o dono de cada palavra no código. Leia antes de decidir onde uma mudança entra, e atualize a linha `_Dono_` quando a posse mudar.

Antes de escrever ou revisar código, leia o [CODE_STANDARDS.md](CODE_STANDARDS.md). O desenho do app em Effect está em [docs/arquitetura-effect.md](docs/arquitetura-effect.md).

# Verificação

Não crie testes por enquanto. A verificação vem de rodar a coisa de verdade e registrar a evidência no PR: o comando, a saída real e, quando houver interface, o que apareceu na tela. Todo PR tem a seção Verificação no corpo.

# Entrega

Só abra um PR quando a pessoa pedir isso especificamente. Sem esse pedido, a entrega é o commit, e quem pediu diz se ele vai direto para a `main`.

# Checks

`bun run check` roda oxlint, o typecheck e o knip. Corrija os defeitos e rode de novo antes da entrega. O CI roda o mesmo comando e exige árvore limpa.

# Idioma

README, CONTEXT.md e os corpos de PR ficam em português. Código, nomes de símbolos e mensagens de commit ficam em inglês.
