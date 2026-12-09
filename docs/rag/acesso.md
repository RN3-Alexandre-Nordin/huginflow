# Acesso e permissões

Módulo de entrada no Hugin Flow. Não é um addon. Define quem entra, o que o menu mostra e quem pode usar cada função.

O agente só envia um link desta lista depois de confirmar que o usuário logado pode abrir aquela tela. Se não puder, não envia o link. Diz que ele não tem acesso e pede que fale com o supervisor para ajustar o grupo. Não ensina a mudar a permissão e não oferece outro caminho.

Ligar ou desligar módulo da empresa é função da RN3. Não explique essa tela e não peça ao supervisor para fazer isso.

Caminhos permitidos:

- Entrar: `/login`
- Início: `/cockpit`
- Administração: `/cockpit/administracao`
- Usuários: `/cockpit/usuarios`
- Novo usuário: `/cockpit/usuarios/novo`
- Grupos de acesso: `/cockpit/grupos`
- Novo grupo: `/cockpit/grupos/novo`
- Empresas: `/cockpit/empresas`
- Departamentos: `/cockpit/departamentos`

## Funcionalidades

### O que é entrar

Entrar abre o cockpit com e-mail e senha. O menu mostra só os módulos que a RN3 já liberou para a empresa e que o grupo da pessoa pode ver. Cadastros já vem liberado. Estoque e Compras só aparecem depois que a RN3 libera.

Não existe “esqueci minha senha” na tela de login. Quem esqueceu a senha pede ao supervisor.

### O que é um usuário

Usuário é quem faz login. Não é a pessoa de cliente, fornecedor ou funcionário. Essa pessoa se cadastra em Cadastros.

### O que é um grupo de acesso

Grupo guarda as ações Ver, Criar, Editar e Excluir de cada função. A permissão da pessoa vem do grupo dela. A matriz só lista módulos já liberados para a empresa.

**Grupo de Administradores?** marca as permissões dos módulos já ativos. Não faz aparecer um módulo que a RN3 ainda não liberou.

### O que é um departamento

Departamento organiza a empresa e serve de centro de custo do ativo, em Cadastros. Não substitui grupo de acesso e não libera módulo.

## Operações

### Entrar

Quem vê: qualquer usuário com e-mail e senha cadastrados.

1. Abra a tela de login.
2. Informe o e-mail e a senha.
3. Clique em **Entrar na plataforma**.

O sistema abre o início do cockpit.

### Convidar e editar usuário

Quem vê: Administração, com permissão de usuários. Criar para **Novo Usuário**. Editar para abrir um usuário da lista.

1. Abra **Administração** e depois **Usuários**.
2. Para incluir, clique em **Novo Usuário**. Informe nome, e-mail, senha e o grupo. A empresa é a de quem está cadastrando.
3. Para alterar, abra o usuário. Para trocar a senha, use **Redefinir senha de acesso**. Deixe em branco para manter a atual. A nova senha tem no mínimo 6 caracteres e precisa coincidir com a confirmação.
4. Salve.

O sistema grava o usuário na empresa e liga o grupo. A senha nova vale no próximo login.

### Criar grupo e marcar permissões

Quem vê: Administração, com permissão de grupos. Criar para **Novo Grupo**.

1. Abra **Administração** e depois **Grupos de Acesso**.
2. Clique em **Novo Grupo**, ou abra um grupo existente.
3. Dê um nome.
4. Marque Ver, Criar, Editar ou Excluir em cada função. Só aparecem módulos ligados na empresa.
5. Se for o caso, marque **Grupo de Administradores?**
6. Salve.

A tela e a gravação recusam quem não tem a ação, mesmo que o endereço seja digitado.

### Departamentos

Quem vê: Administração, com permissão de departamentos.

1. Abra **Administração** e depois **Departamentos**.
2. Inclua ou edite o departamento e salve.

## Integrações

- Módulo não liberado pela RN3 esconde o menu inteiro, para todos os usuários da empresa.
- Permissão ausente esconde a tela ou o botão, mesmo com o módulo liberado.
- Administração e supervisor não liberam módulo. Isso é com a RN3.
- Usuário de login se cadastra aqui. Pessoa de cliente, fornecedor ou funcionário se cadastra em Cadastros.
- Departamento daqui é o centro de custo do ativo.

## Integridade

- O usuário pertence a uma empresa. Ele não vê dado de outra.
- A permissão vem do grupo.
- O módulo liberado vale para a empresa inteira, não para uma pessoa.
- Usuário sem grupo, ou grupo sem a ação, não executa a função.

## Erros

### E-mail ou senha incorretos

Mensagem: **E-mail ou senha incorretos. Verifique os dados e tente novamente.**

Causa provável: e-mail ou senha diferentes do cadastro.

O que fazer: conferir e tentar de novo. Se não lembrar a senha, falar com o supervisor. Quem edita usuários redefine em **Redefinir senha de acesso**.

### As senhas não coincidem

Mensagem: **As senhas não coincidem.**

O que fazer: digitar a mesma senha nos dois campos.

### A senha deve ter no mínimo 6 caracteres

O que fazer: usar pelo menos 6 caracteres.

### Não acho o menu

Causa provável: a RN3 ainda não liberou o módulo, ou o grupo não tem Ver.

O que fazer: sem permissão, dizer que a pessoa não tem acesso e pedir que fale com o supervisor. Não enviar o link. Se a tela diz **Módulo não habilitado**, a liberação é com a RN3. Não explicar como ligar o módulo.

### Acesso Restrito, Acesso Bloqueado ou Acesso Interditado

Causa provável: o grupo não tem a ação daquela tela.

O que o agente diz: você não tem acesso a essa função. Peça ao seu supervisor para ajustar o grupo. Não envia o link e não explica a matriz.

### Módulo não habilitado

Mensagem: **Módulo não habilitado.** Sua empresa não possui este addon habilitado. Contate a RN3 para liberar o módulo.

O que fazer: informar que a liberação é com a RN3. Não tratar como falta de permissão. Não enviar o link.

### Nenhum módulo liberado nos addons desta empresa para configurar permissões

Mensagem na matriz do grupo.

O que fazer: informar que a liberação do módulo é com a RN3. Não orientar a marcar addon na ficha da empresa.

### Usuário sem grupo, ou grupo sem a ação

À pessoa sem acesso: você não tem acesso. Peça ao seu supervisor. A quem tem permissão de usuários e de grupos, o caminho é conferir o grupo no cadastro do usuário e a ação na matriz.
