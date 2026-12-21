# TripSync — Plano de desenvolvimento

> **Estado:** Planeamento inicial  
> **Versão:** 1.0 · 20 de novembro de 2026  
> **Objetivo:** Projeto de portefólio Full-Stack com aplicação Android, iOS e Web, apoiada por um backend Java/Spring Boot.

## 1. Visão do produto

**TripSync** é uma plataforma colaborativa para planear viagens em grupo. Centraliza destinos, participantes, itinerários e locais a visitar, permitindo que várias pessoas organizem a mesma viagem sem depender de folhas de cálculo, conversas dispersas ou listas separadas.

**Proposta de valor:** criar uma viagem, convidar amigos e construir em conjunto um itinerário organizado por dias, disponível no telemóvel e no browser.

**Público-alvo inicial:** grupos de amigos, casais e pequenos grupos que organizam viagens por conta própria.

### Objetivos de portefólio

- Demonstrar desenvolvimento **Full-Stack** com Java/Spring Boot, React Native/Expo e PostgreSQL.
- Disponibilizar uma **demo web pública**, acessível ao recrutador sem instalação.
- Distribuir uma **build Android** e preparar suporte a iOS sem manter duas codebases.
- Demonstrar modelação de domínio, autenticação, autorização por viagem, APIs REST, testes e CI/CD.
- Acrescentar, numa fase posterior, colaboração em tempo real e sincronização offline — funcionalidades relevantes para Computação Móvel.

### Princípio orientador

**Um único produto e uma única base de código frontend multiplataforma**, com adaptações pontuais por plataforma. O backend começa como **monólito modular**. Não introduzir microserviços, Kafka, Redis ou IA sem uma necessidade demonstrada.

---

## 2. Âmbito: MVP vs. evolução

### MVP (obrigatório)

- [x] Registo e início de sessão.
- [x] Perfil básico de utilizador.
- [ ] Criar, consultar, editar e arquivar viagens. *(criar, consultar, editar e apagar feitos; arquivar não)*
- [ ] Definir destino, datas, descrição e imagem de capa opcional. *(falta a imagem de capa)*
- [x] Convidar participantes por email ou @username, com validade. *(sem envio de email)*
- [x] Aceitar convite e consultar viagens partilhadas.
- [x] Gerir papéis iniciais: **OWNER** e **MEMBER**.
- [x] Criar, editar, mover e remover atividades num itinerário por dia.
- [x] Guardar título, data/hora, local, notas e ordem de cada atividade.
- [ ] Consultar locais num mapa (funcionalidade simples, sem otimização de trajetos).
- [ ] Interface responsiva em Android, iOS e Web. *(Web feita; Android e iOS por validar em dispositivo)*
- [x] Validações, mensagens de erro, estados de carregamento e estados vazios.
- [x] Testes automáticos das regras de negócio essenciais.
- [ ] Publicação da Web + API + base de dados em serviços gratuitos, sujeitos às quotas dos fornecedores.
- [ ] README com screenshots, arquitetura, instruções de execução e ligação à demo.

### V1.1 — Colaboração

- [ ] Atualizações em tempo real numa viagem aberta (WebSocket ou SSE conforme a necessidade).
- [ ] Histórico de alterações por atividade.
- [ ] Sugestões de atividades e votação simples.
- [ ] Notificações in-app.

### V1.2 — Despesas

- [ ] Registar despesas com moeda, pagador e participantes.
- [ ] Divisão igual e personalizada.
- [ ] Balanço por pessoa e registo de liquidações.
- [ ] Algoritmo de simplificação de dívidas, com testes para arredondamentos monetários.

### V2 — Experiência mobile avançada

- [ ] Cache local de viagens e atividades para consulta offline.
- [ ] Fila local de alterações pendentes e sincronização quando regressar a ligação.
- [ ] IDs de operação e controlo de versões para idempotência/conflitos.
- [ ] Notificações push.
- [ ] Documentos e reservas, com permissões e limites de armazenamento.
- [ ] Sugestões inteligentes de itinerário (opcional, apenas se houver valor real).

**Fora do âmbito inicial:** reservas/pagamentos reais, chat completo, navegação turn-by-turn, importação automática de e-mails, algoritmos avançados de otimização de percursos e aplicações desktop nativas.

---

## 3. Experiência do utilizador

### Jornadas principais

**A. Organizar uma viagem**  
Iniciar sessão → Criar viagem → Escolher destino/datas → Adicionar atividades a cada dia → Ver itinerário e mapa.

**B. Participar numa viagem**  
Receber convite → Abrir link → Autenticar-se (caso necessário) → Aceitar → Consultar e editar itinerário, conforme permissões.

**C. Planear em conjunto** *(V1.1)*  
Dois membros abrem a viagem → Um altera uma atividade → O outro vê a alteração sem recarregar a página.

### Ecrãs do MVP

| Ecrã | Conteúdo principal |
| --- | --- |
| Boas-vindas / Login | Entrar, registar, recuperar acesso (ou fluxo equivalente) |
| As minhas viagens | Próximas viagens, anteriores, criar nova |
| Criar/editar viagem | Destino, intervalo de datas, descrição, capa opcional |
| Detalhe da viagem | Resumo, participantes, acesso ao itinerário e convite |
| Itinerário | Dias, lista de atividades, criar/editar/reordenar |
| Mapa | Marcadores das atividades com coordenadas |
| Participantes | Lista de membros, convite, permissões básicas |
| Perfil | Dados pessoais e terminar sessão |

### UX por dispositivo

- **Mobile:** navegação por tabs, cartões, interações táteis e formulários curtos.
- **Tablet:** grelhas mais largas e possibilidade de mostrar lista + detalhe.
- **Web desktop:** sidebar e apresentação lado a lado do itinerário/mapa quando houver espaço.
- **Acessibilidade:** labels, contraste, estados de foco, alvos táteis adequados e navegação por teclado na Web.

---

## 4. Stack tecnológica

| Camada | Tecnologia | Razão |
| --- | --- | --- |
| App Android/iOS/Web | **React Native + Expo + TypeScript** | Partilha de lógica e UI entre plataformas |
| Routing | **Expo Router** | Rotas e deep links multiplataforma |
| Estado do servidor | **TanStack Query** | Cache, invalidação, loading e erros |
| Estado local | React Context / estado local | Evitar state management adicional prematuro |
| Backend | **Java + Spring Boot** | APIs, regras de negócio, validação e persistência |
| Segurança | Spring Security | Sessões/tokens, controlo de acesso às viagens |
| Persistência | **PostgreSQL** | Dados relacionais, constraints e transações |
| Migrações | **Flyway** | Versionamento de schema |
| Base geográfica | Coordenadas lat/lon no MVP; **PostGIS** apenas se necessário | Evitar complexidade de infraestrutura sem consultas geoespaciais |
| Mapas | Adaptador por plataforma | Web e nativo poderão precisar de SDKs diferentes |
| Testes backend | JUnit, Mockito, Spring Boot Test, Testcontainers | Regras de negócio e integração com Postgres |
| Testes frontend | Jest / React Native Testing Library | Lógica e componentes críticos |
| Infraestrutura local | Docker Compose | API + PostgreSQL em ambiente repetível |
| CI/CD | GitHub Actions | Lint, testes, builds e deploy |

**Decisão sobre mapas:** não assumir que um único componente de mapas funciona igualmente em Web e mobile. Criar uma interface `TripMap` partilhada e implementações `.web.tsx` e `.native.tsx` se necessário. Confirmar licença, quotas e compatibilidade do fornecedor antes de integrar geocoding/tiles.

**Autenticação:** escolher no início entre um fornecedor OIDC com plano gratuito e um fluxo gerido pelo próprio backend. Evitar construir um sistema de passwords do zero se existir uma solução bem suportada. A API deve sempre verificar a identidade e as permissões do membro, independentemente dos controlos visuais do frontend.

---

## 5. Arquitetura proposta

```text
                        ┌──────────────────────────────┐
                        │       TripSync Frontend      │
                        │ Expo / React Native / Web    │
                        │ UI + Queries + API Client    │
                        └──────────────┬───────────────┘
                                       │ HTTPS / JSON
                        ┌──────────────▼───────────────┐
                        │       Spring Boot API        │
                        │ Auth / Trips / Members /     │
                        │ Invites / Itinerary          │
                        └──────────────┬───────────────┘
                                       │ JPA / SQL
                        ┌──────────────▼───────────────┐
                        │         PostgreSQL           │
                        └──────────────────────────────┘
```

**Estilo backend:** monólito modular orientado a funcionalidades. Para cada módulo, separar endpoints, casos de uso/serviços, domínio e persistência, sem criar abstrações vazias.

### Estrutura do repositório

```text
tripsync/
├── apps/
│   └── mobile/                  # Expo: Android + iOS + Web
│       ├── app/                 # Rotas Expo Router
│       ├── src/
│       │   ├── features/
│       │   │   ├── auth/
│       │   │   ├── trips/
│       │   │   ├── itinerary/
│       │   │   ├── members/
│       │   │   └── maps/
│       │   ├── components/
│       │   ├── api/
│       │   └── theme/
│       └── package.json
├── backend/
│   ├── src/main/java/.../tripsync/
│   │   ├── auth/
│   │   ├── trip/
│   │   ├── invitation/
│   │   ├── itinerary/
│   │   ├── user/
│   │   └── common/
│   ├── src/main/resources/db/migration/
│   ├── src/test/
│   ├── pom.xml
│   └── Dockerfile
├── infra/
│   └── docker-compose.yml
├── docs/
│   ├── architecture.md
│   ├── api.md
│   └── decisions/
├── .github/workflows/
├── README.md
└── PLAN.md
```

---

## 6. Modelo de dados inicial

| Entidade | Campos principais | Observações |
| --- | --- | --- |
| `users` | `id`, `display_name`, `email`, `username`, `username_changed_at`, `created_at` | Identidade externa referenciada de forma estável, se usar OIDC; `username` único (V6) |
| `trips` | `id`, `owner_id`, `title`, `destination`, `start_date`, `end_date`, `description`, `status`, `created_at` | Datas válidas; owner obrigatório |
| `trip_members` | `trip_id`, `user_id`, `role`, `joined_at` | Unique `(trip_id, user_id)` |
| `trip_invitations` | `id`, `trip_id`, `invitee_email`, `invitee_user_id`, `invited_by`, `status` (`PENDING`/`ACCEPTED`/`DECLINED`/`REVOKED`/`EXPIRED`), `created_at`, `last_sent_at`, `expires_at`, `responded_at`, `accepted_by` | Convite associado a um email **ou** a um utilizador (exatamente um, V7), sem token secreto; um evento por envio em `trip_invitation_sends` (V5) |
| `trip_departures` | `trip_id`, `user_id`, `departed_at` | Última saída ou remoção por conta e viagem (V8); apagada com a viagem ou a conta |
| `activities` | `id`, `trip_id`, `title`, `description`, `category`, `activity_date`, `start_time`, `end_time`, `location_name`, `address`, `status`, `position`, `version`, `created_by`, `created_at`, `updated_at` | Data e hora **locais** do destino, sem fuso; sem data = não agendada; `version` para concorrência; apagada com a viagem (V9). Localização opcional (V10): `latitude`, `longitude`, `location_source`, `place_id`, `place_attribution` |

### Regras importantes

1. Uma atividade pertence sempre a uma viagem existente.
2. Só os membros autorizados podem consultar/alterar uma viagem.
3. `OWNER` gere membros/convites; `MEMBER` pode editar atividades no MVP.
4. Uma data nova de atividade tem de estar dentro da viagem; as que ficam fora quando as datas da viagem mudam são mantidas e mostradas à parte (ver Fase 5).
5. Convites são associados a um email ou a um utilizador (ID imutável) e de uso único, com validade (7 dias) e revogação; aceitar convites deve ser transacional.
6. Reordenação de atividades deve manter uma ordem determinística.
7. Todas as consultas a recursos privados validam associação à viagem; nunca confiar apenas num `tripId` enviado pelo cliente.
8. Instantes técnicos (criação, atualização, convites) são persistidos com fuso (`TIMESTAMPTZ`). A data e as horas de uma atividade são **hora local de parede no destino** (`DATE` e `TIME`), sem fuso e sem conversões: "jantar às 20:00" mostra 20:00 em qualquer dispositivo. A viagem não tem fuso horário.

### Limitações conhecidas (Fase 4.3A)

- A linha `OWNER` em `trip_members` não pode ser removida e só muda numa transferência de propriedade (Fase 4.3F); a constraint diferida `trips_owner_member_fk` mantém-na coerente com `trips.owner_id`.
- Apagar contas exige uma política futura de propriedade + chaves estrangeiras: `trips.owner_id`, `trip_members.user_id` e `trip_invitations.invitee_user_id` (tal como `invited_by`, `accepted_by` e `activities.created_by`) referenciam `users` sem cascade.
- Máximo de 50 membros por viagem, dono incluído. O limite é imposto de forma transacional ao aceitar (sob o lock da linha da viagem, dono incluído); o limite da listagem `GET /trips/{id}/members` é o mesmo valor (`MEMBER_LIMIT`), pelo que nunca trunca.
- `GET /trips` devolve no máximo 200 viagens (sem paginação).
- Do lado do convidado, todos os endpoints de convites exigem email verificado, mesmo para convites ligados a um utilizador (falha fechada; `user_metadata.email_verified` não é de confiança).
- `users.email` pode divergir temporariamente do email verificado no Supabase após uma mudança de email: `ensureProvisioned`/`UserService` copiam o claim `email` do JWT, que fica desatualizado até o token ser renovado. `users.email` nunca autoriza operações do convidado (usam o email verificado pelo Supabase), mas a verificação `already_member` do lado do dono lê `users.email` e pode errar brevemente até ao próximo pedido com token novo; sem redesenho do provisioning nesta fase.
- Deploy da migração V3: parar o backend antigo, migrar, arrancar o novo; builds antigo e novo não podem coexistir (o antigo cria viagens sem linha `OWNER` e falha no commit).
- Deploy da migração V5: parar TODAS as instâncias antigas (pré-V5) antes de aplicar a V5, porque não registam os envios em `trip_invitation_sends`; uma instância antiga que crie convites depois da V5 gera convites sem evento `CREATE` e afrouxa em silêncio o limite de 30 por hora. Todas as instâncias têm de correr código compatível com a V5 antes de retomar escritas de convites (criar/reenviar); sem deploy rolling nem instâncias sobrepostas.

### Limitações conhecidas (Fase 4.3B-3: reenvio e endurecimento)

- **Reenvio não envia email.** `POST /trips/{tripId}/invitations/{invitationId}/resend` (só `OWNER`) regista o envio lógico (evento `RESEND` em `trip_invitation_sends`, novo `last_sent_at`) e chama `InvitationNotifier.onInvitationResent` depois do commit, mas nenhum fornecedor de email está instalado (`NoopInvitationNotifier`): nada é entregue. Só convites `PENDING` e não expirados; qualquer outro estado (revogado, aceite, recusado, expirado, ou `PENDING` já passado de `expires_at`) devolve `409 invitation_not_pending` (convenção do lado do dono, igual a revogar; `410` fica reservado ao lado do convidado) e não escreve nada. Convites ligados a um utilizador (4.3D) não são reenviáveis: `409 invitation_not_resendable`. O reenvio **não** prolonga `expires_at` (decisão que substitui a nota da V4).
- **Cooldown de 60 s** desde `last_sent_at`: `429 resend_cooldown` + `Retry-After` (segundos inteiros, mínimo 1, relógio da BD). Exatamente 60 s já é permitido.
- **Limite horário (30 envios por viagem, janela deslizante) conta eventos de envio**, não linhas de convite. Contar linhas por `last_sent_at` subcontava reenvios (um convite criado em t0 e reenviado em t0+30 min contava uma vez), por isso a V5 cria `trip_invitation_sends` (um evento `CREATE` por criação e um `RESEND` por reenvio aceite; backfill de um `CREATE` com `sent_at = created_at` por convite existente, a janela fica equivalente). `429 hourly_limit_reached` traz `Retry-After` = instante em que o envio mais antigo que bloqueia sai da janela. Contagem e inserção ocorrem sob o lock da linha da viagem (ordem: viagem, convite, eventos), pelo que criar/reenviar em paralelo nunca excede o limite.
- **Throttle local da verificação Supabase** (`tripsync.auth.email-verification.throttle.*`): por utilizador (30/min, chave = `sub` do JWT validado), global (120/min e 20 em simultâneo), estado por utilizador limitado (10 000, LRU). Aplica-se antes da chamada externa e de qualquer trabalho na BD, nos quatro endpoints do convidado e em `PUT /me/username` (e ao sair de uma viagem, onde a falha é ignorada); excesso devolve `429 verification_throttled` + `Retry-After`. Falha fechada (nunca salta a verificação). **Contadores por instância**: com N instâncias os limites efetivos são N vezes maiores (sem armazenamento partilhado); rever com um limitador partilhado se houver scale-out. Um atacante com várias contas válidas pode esgotar o limite global (negação de serviço dos endpoints do convidado), aceite como compromisso.
- **Erros de commit do convidado**: só `40001`, `40P01`, `55P03`, `23503` e `23505` viram `409 invitation_state_changed`; `23514` (CHECK), `23502` (NOT NULL) e desconhecidos propagam como 500 com log de classe/SQLState.
- **`users.email` vs email verificado (não alterado).** Sincronizar `users.email` com o email verificado no accept não resolve na prática: `UserService.getOrProvision` volta a copiar o claim `email` do JWT em qualquer pedido normal (ex.: `GET /me`) com o token antigo, desfazendo a sincronização (ping-pong) até o token ser renovado. Uma solução fiável precisa de um marcador persistente (`iat` do token ou coluna de origem do email), ou seja, schema/redesenho do provisioning, fora do âmbito. Continua: `users.email` nunca autoriza o convidado; só a verificação `already_member` do dono pode errar brevemente.

### Limitações conhecidas (Fase 4.3C: colaboração no frontend)

- Nenhum email é entregue (`NoopInvitationNotifier`): os convidados encontram os convites em "As minhas viagens", na app.
- As listas de membros e convites do dono atualizam ao ganhar foco/remontar após 30 s de staleness, sem polling: o aceite de um convidado pode não aparecer num ecrã do dono aberto até lá.
- A caixa de convites está limitada a 100 e os membros a 50, sem paginação.
- Um link de convite com sessão terminada exige iniciar sessão e voltar a abrir o link (sem return-to).
- A classificação dos 403 de verificação de email depende do texto exato do `detail` do backend.

### Fase 4.3D — Usernames e descoberta de utilizadores (implementada)

**Username**

- Único, guardado em minúsculas e validado (3 a 30 caracteres `a-z 0-9 . _`, pelo menos uma letra, sem separadores no início, no fim ou seguidos); há nomes reservados.
- A app não deixa avançar um utilizador com sessão iniciada sem escolher username. É uma barreira **do frontend**: o backend não exige username nos restantes endpoints.
- O primeiro registo não inicia cooldown; depois de cada mudança há 30 dias de espera. O perfil mostra e permite mudar o username.
- É um identificador público de descoberta, NÃO a identidade de segurança: a autorização nunca depende do username.

**Convites por email ou por username**

- O dono escreve um email ou um username num único campo; a app distingue-os ao submeter. Os convites por email continuam como antes (incluindo para pessoas ainda não registadas e o reenvio).
- O username é resolvido uma única vez, na criação, para o `userId` imutável; o username não é guardado no convite, que continua válido se a pessoa mudar de nome.
- Cada convite tem exatamente uma identidade: por email (`invitee_email` preenchido, `invitee_user_id` nulo) ou por utilizador (`invitee_email` nulo, `invitee_user_id` preenchido).
- Listar, pré-visualizar, aceitar e recusar funcionam com as duas ligações (email verificado ou `userId`).
- O dono vê o email nos convites por email e o `@username` atual nos convites por utilizador (sem email nem `userId`); estes não são reenviáveis.

**Limpeza ao aceitar**

Depois de um convite ser aceite/consumido com sucesso (mesmo por quem já era membro), os outros convites ainda pendentes da mesma viagem para a mesma conta são revogados, comparando o `userId` autenticado e o email verificado ao vivo no Supabase (nunca `users.email`). Evita que um convite alternativo permita a um membro removido voltar a entrar. Recusar um convite não revoga os outros.

### Limitações conhecidas (Fase 4.3D)

- **Sem deduplicação entre identidades na criação:** a mesma pessoa pode ter um convite por email e outro por username pendentes, porque `users.email` pode estar desatualizado e não é usado para adivinhar. Só a aceitação limpa as alternativas.
- A reentrada de um membro que saiu ou foi removido é tratada na Fase 4.3E (abaixo).
- **Enumeração:** convidar por um username exato revela se ele não existe (`404 user_not_found`). Exige sessão, ser dono da viagem (qualquer utilizador pode criar uma) e está sujeito a throttle. Não há consulta pública, pesquisa por prefixo, autocomplete nem pesquisa aproximada.
- **Throttle de username** (`tripsync.username.throttle.*`): 20 por utilizador por minuto e 300 globais, partilhados entre registo/mudança de username e convites por username, pelo que o abuso de um afeta o outro. **Contadores por instância**, sem limite distribuído.
- Um username libertado por uma mudança pode ser registado de imediato por outra pessoa: um @nome antigo pode passar a identificar outra conta (os convites já criados não mudam).
- Convites por username não geram qualquer notificação; o convidado encontra-os na app.

**Deploy:** a V6 e a V7 acompanham o backend, que é publicado antes do frontend que depende dele. O backend com o formato de resposta B3 (V7) tem de estar publicado antes do frontend F4, e o B4 antes do F5. O B4 não pode coexistir com instâncias B3 (aceitariam sem a limpeza acima): atualizar todas em conjunto. Depois de existirem convites ligados a utilizadores, não reverter para código anterior ao B3 (não sabe lê-los); reverter para B3 perde a limpeza ao aceitar.

**Adiado (por fazer; prioridades na secção 15):** correção duradoura de `users.email` desatualizado; fornecedor real de email; throttle distribuído; pesquisa/autocomplete de usernames; deduplicação entre identidades através de uma fonte de confiança; eliminação de contas e ciclo de vida da conta.

---

### Fase 4.3E — Ciclo de vida dos membros (implementada)

- Um `MEMBER` pode sair da viagem (`POST /trips/{tripId}/leave`) e o `OWNER` pode remover um `MEMBER` (`DELETE /trips/{tripId}/members/{userId}`), com confirmação na app. O acesso termina de imediato.
- O `OWNER` não pode sair nem ser removido: continua dono até apagar a viagem ou transferir a propriedade (Fase 4.3F).
- Remover/sair é uma única transação sob o lock da linha da viagem (a mesma ordem de criar e aceitar convites): apaga a linha do membro, regista a saída em `trip_departures` e revoga os convites pendentes que são certamente dessa conta (ligados ao `userId` e, ao **sair**, ao email verificado ao vivo). `users.email` nunca é usado; ao remover não existe email fiável do removido e nenhum é adivinhado. A verificação ao sair é de melhor esforço: se estiver indisponível, a saída acontece na mesma.
- **Um convite que já existia no momento da saída não volta a servir a essa conta**, seja qual for o email: para ela conta como revogado (não aparece na caixa e, se estava pendente, aceitar/recusar responde `410 invitation_revoked`); a pré-visualização de qualquer convite anterior à saída, em qualquer estado, deixa de mostrar dados da viagem. Voltar exige um convite **novo**; não é um bloqueio permanente.
- A libertação do lugar conta de imediato para o limite de 50 membros. Não há eventos de envio nem notificações.

### Limitações conhecidas (Fase 4.3E)

- Um convite por email que nada liga à conta que saiu continua `PENDING` na lista do dono, embora já não sirva a essa conta. Convidar o mesmo email dá `already_pending` e reenviar não ajuda (o convite é o mesmo): o dono tem de revogar e convidar de novo.
- A regra é por conta: a mesma pessoa com outra conta pode usar um convite pendente para o email dessa outra conta.
- Saídas anteriores à V8 não são conhecidas.
- **Deploy da V8:** aditiva, mas atualizar todas as instâncias em conjunto; uma instância antiga remove sem lock nem registo e aceita sem os respeitar. Reverter perde a proteção. O backend é publicado antes do frontend.

### Fase 4.3F — Transferência de propriedade (implementada)

- O `OWNER` pode transferir a propriedade para um `MEMBER` atual (`POST /trips/{tripId}/ownership` com `{"userId": "..."}`, `204`), com confirmação na app. O antigo dono passa a `MEMBER` e pode depois sair da viagem. Ninguém é removido; convites, registos de saída e restantes membros não mudam e não há notificações.
- Há sempre exatamente um `OWNER`: a troca (os dois papéis e `trips.owner_id`) é uma única transação sob o lock da linha da viagem, e a base de dados (V3: índice único parcial e FK diferida) recusa zero ou dois donos. Sem migração nova.
- Erros: `403` quem chama não é (ou já não é) o dono; `404` viagem inacessível, ou alvo que não é membro (`code: member_not_found`); `409 target_already_owner`.
- Apagar a viagem passa a obter o lock da linha e a reler o papel: com a instrução única anterior, um `DELETE` do antigo dono à espera de uma transferência apagava a viagem.
- Os convites pendentes criados pelo antigo dono continuam válidos e mostram o nome de quem os criou.
- Na app, o ecrã de editar a viagem é só do dono (também por ligação direta). Uma cópia em cache que diga "dono" mostra logo o formulário, mas só se pode guardar depois de o servidor confirmar; quem não é, ou deixa de ser, dono não consegue guardar. Um `403` ao guardar ou apagar volta a ler a viagem e os membros.
- Se a resposta da transferência se perder, a app lê a viagem uma vez (sem repetir o `POST`): só diz que transferiu se o alvo já for o dono; caso contrário diz que não conseguiu confirmar, sem afirmar que falhou nem que atualizou os dados.
- **Deploy:** atualizar todas as instâncias em conjunto; uma instância antiga apaga sem reler o papel. O backend é publicado antes do frontend.

### Fase 5 — Itinerário e atividades (concluída: 5.1–5.10)

**Modelo**

- Uma única entidade `Activity`; não há `TripDay` (os dias derivam das datas da viagem).
- Categorias: `TRANSPORT`, `ACCOMMODATION`, `FOOD_AND_DRINK`, `SIGHTSEEING`, `LEISURE`, `SHOPPING`, `NATURE`, `NIGHTLIFE`, `OTHER` (por omissão). Estados: `PLANNED` (por omissão), `COMPLETED`, `CANCELLED`; qualquer um pode passar a qualquer outro.
- `title` até 100, `description` até 2000 (as "notas"), `location_name` até 100, `address` até 300. Coordenadas ficam para a fase de mapas.
- `created_by` é informativo e não dá permissões. As atividades não dependem da associação do autor: sobrevivem à saída, remoção e transferência de propriedade, e são apagadas com a viagem. A FK para `users` não tem cascade (a futura eliminação de contas tem de as tratar).

**Datas, horas e ordem**

- Hora local do destino (regra 8). Sem data = não agendada (o "backlog" de ideias), e então sem horas. Uma data pode não ter horas; o fim exige início e é diferente dele.
- Fim anterior ao início = termina no dia seguinte. Estadias de várias noites não são modeladas. Sobreposições são permitidas.
- As horas são minutos inteiros entre `00:00` e `23:59` (a base de dados recusa segundos e `24:00`). O serviço tem de validar o valor recebido e responder `400`: o tipo `TIME(0)` arredonda frações de segundo em vez de as recusar. O serviço também grava texto opcional em branco como `null` (a base de dados só recusa o título em branco), limita as datas e atualiza `updated_at`.
- Num dia: primeiro as atividades com hora (por início, `position`, `id`), depois as sem hora (`position`, `id`). Não agendadas: `position`, `id`. A reordenação manual só se aplica às sem hora e às não agendadas. Mudar de dia coloca no fim do destino.
- **Alteração das datas da viagem:** nenhuma atividade é movida nem apagada e o dono não é bloqueado. As que ficam fora aparecem num grupo derivado "Fora das datas da viagem" até serem reagendadas; podem ser editadas sem mudar a data, mas não se pode escolher uma data nova fora da viagem.

**Autorização e concorrência**

- Qualquer membro atual pode ver, criar, editar, agendar, reordenar, concluir, cancelar e apagar; não há `403` nas atividades. Não membro e viagem inexistente dão o mesmo `404`.
- Escritas: verificação sem lock, lock da linha da viagem, releitura da associação e escrita. Leituras numa instrução ligada à associação do chamador.
- `version` no corpo do `PATCH`; versão antiga dá `409 activity_changed`. Reordenar não altera `version`. Apagar não exige versão.
- Máximo de 500 atividades por viagem, imposto pelo serviço sob o lock (não pela base de dados). A validação da data contra a viagem também é do serviço.

**API aprovada** (`/api/v1/trips/{tripId}`)

| Pedido | Resposta | Notas |
| --- | --- | --- |
| `GET /activities` | `200 {items}` | Todas, na ordem de apresentação |
| `POST /activities` | `201` | No fim do dia ou do backlog; sem chave de idempotência |
| `PATCH /activities/{activityId}` | `200` | Exige `version`; chave ausente mantém, `null` limpa; também agenda e muda o estado |
| `DELETE /activities/{activityId}` | `204` | |
| `PUT /activities/order` | `204` | `{date (ou null), activityIds}`: a lista completa das atividades sem hora desse dia (ou das não agendadas) |

- Resposta: `id`, `tripId`, `title`, `description`, `category`, `date`, `startTime`, `endTime` (`HH:mm`), `locationName`, `address`, `place` (desde a 6.2; ver Fase 6), `status`, `position`, `version`, `createdBy {userId, displayName}`, `createdAt`, `updatedAt`. Nunca um email.
- Erros: `400` validação; `404` viagem; `404 activity_not_found` (carregar sempre por viagem **e** atividade); `409 activity_changed`; `409 itinerary_changed` (lista de reordenação desatualizada); `409 activity_limit_reached`.

**Frontend** (fases seguintes): secções Overview e Itinerary dentro da viagem; Members passa para secção própria só depois. Reordenar com botões (subir, descer, mover para dia), sem biblioteca de arrastar.

**Fases**

| Fase | Conteúdo | Estado |
| --- | --- | --- |
| 5.1 | Arquitetura e domínio | Concluída |
| 5.2 | **5.2A:** migração V9 e testes de base de dados. **5.2B:** fachada de associação no pacote `trip`, regras de texto partilhadas e persistência de `Activity` | Concluída |
| 5.3 | Criar, listar, editar e apagar atividades (API), incluindo a verificação de `version` no `PATCH` | Concluída |
| 5.4 | Agendamento, reordenação e concorrência | Concluída |
| 5.5 | Navegação por secções e itinerário em leitura | Concluída |
| 5.6 | Criar, editar, estado e apagar na app | Concluída |
| 5.7 | Reordenar e mover para dia na app | Concluída |
| 5.8 | Espaço da viagem: Members em secção própria, Overview simplificado, ações em menus | Concluída |
| 5.9 | Revisão final de integração, documentação e QA | Concluída |

A validação manual da aplicação e a aprovação da direção visual foram feitas antes de fechar a 5.9; Android e iOS em dispositivo continuam por validar (secção 15).

**5.9 (fecho)** — sem funcionalidades, migrações nem endpoints novos. Duas correções:

- O filtro de formulários do Spring (`spring.mvc.formcontent.filter`) foi desligado: lia por inteiro, antes da autenticação, o corpo de um `PUT`/`PATCH`/`DELETE` enviado como formulário, contornando os limites de corpo.
- Voltar a entrar numa viagem depois de perder o acesso (ao aceitar um convite novo) já não mostra o "Trip not found" antigo nem o aviso falso de viagem inacessível.

**Ordem de execução:** a 5.5 e a 5.6 foram feitas antes da 5.4, para haver um frontend com que validar a API manualmente; a 5.4 e a 5.7 foram depois entregues em conjunto. Não há arrastar.

**Reordenação e agendamento (5.4 e 5.7)**

- `PUT /api/v1/trips/{tripId}/activities/order` com `{"date": "AAAA-MM-DD" | null, "activityIds": [...]}` responde `204`. `date` tem de estar presente (`null` = não agendadas); `activityIds` é a lista completa das atividades sem hora desse grupo (concluídas e canceladas incluídas), na ordem pretendida; um grupo vazio aceita uma lista vazia.
- `400`: corpo mal formado ou acima de 64 KiB, `date` em falta ou inválida, `activityIds` em falta, mais de 500 itens, ids inválidos ou repetidos. `409 itinerary_changed`: ids bem formados que não são exatamente o grupo atual (sem dizer qual falhou). Não membro e viagem inexistente: o mesmo `404`.
- Uma transação READ COMMITTED que obtém `lockAsMember` antes de ler ou escrever. Só escreve `position` (0..n-1 no grupo reordenado); `version`, `updated_at`, atividades com hora e outros grupos ficam iguais. Uma ordem já correta não escreve nada. Entre duas reordenações do mesmo grupo ganha a última.
- **Dias fora das datas da viagem:** a reordenação é suportada, porque não muda datas; nenhuma atividade é movida.
- Na app, o menu do cartão tem "Move up"/"Move down" (só nas sem hora e nas não agendadas, e só onde há para onde ir), "Move to day"/"Schedule" (calendário limitado às datas da viagem) e "Unschedule" (pede confirmação se houver horas). Mudar de dia envia só `date` (as horas mantêm-se); tudo usa o `PATCH` existente com `version`. Enquanto uma ordem é gravada não se inicia outra nem outro agendamento.

**App implementada (5.5 e 5.6)**

- Secções **Overview** e **Itinerary** na página da viagem (`/trips/{id}` e `/trips/{id}?section=itinerary&day=AAAA-MM-DD`). Trocar de secção ou de dia não cria entradas no histórico. Membros e convites têm secção própria desde a 5.8 (abaixo).
- Um dia de cada vez (só alguns dias à volta do escolhido são desenhados, com calendário para saltar), atividades com hora por início e depois as sem hora, **Unscheduled** e, quando aplicável, **Outside trip dates**.
- Criar e editar em diálogos (`/trips/{id}/activities/new` e `/trips/{id}/activities/{activityId}`); no cartão, um seletor de estado e um menu com editar e apagar. `OWNER` e `MEMBER` têm os mesmos controlos.
- **Atualizar a página na web** mantém o endereço (viagem, secção e dia): o navegador da app só é montado depois de lida a sessão e de a conta estar completa; até lá mostra-se o carregamento ou o passo do nome de utilizador, sem nenhum ecrã protegido. Não se guarda o endereço de uma visita sem sessão: depois de entrar abre-se "As minhas viagens".
- Cache `['itinerary', userId, 'trip', tripId]`: sem atualizações otimistas nem repetição automática de escritas; um resultado incerto é seguido de uma leitura. É apagada ao apagar ou sair da viagem, ao perder o acesso e ao voltar a entrar.
- Conflito (`409 activity_changed`): os campos não mexidos tomam os valores novos, o texto escrito mantém-se, o formulário diz o que mudou e só grava com um novo clique.
- `POST` sem chave de idempotência: após um resultado incerto o itinerário é relido, nada é repetido nem dado como criado, e voltar a adicionar pede confirmação.

**Espaço da viagem (5.8)** — só frontend: sem endpoints, migrações, regras de autorização ou dependências novas.

- Três secções, escolhidas por `?section=`: **Overview** (`/trips/{id}`), **Itinerary** (`?section=itinerary&day=AAAA-MM-DD`) e **Members** (`?section=members`). A troca substitui o endereço, sem entradas no histórico; o dia só aparece no itinerário e é lembrado ao voltar. Uma secção futura (por exemplo despesas) é mais uma entrada em `features/trips/sections.ts`.
- **Overview:** resumo (destino, datas, duração, estado, número de membros), capa compacta sem imagens, "About this trip" (com estado vazio; só o dono edita) e atalhos. O número de atividades vem apenas de uma leitura do itinerário já em cache e fiável; o Overview não faz pedidos próprios.
- **Cabeçalho:** menu da viagem (dono: editar e apagar; membro: sair), em vez dos cartões no fundo da página.
- **Members:** linhas compactas com iniciais, papel e "You"; para o dono, menu por membro (transferir, remover) e **Invite**. Convites com filtro Pending/All e menu por convite (reenviar só em convites por email pendentes; revogar em qualquer pendente). O intervalo de reenvio continua a ser imposto só pelo servidor.
- O estado de membros e convites (pedidos em curso, recusas 403, limpeza da cache ao deixar de ser dono) pertence à página (`useCollaboration`) e não à secção: mudar de secção não liberta bloqueios nem perde respostas.
- Fora da 5.8: ecrã de definições da viagem, imagens, mapas, despesas, notificações, tempo real, modo escuro. A revisão do design system de toda a app é a **5.10** (secção 16).

**Fundações implementadas (5.2B)**

- `TripParticipation` (pacote `trip`): `requireMember(userId, tripId)` e `lockAsMember(userId, tripId)`. O segundo exige uma transação ativa, verifica a associação, obtém o lock da viagem, volta a verificar e devolve as datas da viagem lidas depois do lock; o lock dura até ao fim da transação do chamador. `OWNER` e `MEMBER` passam; não membro e viagem inexistente dão o mesmo `404`. Uma recusa de `lockAsMember` marca a transação para rollback: não apanhar a exceção para continuar.
- `common.TextRules`: normalização e regras de caracteres partilhadas com as viagens (cada módulo escolhe os limites). Os nomes de utilizador mantêm regras próprias.
- Pacote `itinerary`: `Activity`, `ActivityCategory`, `ActivityStatus` e `ActivityRepository` (na 5.2B, só inserir e ler por viagem **e** id; a 5.3 acrescentou as consultas da API). Nenhuma coluna é atualizável por JPA (alterações só por instruções explícitas) e `version` é gerida explicitamente, sem `@Version`.

**API implementada (5.3)**

- `GET`, `POST`, `PATCH` e `DELETE` de atividades; `PUT /activities/order` foi acrescentado na 5.4.
- Ordem da lista: dias por data (os que ficaram fora das datas da viagem ordenam pela data, como os outros); em cada dia primeiro as com hora (início, `position`, `id`), depois as sem hora (`position`, `id`); as não agendadas no fim. A app é que agrupa.
- `position` é partilhada pelas atividades de um dia (com e sem hora) e, à parte, pelo backlog. Uma atividade nova vai para o fim; ao mudar de data, ou ao ganhar ou perder a hora de início, vai para o fim do destino; nos outros casos mantém-se.
- `PATCH`: `version` obrigatória (inteiro) e pelo menos um campo (senão `400` "No fields to update."). Por esta ordem: a atividade existe na viagem (`404 activity_not_found`), a versão coincide (`409 activity_changed`, mesmo que nada mudasse), o resultado é válido (`400`). Sem alterações efetivas: `200` sem mudar `version` nem `updatedAt`. `title`, `category` e `status` não aceitam `null`.
- Corpo: até 64 KiB, um único objeto JSON sem chaves repetidas; tipos estritos; propriedades desconhecidas (incluindo `id`, `createdBy`, `position`) são ignoradas. A associação é verificada antes de o corpo ser interpretado: com ids bem formados e um método suportado, um não membro recebe sempre `404` (um id mal formado é `400` para qualquer pessoa). O `Content-Type` não é verificado. A resposta de `POST` traz `Location`, mas não há `GET` de uma atividade.

**Obrigações da camada de serviço (cumpridas na 5.3 e na 5.4)**

- Escritas: obter `lockAsMember` na mesma transação antes de qualquer leitura de atividades ou inserção (uma inserção antes do lock pode causar deadlock pela FK; uma entidade lida antes fica em cache e desatualizada), sem alterar o isolamento (READ COMMITTED); contar o limite de 500 sob esse lock (`409 activity_limit_reached`).
- Validar `HH:mm` antes de gravar (sem segundos, frações nem `24:00`) e as datas (sem valores extremos ou `infinity`); uma data **nova** tem de estar dentro da viagem, e uma data já fora do intervalo é preservada quando o pedido não a muda.
- Normalizar **e validar** o texto com `TextRules`: opcional em branco grava `null` (`normalizeOptionalLine` para local e morada, `normalizeMultiline` para a descrição); título com `normalizeLine` e obrigatório (verificar o vazio à parte). Validar com `lineProblem` (título 100, local 100, morada 300) e `multilineProblem` (descrição 2000), respondendo `400`.
- Editar com uma única instrução que compare `version`, a incremente e defina `updated_at = clock_timestamp()` (a entidade não o atualiza); versão antiga dá `409 activity_changed`. Reordenar escreve só `position`. Estas instruções usam `@Modifying(flushAutomatically = true, clearAutomatically = true)`.

**Deploy da V9:** aditiva (tabela nova e vazia); instâncias anteriores ignoram-na e as viagens que apaguem levam as atividades. Criar as FKs bloqueia brevemente as escritas em `trips` e `users`.

### Fase 5.10 — Refinamento do design system (concluída: 5.10A a 5.10C)

**Fecho.** A validação manual na Web foi concluída com êxito e os layouts finais do Profile (desktop e telemóvel) foram aprovados; com a 5.10C fica fechada toda a Fase 5. Decisões do fecho: o nome de utilizador mantém-se no cabeçalho do Profile e no cartão "Personal information"; "Log out" continua disponível enquanto o perfil carrega ou quando falha. Android e iOS em dispositivo continuam por validar, e a dívida e os requisitos de produção mantêm-se (secção 15).

**5.10A (auditoria e especificação, aprovada).** Decisões aprovadas:

1. Contorno dos campos com `borderStrong` `#7B8D98` (cartões e divisores mantêm `border`).
2. Texto teal sobre fundos teal suaves com `onPrimarySoft` `#0A5D66`; a cor da marca não muda.
3. Em cartões estreitos, a hora de uma atividade passa para cima do título.
4. Repetir uma leitura: sempre "Try again", em botão secundário (**5.10C**).
5. Ações de formulário: Cancel e depois a principal em linha; principal por cima quando empilhadas (**5.10C**).
6. Mantém-se "Log out".
7. Pending/All dos convites é um grupo de opções (`radiogroup`), não separadores.
8. Foco dos menus no nativo adiado até haver dispositivos físicos.
9. Mantêm-se as duas marcas atuais.

**5.10B (componentes base e acessibilidade)** — só frontend, sem dependências novas.

- **Tokens:** `borderStrong`, `onPrimarySoft`, `errorPressed`, `scrim`, tons das mensagens (`errorSoft`/`errorBorder`, `successSoft`/`successBorder`, `infoSoft`/`infoBorder`), `focusRing`/`focusRingInset` e `DISABLED_OPACITY`. Cores existentes, tipografia, espaçamentos, raios, sombras e o ponto de quebra de 768 não mudam.
- **`TextField`:** na Web, etiqueta, ajuda e erro ligados ao campo por `id`; no nativo mantém-se `accessibilityHint`.
- **`Button` / `IconButton`:** variante `ghost`; durante um pedido o botão não é desativado (mantém o foco), ignora novas pressões e anuncia-se ocupado; `inactive` para controlos que deixam de poder ser usados quando são eles que têm o foco (último dia ou mês, Close durante um pedido). `IconButton` passou a ser usado no Close dos diálogos e nas setas do calendário e dos dias.
- **`AlertDialog`:** a mensagem faz scroll; os botões ficam sempre fora da zona que rola.
- **Calendário:** ao abrir, o foco vai para o dia escolhido ou para o primeiro possível; mudar de mês pelos botões não o move; ao fechar volta ao campo (formulários) ou ao botão "Jump to a date". `aria-expanded`, `aria-pressed` e `aria-current="date"`. Abaixo de 300 px de largura o mês passa para uma linha própria.
- **Separadores e filtros:** `ChipGroup` ganhou a variante `segmented` (substitui o filtro local dos convites). Na Web cada grupo é um único ponto de tabulação, com setas, Home e End (`useRovingFocus`): nos separadores as setas só movem o foco (Enter ou Espaço escolhem), nos grupos de opções escolhem. Separadores ligados aos painéis (secções da viagem e dias). A barra inferior marca o item atual também com uma linha, não só pela cor.
- **Semântica Web:** títulos de diálogos em `h2` e do calendário em `h3`; `main` nas páginas; título do separador do browser por rota (sem o nome da viagem); "Skip to main content" antes da barra lateral; um anel de foco comum com `:focus-visible`.
- **Cartão de atividade:** abaixo de 340 px de largura **do cartão** (cerca de 400 px de janela no telemóvel), a hora fica numa linha própria; o título passa de cerca de 84 para 152 px a 320 px (calculado, não medido). Acima disso nada muda.

**Exceção aos 44 px:** as sete colunas do calendário não cabem a 44 px num telemóvel estreito: cerca de 38 px num diálogo a 320 px e 33 px no calendário dentro de um cartão (acima dos 24 px de WCAG 2.2 AA).

**Verificado por testes automáticos ou por código:** contraste dos pares de tokens; associações, estados e teclas dos componentes; devolução do foco do calendário; bloqueio de envios repetidos. O comportamento de `react-native-web` no DOM (foco mantido, atributos ARIA, setas) foi também confirmado numa verificação temporária em jsdom (a 5.10C tornou esses testes permanentes, abaixo).

**Por validar num browser (à data da 5.10B):** aparência e disposição a 320/360 px e a 400 % de zoom, anel de foco (visibilidade e cortes), leitores de ecrã, "Skip to main content" e `main` com ecrãs escondidos, menus ancorados no cartão estreito. **Por validar em Android e iOS:** tudo o que é nativo. Isto **não** é uma declaração de conformidade WCAG.

**5.10C (aplicação em todos os ecrãs)** — só frontend; uma dependência de desenvolvimento nova (`jest-environment-jsdom`), nenhuma de produção.

- **Componentes partilhados novos:** `SectionHeader` (título `h2`, detalhe e uma ação que passa para a linha seguinte quando não cabe), `FormActions` (os dois botões de um formulário) e `LoadError` (leitura falhada sem nada guardado para mostrar).
- **Componentes estendidos:** `Banner` (`action`, por baixo da mensagem; `announce`, para um resultado que tem de ser ouvido), `Button` (`inactive`), `Card` (`padding`), `EmptyState` (`compact`), `Screen` (`width`).
- **Hierarquia de botões:** primária para a ação dominante (uma por contexto), secundária para as complementares e para repetir uma leitura, `ghost` para as de baixa ênfase ("Log out", "Change username", "Show all", "Keep using this trip"), `danger` nas confirmações destrutivas, `IconButton` para ações só com ícone. Os botões passaram de pílula a raio 12; distintivos, estados, filtros e escolhas continuam em pílula.
- **Ações de formulário:** em linha, Cancel e depois a principal; empilhadas, a principal por cima. Aplicado a viagem, atividade, convite e nome de utilizador. Aceitar/recusar convite e a configuração inicial do nome não são um par Cancel/principal e ficaram como estavam.
- **Recuperação e textos:** repetir uma leitura é sempre "Try again", secundário; a faixa de itinerário desatualizado ganhou o botão. "Check again" e "Reload …" mantêm-se: confirmam um resultado incerto, não repetem uma leitura. Títulos de aviso sem ponto final.
- **Larguras máximas** (`theme/useLayout.ts`): formulário 600, compacto 440, página 1120. Padding de cartão: `dense` 12, `default` 16, `spacious` 24.
- **Profile** (a 600 px): cabeçalho com avatar de 64 px (`Avatar` ganhou `size`; 40 por omissão), nome e `@username`; cartão "Personal information" com o nome a apresentar, "Save changes" (largura total no telemóvel, compacto à direita em ecrãs largos) e, após um separador, o nome de utilizador com "Change"; cartão "Account" com o email e "Log out" numa linha inteira, em tom de perigo discreto (não é destrutivo), disponível mesmo que o perfil não carregue; no telemóvel, o indicador de ligação compacto por baixo. "Save changes" só se usa quando o nome enviado mudaria; depois de uma gravação falhada ou sem resposta continua utilizável mesmo que o campo volte ao valor guardado. "Save username" é secundário.
- **Estados vazios:** dentro de cartões e secções usam `EmptyState compact`, sem ícone nem ação repetida. A caixa de convites recebidos continua a não desenhar nada quando está vazia.
- **Acessibilidade:** o foco vai para o título da secção quando a linha que o tinha desaparece (membro removido, convite revogado, permissão perdida), só nesse caso; formulários levam o foco ao primeiro campo recusado (também após a resposta do servidor, quando o campo volta a ser editável); o formulário do nome de utilizador devolve o foco a "Change username"; um só anel de foco de teclado na Web (os campos desenham o seu e deixaram de mostrar também o do browser).

**Testes DOM na Web.** `jest.config.js` tem dois projetos: `native` (todos os `*.test.ts(x)`, como antes) e `web` (só `*.dom.test.tsx`, `react-native-web` em jsdom, auxiliares em `src/test/dom.tsx`). O jsdom não tem disposição, cascata de CSS, nomes por entrada do histórico nem o comportamento de teclado dos botões (o auxiliar gera o `click` de Enter e Espaço), e não tira o foco a um elemento desativado. O título por entrada do histórico é modelado em `pageTitle.test.ts` (ambiente nativo), que não reproduz o Chrome.

**Linha de base final da Fase 5:**

- Backend offline: 2607 testes a passar (última validação).
- Backend com PostgreSQL: 3210 a passar, 0 ignorados (última validação; ver o ponto sobre PostgreSQL 17 na secção 15).
- Frontend: 83 suites, 1972 testes a passar: 1942 no ambiente React Native e 30 de DOM na Web.

**Verificação automatizada num browser real** (Chrome sem interface, contra um simulador local da API, sem Supabase, backend nem base de dados): disposição sem transbordo horizontal a 320, 360, 768 e 1280 nos ecrãs principais; falha de leitura, dados desatualizados, gravação falhada e estados vazios; teclado (atalho para o conteúdo, anel de foco, separadores); foco após remover um membro e revogar um convite; títulos através de um diálogo; no refinamento final do Profile, 320, 360 e 1280 px, teclado e fim de sessão. **Sem registo de validação:** Firefox e Safari, leitores de ecrã, zoom a 200–400 %, e tudo em Android e iOS. Isto **não** é uma declaração de conformidade WCAG.

---

### Fase 6 — Mapas e locais (Web: 6.1 a 6.5A, 6.6, 6.7 e 6.8 implementadas, 6.8 à espera de aprovação; mapas nativos 6.5B adiados)

**Decisões de arquitetura (6.1, aprovadas)**

- Pesquisa de locais com **Geoapify**, só a partir do backend (a chave nunca chega ao frontend). Tiles e estilos do **OpenFreeMap** (sem chave, sem SLA; o URL do estilo fica configurável).
- Mapas com **MapLibre GL JS** na Web e **MapLibre React Native** no nativo, atrás de um componente `TripMap` por plataforma. Primeiro a Web.
- Localização opcional diretamente em `activities`: sem catálogo partilhado de locais e sem PostGIS. Atividades manuais continuam a ser totalmente suportadas; locais repetidos numa viagem são permitidos.
- As coordenadas enviadas pelo cliente são validadas, não confirmadas junto do fornecedor.
- Mapa: por omissão o dia selecionado, com opção futura "viagem inteira"; atividades canceladas ficam no itinerário mas fora do mapa.
- Capas de destino via Unsplash (6.7); fotografias de locais adiadas.
- Orçamento para fornecedores: zero.

**Resultados do spike de viabilidade (6.1B; código descartável, fora do repositório)**

- Web: o export de produção e o mapa funcionaram em Chrome sem interface. O **worker do MapLibre precisa de integração explícita no build** (copiar `maplibre-gl-worker.mjs` para `public/` e chamar `setWorkerUrl`; sem isso o mapa fica em branco). O CSS do mapa acaba ligado no `index.html`.
- A atribuição pode ficar fora do ecrã num painel fixo mal dimensionado; num telemóvel emulado, arrastar sobre o mapa não deslocou a página.
- Nativo: a geração do projeto e o bundle JavaScript Android passaram. **Compilação e renderização nativas continuam por verificar** (adiado para a 6.5B). A biblioteca declara permissões de localização: têm de ser removidas e o manifesto Android final verificado. Importada sem o código nativo (Expo Go) deverá falhar, pelo que precisa de proteção.
- Geoapify: o local esperado ficou nos cinco primeiros em **25 de 29** pesquisas (30 pedidos, um deliberadamente sem resultados). As sugestões devem distinguir locais por tipo, cidade e país.
- Atribuição: além do OpenStreetMap, os resultados podem vir do **GeoNames** (CC BY 4.0); a atribuição segue a fonte de cada resultado.

**6.2 — Domínio e persistência (concluída)**

- **V10** (`add_activity_location`): `latitude` e `longitude` (`double precision`), `location_source` (`varchar(20)`), `place_id` (`varchar(512)`), `place_attribution` (`varchar(300)`), todas nulas, sem valores por omissão, backfill ou índices. CHECKs: tudo ou nada (par completo com fonte; sem metadados sem coordenadas), intervalos (que também recusam `NaN` e infinitos) e `location_source = 'GEOAPIFY'`.
- API: `place` (objeto ou `null`) em `POST`, `PATCH` e nas respostas: `latitude`, `longitude`, `source` obrigatórios; `placeId` e `attribution` opcionais. Coordenadas são números JSON, validadas **antes** de arredondar a 6 casas (sem zero negativo). Texto inválido é recusado, nunca corrigido. Erros indicam `place`, `place.latitude`, etc.
- `PATCH`: `place` ausente mantém; `null` remove; um objeto substitui por inteiro (um objeto parcial é recusado, nunca fundido).
- Sem `place` no pedido: **mudar a morada** (normalizada) remove a localização; mudar só `locationName` mantém-na; remover o último texto (nome e morada ficam vazios) também a remove. Uma atividade que tem localização e nunca teve texto não a perde por outras alterações. Um `place` enviado prevalece sempre.
- Versão: qualquer alteração efetiva à localização incrementa `version`; reenviar o mesmo local não escreve nada; versão antiga dá `409 activity_changed`. Reordenar não lhe toca. Permissões, lock da viagem e limites não mudaram.
- `source` e `placeId` são o que o cliente declarou, não prova de origem.
- Frontend: só o tipo e a validação da resposta; `place` ausente (backend antigo) lê-se como `null`; um `place` mal formado torna a resposta ilegível, como o resto do contrato. Nada o envia e não há controlos novos.
- **Deploy:** backend primeiro. Um backend anterior **ignora** `place` sem erro, e uma instância anterior que mude uma morada deixa a localização antiga: não manter instâncias pré-6.2 quando algum cliente começar a enviar `place`. A V10 é aditiva; validar os CHECKs percorre `activities` com a tabela bloqueada.
- **Para a 6.4:** o formulário terá de tratar nome, morada e local como um grupo no conflito de versões (hoje, quem guarda uma morada nova remove um local entretanto adicionado por outra pessoa, sem o aviso o mencionar). Acrescentar uma fonte nova exige atualizar primeiro os leitores (backend e frontend recusam valores desconhecidos).
- **Validação:** backend 2690 offline e 3329 com PostgreSQL 18.1 (0 ignorados); frontend 83 suites, 1990 testes (1960 + 30 DOM).

**6.3 — Pesquisa de locais no backend (concluída; sem UI)**

- `POST /api/v1/trips/{tripId}/places/search` com `{"query": "...", "language": "en"}`. `query`: 3 a 100 caracteres depois de normalizada; `language`: opcional (`en`), ISO 639-1 em minúsculas. Corpo até 4 KiB; outras propriedades são ignoradas e nada mais chega ao fornecedor.
- `200`: `items` (no máximo 5: `name`, `address`, `category`, `resultType`, `city`, `country`, `place`) e `attribution` (`[{text, url}]`). `name`, `address` e `place` podem ser enviados tal como estão para uma atividade. Sem resultados: lista vazia.
- Qualquer membro atual (`OWNER` ou `MEMBER`); os outros recebem o `404` habitual antes de o corpo ser lido e sem gastar créditos. Nenhuma transação ou ligação à base de dados fica presa durante a chamada externa.
- Geoapify Autocomplete: endereço fixo no código, sem redirecionamentos nem repetições, 2 s para ligar, 4 s no total (corpo incluído), resposta até 64 KiB. Enviado: texto, língua, limite 5, `bias=countrycode:xx` do país de destino (preferência, nunca filtro) e a chave. Nada sobre o utilizador ou a viagem. Sem cache e sem guardar pesquisas ou resultados.
- Um resultado sem coordenadas válidas ou sem atribuição representável é descartado; os outros mantêm-se. Texto descritivo é limpo e cortado de forma determinista (nome 100, morada 300); a atribuição nunca é cortada; um `place_id` que não cabe é omitido, nunca truncado.
- **Atribuição:** mostrar `attribution` com os links junto dos resultados (`Powered by Geoapify`, `© OpenStreetMap contributors` e, quando aplicável, `GeoNames (CC BY 4.0)`). Cada `place.attribution` guarda a fonte desse resultado (por exemplo `GeoNames (CC BY 4.0)`). **A 6.4 e os mapas têm de a mostrar também para locais guardados.**
- **Configuração:** `GEOAPIFY_API_KEY` (só backend). Vazia ou com o antigo valor de exemplo: a aplicação arranca e a pesquisa responde `503`; tudo o resto funciona. Limites em `tripsync.places.*`.

| Limite (pedidos ao fornecedor, 1 crédito cada) | Valor | Resposta |
| --- | --- | --- |
| Por utilizador, por minuto | 30 | `429 place_search_throttled` |
| Por utilizador, em 24 h | 200 | `429 place_search_throttled` |
| Aplicação, em 24 h | 1500 (2500 até à Fase 11.2) | `503 place_search_quota_exhausted` |
| Aplicação, por segundo | 4 | `503 place_search_busy` |
| Em simultâneo | 4 | `503 place_search_busy` |
| Sem chave, erro ou timeout do fornecedor | | `503 place_search_unavailable` |

- `429` e `503` de limites trazem `Retry-After`. Só contam as chamadas realmente iniciadas (falhadas incluídas); recusas e pedidos inválidos não contam.
- "24 h" é uma **janela deslizante**: a Geoapify não documenta quando a quota diária reinicia. O orçamento é registado nos logs aos 50, 80 e 100 % (só números).
- **Contadores em memória, por instância:** reiniciam com o processo e não se coordenam entre instâncias. Não são um limite de gastos garantido. Quem usar a mesma chave noutro lado (por exemplo o spike) consome a mesma quota sem ser contado.
- **Não validado contra o fornecedor real:** nesta fase não houve pedidos reais. Os testes usam um servidor local e valores do spike na forma da documentação; `category`, `city` e `country` e o `Content-Type` são confirmados num teste manual aprovado à parte, na 6.4.
- **Antes de uso comercial** mantêm-se: confirmação escrita da Geoapify sobre guardar resultados e sobre o plano gratuito, e análise de privacidade (o texto pesquisado e o IP do servidor vão para a Geoapify; falta GDPR/DPA e a nota de privacidade).
- **Deploy:** backend antes de um frontend que use a pesquisa. Sem migração.
- **Validação:** backend 2819 offline e 3462 com PostgreSQL 18.1 (0 ignorados). Frontend inalterado.

**6.4 — Pesquisa e seleção de locais na app (concluída; sem mapa)**

- **Teste real (aprovado, 10 de 10 pedidos usados):** através do backend, e uma vez pelo endereço fixo de produção. Confirmados `application/json`, os nomes dos campos, `place_id`, coordenadas, atribuição OpenStreetMap e GeoNames, a preferência de país (sem restringir) e a lista vazia. `category` falta muitas vezes; há resultados com nomes iguais que só a morada distingue; uma pesquisa de morada demorou mais de 3 s (o limite é 4 s).
- **Defeito encontrado pelo teste real e corrigido:** o `HttpClient` do JDK reenvia um GET sozinho quando a ligação fecha antes de responder (um segundo pedido, e possivelmente um crédito, não contado). `jdk.httpclient.redirects.retrylimit=1` é aplicado no `main` (e nos testes pelo `pom.xml`). É global à JVM: a verificação Supabase perde a mesma segunda tentativa silenciosa. **Quem arrancar a aplicação sem passar pelo `main` tem de definir a propriedade.**
- **Formulário:** campo "Search for a place" acima do nome e da morada, na secção "Location" (ver estrutura abaixo); 3 a 100 caracteres, 350 ms de pausa, até 5 resultados em linha, com tipo, cidade e país quando a morada não os diz. Escolher preenche nome, morada e localização; nada mais muda. Atividades manuais continuam sem depender da pesquisa.
- **Pin:** "Map location selected" com "Remove". Mudar o nome mantém; mudar a morada (normalizada) remove, com aviso antes de guardar, e repor a morada recupera; um pin que nunca teve texto sobrevive. `PATCH` omite `place` se nada mudou, envia `null` ao remover e o objeto completo ao substituir (ou ao mudar a morada mantendo-o). Um backend anterior que ignore `place` é detetado pela resposta e dito ("Saved without the map location").
- **Conflitos de versão:** nome, morada e localização são tratados como um grupo. Se só um lado mexeu, vale o desse lado; se ambos, o formulário mostra o que está no servidor e exige "Keep my location" ou "Use their location" antes de guardar. A confirmação de uma gravação incerta compara também a localização.
- **Pesquisa e cache:** chave `['places', userId, tripId, language, query]`, só em memória, esquecida 5 minutos depois de deixar de ser mostrada; nunca é repetida sozinha (sem `retry`, foco, religação ou expiração); o pedido anterior é abortado; só se mostra a resposta ao texto atual. Falhas ficam locais ao campo, com "Search again" quando faz sentido; um `Retry-After` suspende novos pedidos dessa conta, mesmo fechando o diálogo (não sobrevive a recarregar a página). Língua: `en`.
- **Atribuição:** os resultados mostram os links da resposta; o pin no formulário e o fundo do itinerário mostram "Powered by Geoapify", OpenStreetMap e o texto guardado de cada local (com GeoNames quando aplicável), como texto e ligações aprovadas.
- **Limitação de atribuição por resolver antes de uso comercial:** depois de remover o pin, ou de mudar a morada, o nome e a morada que vieram da pesquisa ficam guardados sem registo da origem e portanto sem crédito. Confirmar também que o crédito agrupado no fundo do itinerário é aceite pelo fornecedor.
- **Acessibilidade:** na Web, combobox e listbox, setas, Enter sem submeter, Escape fecha primeiro os resultados; no nativo, lista de botões com alvo mínimo. **Não há declaração de conformidade;** falta leitor de ecrã real, Firefox, Safari e dispositivos.
- **Verificação em browser (Chrome sem interface, API simulada, sem fornecedor real):** 320, 360 e 1280 px sem transbordo, teclado, Escape, mudança de morada, remoção, estados de erro e resposta sem `place`.
- **Deploy:** backend (V10 + 6.3 + a correção do reenvio) antes do frontend.
- **Validação manual (reportada pelo utilizador, 2026-11-27):** todos os testes funcionais da 6.4 passaram com o backend e o Geoapify reais, **antes** do refinamento visual abaixo. O novo layout ainda não foi validado manualmente.
- **Refinamento visual do formulário (só apresentação):** a ordem passa a ser "Activity details" (título, categoria) → "Location" (pesquisa, pin e atribuição, nome, morada) → "Schedule" (quando, data, horas) → "Additional details" (descrição), com títulos e separadores. A pesquisa tem ícone e o placeholder "Search landmarks, restaurants, hotels..." (`TextField` ganhou `left`). O foco do primeiro campo inválido segue a ordem do ecrã. Sem alterações de comportamento, API ou backend.
- **Limitação do layout:** em ecrãs baixos (320×700, 360×740) a categoria ocupa o espaço e a pesquisa só aparece depois de deslizar; em 390×844 e no desktop vê-se logo. Em 320 px o placeholder aparece cortado.
- **Validação:** frontend 87 suites, 2103 testes (2064 + 39 DOM); backend (não alterado nem executado neste refinamento) 2822 offline e 3465 com PostgreSQL 18.1 (0 ignorados). Verificação em Chrome sem interface com API simulada a 320, 360, 390 e 1280 px.
- **Em aberto (dívida técnica e produção):** confirmação escrita do Geoapify (incluindo o crédito agrupado) e revisão de privacidade; origem não registada do nome e da morada depois de perder o pin; a propriedade JVM do reenvio; PostgreSQL 17 por verificar; leitor de ecrã, Firefox, Safari e dispositivos por testar.

**Fecho da 6.4 (aprovada em 2026-11-27)**

- Aprovada funcional e visualmente, incluindo a captura do formulário no desktop. A validação manual funcional foi feita pelo utilizador com o backend e o Geoapify reais. O deslize necessário em ecrãs pequenos e o placeholder cortado foram aceites; o seletor de categoria não muda. **Não houve validação manual nativa nem em telemóveis pequenos.**
- Referência final: frontend 87 suites, 2103 testes (2064 + 39 DOM); backend 2822 offline e 3465 com PostgreSQL 18.1 (0 ignorados).
- **Possível teste instável:** uma falha única em `usernameChange.test.tsx` numa execução completa, não reproduzida. Sem alterações.

**6.5A — Mapa Web interativo (implementada; sem espaço de trabalho final)**

- **Dependência:** `maplibre-gl` **6.19.0** (versão exata, BSD-3). É a testada no spike; está acima da correção do único aviso conhecido (XSS no sanitizador da atribuição, GHSA-jrc7-96c5-q579, corrigido na 6.4.1). A 6.20.0, publicada no próprio dia, reforça essa sanitização: rever na próxima atualização. Sem biblioteca React por cima.
- **Worker:** `scripts/map-worker.js`, chamado pelo `metro.config.js` (arranque e export), copia o worker do pacote instalado para `public/maplibre-gl/maplibre-gl-worker-<versão>.mjs` (ignorado pelo git); `setWorkerUrl` aponta para lá. Servido na raiz do site: um `baseUrl` obrigaria a mudar o URL.
- **Estilo:** OpenFreeMap **Positron**, sem chave nem SLA; `EXPO_PUBLIC_MAP_STYLE_URL` (só https, lido no build) substitui-o. Sem troca automática de fornecedor. A atribuição do estilo ("OpenFreeMap © OpenMapTiles Data from OpenStreetMap") fica sempre escrita dentro do mapa; os créditos dos locais guardados continuam no fundo do itinerário.
- **Arquitetura:** `features/maps/` — `markers.ts` (puro), `types.ts` (contrato), `TripMap.web.tsx` (estados e carregamento), `MapLibreCanvas.tsx` (único ficheiro que conhece o MapLibre), `TripMap.tsx` (nativo: sem mapa, nada do MapLibre é importado). `features/itinerary/ItineraryMap.tsx` é o painel.
- **Carregamento:** o MapLibre é um bloco à parte (cerca de 300 KB comprimidos), pedido só quando há algo para mostrar. **O CSS (cerca de 10 KB comprimidos) fica ligado no `index.html`**: o Metro não o separa.
- **Marcadores:** só coordenadas válidas das atividades já carregadas (sem endpoints novos, nada deduzido do texto). Canceladas ficam fora; concluídas esbatidas; sem data ou fora das datas com contorno tracejado. Numerados 1, 2, 3 pela ordem do itinerário entre as que estão no mapa. Coordenadas idênticas partilham um marcador "×N" com lista para escolher; sem clustering (pontos muito próximos podem sobrepor-se; a lista permite escolher). "Selected day" (omissão) ou "Whole trip" (dias, sem data, fora das datas).
- **Seleção e câmara:** marcador e lista selecionam o mesmo; uma seleção que sai do mapa é esquecida; a câmara só se move até uma seleção fora de vista. Enquadra ao abrir, ao mudar de dia ou âmbito, depois de um mapa vazio e em "Show all places"; guardar um local não reenquadra. Um só local: zoom 15 (também é o máximo automático). Antimeridiano: usa o lado curto. Latitudes além de ±85,05° (Web Mercator) não são desenhadas, são contadas e ficam guardadas como estão.
- **Integração:** botão "Show map" / "Hide map" no itinerário; só existe na Web. Sem mapa enquanto a secção está escondida ou se está noutro ecrã (fica por trás dos diálogos da própria viagem). Fecha ao mudar de conta.
- **Falhas:** sem WebGL 2, mensagem sem nova tentativa; estilo, worker (após 20 s) ou bloco que não chega, mensagem e "Reload map"; um tile ou fonte que falha mantém o mapa com um aviso. Nunca há tentativas automáticas; o itinerário e a lista de locais continuam a funcionar.
- **Gestos e acessibilidade:** Ctrl + roda e dois dedos movem o mapa (a roda e um dedo deslizam a página); sem rotação; marcadores são botões com nome; a lista é a alternativa por teclado. **Sem declaração de conformidade**; falta leitor de ecrã, Firefox, Safari e dispositivos reais.
- **Privacidade:** o fornecedor de tiles recebe os dados normais de rede (IP, agente, origem da app) e pedidos que revelam a zona vista. Sem credenciais, identificadores de conta ou viagem, texto das atividades, localização do dispositivo ou analytics. A revisão de privacidade continua a ser requisito de produção.
- **Validação:** frontend 90 suites, 2175 testes (2110 + 65 DOM). Chrome sem interface, MapLibre e OpenFreeMap reais, API simulada, no servidor de desenvolvimento e no export servido por HTTP. Com a cache do Jest vazia, o primeiro teste de `useToast` e de `confirm` pode passar o limite de 5 s.
- **Em aberto:** os avisos de consola do próprio estilo Positron; validação manual pelo utilizador; e o que já estava em aberto (Geoapify por escrito, revisão de privacidade, origem não registada de nomes e moradas, PostgreSQL 17).
- **Para a 6.6:** divisão no desktop e vista Lista/Mapa no telemóvel, controlo final do âmbito, ligação entre cartões e marcadores, altura e deslize do mapa.

**Fecho da 6.5A (aprovada tecnicamente)**

- O utilizador confirmou visualmente, com dados reais e num browser com largura de telemóvel: mapa real, marcadores numerados, atribuição visível e várias atividades no mapa. **Os restantes passos de QA manual da 6.5A não foram confirmados.**

**6.6 — Espaço de trabalho itinerário e mapa (implementada; aprovada visualmente em 2026-11-28)**

- **Cabeçalho e navegação partilhados:** seta para "My Trips" ao lado do título (substitui a linha de breadcrumb), destino por baixo e menu da viagem à direita, com menos espaço vertical. O cabeçalho e os separadores usam a mesma largura fluida (até 1920 px) em Overview, Itinerary e Members e não mudam de posição ao trocar de secção. O destino aparece nas três (em Overview repete-se no resumo, aceite). Na Web, o espaço da barra de deslize fica sempre reservado.
- **Larguras:** Overview e Members mantêm o máximo de 1120 px, centrados; o itinerário com mapa ocupa a largura fluida (desde a UX.6.1, um espaço de trabalho de 1440 px partilhado com o cabeçalho e os separadores). No nativo, o itinerário mantém os 1120 px.
- **Barra do itinerário:** na vista dividida, a contagem total e "Reload itinerary" ficam à direita na linha dos separadores, sem os deslocar; no estreito da Web, partilham a linha com "List"/"Map"; no nativo têm linha própria.
- **Desktop:** quando a própria secção mede pelo menos **900 px**, itinerário à esquerda (40%, entre 360 e 600 px) e mapa à direita (o resto). Com a barra lateral e o espaço da barra de deslize reservado (15 px no Chrome de teste), isso é uma janela a partir de ~1211 px; onde a barra de deslize não ocupa espaço, ~1196 px. A tira de dias encabeça a coluna do itinerário. O mapa fica `sticky`; a altura segue a janela (360 a 960 px) e o painel, se for mais alto do que a janela, desliza por si.
- **Estreito (Web):** "List" (omissão) ou "Map". Em Map: tira de dias, âmbito, mapa (280 a 520 px), resumo da seleção, "Activities on the map" e "Show all places"; o itinerário completo não se repete. Mudar para Map desliza a página até lá.
- **Nativo:** continua só com a lista (sem opção de mapa nem ação nos cartões); recebe o cabeçalho compacto e a nova tira de dias. Não validado em dispositivo.
- **Navegação horizontal por dias:** todos os dias (até 366, sem virtualização: cerca de 1 s a abrir uma viagem de um ano no Chrome sem interface) num `ScrollView` horizontal, com parte do dia seguinte visível. Deslizar não escolhe; só premir. Em ecrãs largos, setas que apenas deslizam; no telemóvel, sem setas. O dia selecionado é trazido para a vista ao abrir, pelo URL, pelo calendário e quando a tira volta a ser medida; nunca enquanto se percorre.
- **Calendário:** o texto "Jump to a date" deu lugar ao mês e ano do dia selecionado com um botão de ícone (mesmo nome acessível, mesmo calendário e as limitações já registadas). Não há dica visual (tooltip): nenhum componente a suporta.
- **Cartões:** "Show on map" nas atividades que o mapa pode desenhar (não canceladas, coordenadas válidas), com o número do marcador quando está no mapa atual. Fora do âmbito atual, o mapa passa a "Whole trip".
- **Seleção:** partilhada entre lista e mapa, esquecida quando sai do mapa, e ao mudar de conta ou viagem. No desktop, um marcador destaca o cartão e desliza até ele (sem abrir nada nem mover o foco); em "Whole trip", um dia diferente da viagem passa a ser o selecionado; sem data ou fora das datas, o dia não muda. No estreito, o dia não muda: aparece o resumo com "Edit" e "Clear selection". Marcadores partilhados mantêm a lista de escolha.
- **URL:** `view=map` (só no estreito tem efeito), preservado nos diálogos, nas secções da viagem e ao recarregar; sem entradas de histórico (Voltar sai da viagem). **O âmbito do mapa e a seleção são estado local**, perdidos ao recarregar.
- **Ciclo de vida:** o painel do mapa é criado ao ser mostrado pela primeira vez e nunca remontado entre List/Map ou layouts. Escondido, não há instância MapLibre; a câmara é recordada e reposta. Voltar a mostrar cria o mapa de novo (pede o estilo outra vez; depois de uma falha, isso é uma nova tentativa). Noutra secção, o itinerário mantém o dia que tinha.
- **Gestos:** inalterados (roda desliza a página; Ctrl + roda e dois dedos movem o mapa). **Dois dedos e telemóveis reais não foram testados.**
- **Atribuição:** a do mapa mantém-se dentro dele; os créditos dos locais guardados ficam no fundo da secção em ambas as vistas.
- **Aprovação:** o utilizador aprovou visualmente o layout compacto e a estabilidade da navegação, e aceitou os compromissos acima (incluindo, em janelas largas, o cabeçalho à esquerda com o conteúdo de Overview e Members centrado). **Não foi confirmada validação manual funcional, nativa, em dispositivos reais, de gestos, com leitor de ecrã, em Firefox ou Safari.**
- **Limitações:** a 320 px os créditos ocupam duas linhas sobre o mapa; a 1280×720, o aviso de atividades sem local (e, com uma seleção, parte dos botões por baixo do mapa) só aparece depois de deslizar; em janelas estreitas e muito baixas (853×480, 640×360) é preciso deslizar para ver os créditos do mapa; ao passar, já deslizado, para uma secção muito mais curta, a página pode subir; o zoom do browser só foi aproximado com janelas menores; sem declaração de conformidade.
- **Validação automática (referência final):** frontend 92 suites, 2220 testes (2150 no ambiente React Native, 70 DOM na Web); typecheck, lint, formatação e export Web sem erros. Backend inalterado e não executado nesta fase: últimas execuções validadas, 2822 offline e 3465 com PostgreSQL 18.1 (0 ignorados). Chrome sem interface, MapLibre e OpenFreeMap reais, **API simulada**, de 320 a 1920 px. Sem pedidos ao Geoapify.
- **Resultado por resolver no script de browser:** o cenário `failure 360` (falha ao carregar o estilo do mapa, a 360 px, e passagem para "List") devolve `usable:false`: o botão de ações da atividade esperada não foi dado como visível. A recuperação do mapa no mesmo cenário funciona e o cenário a 1280 px devolve `usable:true`. O mesmo resultado surge com o build anterior ao layout compacto. **A causa não está confirmada** (script ou aplicação); investigar e verificar à mão. O script é temporário e não está no repositório.
- **Em aberto:** o `failure 360` acima; validação em dispositivos reais e de gestos; teste possivelmente instável em `usernameChange.test.tsx`; com a cache do Jest vazia, primeiros testes de alguns ficheiros podem exceder 5 s; confirmação escrita do Geoapify, licenças, revisão de privacidade, origem não registada de nomes e moradas depois de perder o pin, PostgreSQL 17.

**6.7A — Arquitetura das capas (aprovada).** Unsplash como fornecedor inicial (orçamento zero, modo Demo), só a chave de acesso (sem Secret Key nem OAuth). Capa opcional por viagem, escolhida só pelo dono e vista por todos os membros; mudar o destino ou transferir a propriedade mantém-na. Pesquisa explícita, pré-preenchida com a cidade e o país. Sem upload de fotografias, sem fotografias de atividades.

**6.7B — Backend das capas (aprovada)**

- **V11** (`add_trip_cover`), aditiva, em `trips`: `cover_provider`, `cover_photo_id`, `cover_image_url`, `cover_photographer_name`, `cover_photographer_url`, `cover_photo_url`, `cover_alt_text` (a única opcional). CHECKs: tudo ou nada (`num_nulls`), só `UNSPLASH`, textos não vazios e prefixos `https://` dos hosts esperados (rede de segurança; a validação é na aplicação). Sem índices, binários nem respostas do fornecedor.
- **Contratos (só o dono):** `POST /trips/{id}/cover/search` `{query (2..100), page (1..5)}` → `{items, page, totalPages}`; `PUT /trips/{id}/cover` `{photoId}` → viagem; `DELETE /trips/{id}/cover` → viagem. Todas as respostas de viagem passam a ter `cover` (nulo ou `{provider, photoId, imageUrl, altText, photographerName, photographerUrl, photoUrl, providerUrl}`). Membro: 403; estranho ou removido: 404; `409 cover_photo_unavailable`, `429 cover_search_throttled`, `503 cover_search_quota_exhausted` / `cover_busy` / `cover_unavailable`. Ler viagens nunca contacta o Unsplash; remover não precisa de chave.
- **Fornecedor:** endereço fixo `api.unsplash.com`, `Authorization: Client-ID`, `Accept-Version: v1`, `orientation=landscape`, `content_filter=high`, 12 por página, 2 s de ligação e 4 s no total, 512 KiB, sem redirecionamentos nem repetições. Só se aceitam URLs HTTPS com o host exato (`images.unsplash.com`, `unsplash.com`; o `download_location` tem de ser `api.unsplash.com/photos/{id}/download`). Do cliente só se aceita o identificador da fotografia.
- **Escolha:** verifica o dono; se já é a capa, responde sem pedidos; reserva 2 pedidos; resolve a fotografia sem transação nem bloqueios; bloqueia a viagem, volta a verificar o dono e a capa, grava; só depois do commit, e só se mudou, envia o evento de download. Escolhas diferentes em simultâneo: ganha a última.
- **Quota (em memória, por instância; não é um teto garantido):** 45 pedidos por hora (as pesquisas param aos 41), 20 por utilizador por hora e 8 por minuto, 2 operações em simultâneo; pedidos reservados e não feitos são devolvidos; `X-Ratelimit-Remaining` baixo é respeitado durante uma hora ou até nova resposta (o Unsplash não documenta quando repõe).
- **Evento de download (limitação aceite só para o protótipo local):** uma única tentativa. Se falhar, a capa fica gravada, a resposta é de sucesso e fica um aviso no log; **o evento perde-se** (sem repetição nem registo para reenvio). Perde-se também se o processo terminar entre o commit e o pedido, ou se o resultado do commit for incerto. Escolher a mesma fotografia de novo não o reenvia.
- **Atribuição (obrigatória na 6.7C):** onde quer que a fotografia apareça (incluindo cartões e resultados), o fotógrafo com ligação ao perfil e o Unsplash, com as ligações já devolvidas pela API (`utm_source=tripsync&utm_medium=referral`). A imagem é mostrada a partir do URL do Unsplash (hotlink), acrescentando parâmetros de tamanho sem retirar os existentes (`ixid`).
- **Credencial:** `UNSPLASH_ACCESS_KEY` só no backend; sem ela a aplicação arranca. Os testes anulam-na.
- **Não confirmado:** nenhuma fonte oficial documenta como identificar fotografias Unsplash+ nem se a API pública as devolve; não há regra de deteção, só a lista de hosts. Os formatos de resposta vêm da documentação: **nenhum pedido real foi feito**; confirmar num teste pequeno, a aprovar, antes de o frontend depender do contrato.
- **Antes de qualquer lançamento público:** política de privacidade publicada (exigida pelos termos da API; o Unsplash vê o IP de quem carrega as imagens); revisão de licenças; confirmação escrita sobre guardar os metadados; entrega fiável do evento de download e tratamento de respostas ambíguas; aprovação "Production" do Unsplash (a Demo tem 50 pedidos por hora).
- **Validação:** backend 2997 offline e 3671 com PostgreSQL 18.1 (0 ignorados), `verify` com o jar; fornecedor simulado e servidor HTTP local; PostgreSQL 17 por verificar. Frontend inalterado e não executado (última referência 2220). Revisões independentes do código e dos testes, com as correções feitas.
- **Deploy:** backend (V11) antes do frontend. Clientes antigos ignoram `cover`. Validar os CHECKs percorre `trips` com a tabela bloqueada.

**6.7C — Interface das capas (implementada; aprovada visualmente em 2026-11-28)**

- **Teste real ao Unsplash (aprovado, 3 de 10 pedidos usados):** pesquisa, detalhe da fotografia e evento de download, pelo backend real, com um relay local que contava e limitava os pedidos, numa base de dados temporária. O contrato assumido na 6.7B confirmou-se, sem alterações no backend: JSON; `urls.raw` em `images.unsplash.com` com `ixid` e `ixlib`; perfis e páginas em `unsplash.com`; `download_location` em `api.unsplash.com/photos/{id}/download?ixid=…`; `x-ratelimit-limit: 50` e `remaining` a descer 49 → 48 → 47 (o evento de download conta). Repetir a escolha não fez pedidos. Um pedido de imagem redimensionada (480×270, 45 KB) confirmou o redimensionamento.
- **Unsplash+ continua por esclarecer:** as respostas não trazem `premium` nem `plus`; trazem `asset_type` e `sponsorship`, que a documentação não descreve. **Não se afirma que as fotografias Unsplash+ são excluídas.** A escolha real foi feita numa fotografia publicada em 2017, antes do lançamento do Unsplash+ (5 de outubro de 2022), sem patrocínio; isto não vale como regra.
- **Contrato no frontend:** `cover` opcional nas viagens (respostas antigas sem o campo continuam válidas). Uma capa com dados em falta, outro fornecedor ou um URL que não seja `https://` no host exato é ignorada: a viagem aparece sem fotografia, e o dono pode escolher outra (não pode removê-la enquanto a app a não reconhecer).
- **My Trips:** a fotografia ocupa a área 16:9 do cartão; sem capa, mantêm-se a cor e a inicial. O crédito fica sobre a capa, fora da ligação do cartão.
- **Overview:** a fotografia substitui o banner de rota (21:9 até 360 px de altura em ecrãs largos, 16:9 no telemóvel); o dono tem "Add cover" / "Change cover". Sem fotografia no cabeçalho partilhado, no itinerário nem em Members.
- **Imagens:** `Image` do React Native, sempre do URL do Unsplash com `w`, `h`, `fit=crop`, `auto=format`, `q=75` (800 ou 1600 px; 400 nos resultados), mantendo `ixid`. A caixa tem a proporção antes de carregar. Se falhar, volta a cor/inicial ou o banner de rota, no mesmo espaço e sem crédito; um endereço novo tenta de novo.
- **Atribuição:** "Photo by NOME on Unsplash" em cartões, Overview e resultados, com as duas ligações devolvidas pelo backend, nunca dentro de outro controlo.
- **Diálogo** (`/trips/{id}/cover`): pesquisa pré-preenchida com cidade e país, só por "Search" ou Enter; até 5 páginas, sem repetidos; escolher é local; "Save cover" envia apenas o identificador. "Remove cover" pede confirmação e não precisa do Unsplash. Sem cache nem persistência dos resultados; mudar de conta ou viagem recomeça.
- **Erros:** `Retry-After` é respeitado em memória: uma pesquisa recusada pára só a pesquisa; uma escolha recusada pára ambas. Depois de uma resposta incerta, a viagem é lida de novo; só há sucesso se tiver a capa pedida; nada é reenviado automaticamente. 403 e "Trip not found" atualizam as caches.
- **Validação:** frontend 96 suites, 2324 testes (2250 no ambiente React Native, 74 DOM); typecheck, lint, formatação (ignorando fins de linha do checkout) e export Web sem erros. Backend inalterado (referência: 2997 offline, 3671 com PostgreSQL 18.1). Browser: Chrome sem interface, **API simulada e imagens desenhadas localmente**, de 320 a 1920 px. Revisões independentes do código e dos testes, com as correções feitas.
- **Aprovação:** o utilizador aprovou visualmente a 6.7C e confirmou resultados satisfatórios na aplicação real: resultados de pesquisa reais do Unsplash, uma capa gravada no Overview e a apresentação de My Trips em formato móvel. O design atual mantém-se, sem mais refinamentos visuais.
- **Sem confirmação manual:** mudar ou remover uma capa, a paginação, os estados de erro e de quota, a falha ao carregar a imagem e a vista de um membro que não é dono.
- **Por validar:** telemóveis reais, leitor de ecrã, Firefox e Safari; nativo (ligações do crédito no cartão de resumo e altura do banner). As imagens dos cartões carregam todas de uma vez (sem lazy loading). Em janelas muito baixas (640×360) o diálogo mostra pouca grelha de cada vez.
- **Bloqueios para lançamento público (inalterados):** política de privacidade publicada, revisão de licenças (incluindo Unsplash+), confirmação escrita sobre guardar metadados, entrega fiável do evento de download e aprovação "Production".

**Referência final da 6.7:** backend 2997 offline e 3671 com PostgreSQL 18.1 (0 ignorados); frontend 96 suites, 2324 testes (2250 no ambiente React Native, 74 DOM na Web).

**6.8 — Integração final e QA da Web (implementada; à espera de aprovação)**

- **Capa ilegível (corrigido):** o dono não conseguia remover uma capa gravada cujos metadados o frontend recusa. A viagem passa a ter `coverUnreadable` (calculado no cliente, nunca lido do servidor), distinto de `cover: null` e do campo ausente (backend antigo). Nada da capa é mostrado nem pedido; a validação de URLs não mudou. O Overview mostra "Change cover" e o diálogo permite substituir ou remover, sem contactar o Unsplash. Uma capa ilegível nunca conta como removida; depois de escolher uma fotografia, se a viagem continuar ilegível, a app diz que não conseguiu confirmar. Sem alterações no backend nem migrações.
- **Limitação:** se a capa gravada ilegível for a própria fotografia escolhida, o backend não escreve nada e a mensagem repete-se; é preciso remover primeiro.
- **`failure 360` (causa confirmada, erro do script):** o script chamava `isVisible()`, que não espera, logo a seguir ao `click()` em "List", antes de a app mudar de vista (rádio e URL ainda em "Map"). Os cartões aparecem 12 a 42 ms depois. O script passou a esperar pelo cartão e devolve `usable:true`; os controlos (estado, menu, edição) foram também acionados com o mapa falhado. Nenhuma alteração na aplicação. Os testes novos no repositório descrevem o comportamento; não corrigem um defeito.
- **Integração:** sem outros defeitos. Testes novos: o mapa segue uma atividade criada e um pin removido pelo formulário; os cartões continuam utilizáveis após List/Map; um mapa falhado, escondido e mostrado de novo faz uma nova tentativa. O restante já estava coberto, incluindo a preservação da capa ao editar a viagem (mesmo mudando o destino) e ao transferir a propriedade (backend).
- **Autorização, isolamento e fornecedores:** revisão independente sem defeitos materiais; nenhuma alteração.
- **Build:** worker do MapLibre regenerado byte a byte igual ao do pacote; export Web de produção; MapLibre em bloco à parte; bundle Android (só JavaScript) sem MapLibre; chaves reais do Unsplash e Geoapify ausentes do bundle Web.
- **Dependências:** `pnpm audit` indica 4 avisos moderados (`glob` GHSA-3g3m-2fjr-6pw4 e `minimatch` GHSA-g3hv-75wg-m249, publicados em 2026-10-30), em ferramentas de testes e build trazidas por dependências transitivas. Sem atualizações nesta fase. As dependências Java não foram analisadas.
- **Browser (Chrome sem interface, API simulada, sem Unsplash nem Geoapify):** 320, 360, 390, 768, 1100 a 1211 (divisão aos 1211), 1280×720, 1280×800 e 1920×1080. Scripts da 6.6 (tiles reais do OpenFreeMap) e da 6.7C repetidos, mais um da 6.8 com estilo de mapa e imagens locais. Scripts temporários, fora do repositório.
- **Validação automática (referência final):** backend 2997 offline e 3671 com PostgreSQL 18.1 (0 ignorados), `verify` com o jar; frontend 96 suites, 2334 testes (2259 no ambiente React Native, 75 DOM na Web); typecheck, lint, formatação (ignorando fins de linha) e export Web sem erros. Mantém-se o aviso do Jest sobre um worker que não termina.
- **Validação manual:** nada da 6.8 foi confirmado pelo utilizador.

**Estado da Fase 6:** o conjunto de funcionalidades Web planeado está implementado. Isto **não** significa que esteja pronto para um lançamento público (secção 15). **Adiado:** 6.5B (mapas nativos Android e iOS).

---

### Fase 7 — Despesas e orçamento (fechada para desenvolvimento; bloqueios de publicação em aberto, secção 15)

O relatório técnico da 6.8 foi aprovado; o fecho manual da Web continua por confirmar pelo utilizador.

**Decisões aprovadas (7.1)**

- Moeda por viagem, **fixa a partir do primeiro registo** (despesa ou liquidação, mesmo apagado). Viagens existentes: EUR.
- 13 moedas: EUR, USD, GBP, CHF, SEK, NOK, DKK, PLN, CZK, CAD, AUD, BRL (2 casas) e JPY (0).
- Um pagador por despesa; divisão **igual** ou por **valores exatos**. Percentagens adiadas.
- Sair ou ser removido com saldo é permitido (avisos na fase de liquidações). Um saldo nunca dá nem mantém acesso.
- Uma despesa existente pode manter, ajustar ou retirar antigos membros que já lá estavam, nunca acrescentar outros.
- Apagar despesas e liquidações é lógico, sem restauro. Apagar a viagem apaga tudo, com confirmação reforçada na UI.
- Gerem uma despesa o criador (se ainda for membro) e o dono atual.
- Liquidações: podem exceder a dívida sugerida (com aviso), sem confirmação do destinatário e sem edição (apagar e registar de novo).
- Idempotência com chave do cliente e impressão do pedido original; `expo-crypto` aprovado em princípio para a UI, depois de confirmada a compatibilidade com o SDK.

**Roteiro revisto**

| Fase | Conteúdo |
| --- | --- |
| 7.1 | Arquitetura e regras (aprovada) |
| 7.2 | Domínio e persistência: V12, dinheiro, divisões, saldos e sugestões (aprovada) |
| 7.3 | Backend: despesas, idempotência, permissões, resumo (saldos, sugestões, categorias), moeda e orçamento (aprovada) |
| 7.4 | UI: separador Expenses, lista, adicionar/editar, saldos, escolha da moeda (aprovada) |
| 7.5 | Liquidações, backend e UI (V13), avisos ao sair, remover e apagar (aprovada) |
| 7.6 | UI de orçamento e estatísticas (aprovada) |
| 7.7 | Fiabilidade financeira (7.7A aprovada), integração, QA e documentação (7.7B aprovada para fecho do desenvolvimento, V14) |

**7.2 — Domínio e persistência**

- **Dinheiro:** inteiros na unidade mínima da moeda (`BIGINT`, `long`, inteiro em JSON no futuro). Cada valor: 1 a 99 999 999 999. O servidor é a autoridade sobre as casas decimais (`TripCurrency`).
- **Limites:** 1000 despesas vivas e 5000 registos (vivos e apagados) por viagem; 500 participantes; 50 quotas por despesa. Para as liquidações (ainda não persistidas) ficam definidos 1000 vivas e 5000 registos. No pior caso os saldos chegam a cerca de 2×10^14, abaixo de 2^53.
- **V12** (`create_expenses`), aditiva:
  - `trips`: `currency` (`NOT NULL`, omissão `EUR`, CHECK das 13), `budget_minor` (opcional, 1 ao máximo), `UNIQUE (id, currency)`.
  - `trip_participants`: `id`, `trip_id`, `user_id` ou `guest_name` (exatamente um), `created_at`; um por conta e viagem.
  - `expenses`: valor, moeda, descrição (100), categoria (`ACCOMMODATION`, `TRANSPORT`, `FOOD_AND_DRINK`, `ACTIVITIES`, `SHOPPING`, `OTHER`), data (pode estar fora da viagem), pagador, método (`EQUAL`, `EXACT`), notas (500), `created_by`, `client_key`, `create_fingerprint`, `version`, datas e `deleted_at`/`deleted_by`.
  - `expense_shares`: despesa, viagem, participante, valor positivo.
  - Ainda sem tabela de liquidações (V13, na 7.5).
- **Participantes duradouros:** identidade financeira própria (UUID), independente de `trip_members`. Não dá acesso. Sair ou ser removido não a apaga; voltar a entrar encontra a mesma. Só um membro atual recebe uma identidade nova. Pagadores e quotas referem participantes; `created_by` e `deleted_by` são contas. Sem preenchimento retroativo.
- **Convidados (futuro):** o modelo já aceita um participante só com nome (nomes podem repetir-se). Não há endpoints nem UI. Ligar um convidado a uma conta não está desenhado: se a conta já tiver participante na viagem, a unicidade recusa, e seria preciso decidir como fundir as identidades.
- **Divisões:** igual: `total / n`, com o resto, uma unidade de cada vez, pela ordem crescente do texto canónico do ID do participante (não `UUID.compareTo`); exige `total ≥ n`. Exata: valores positivos que somam o total, nunca ajustados. Um pagador pode não ter quota.
- **Integridade na base de dados:** referências sempre dentro da viagem (chaves compostas); moeda do registo igual à da viagem, que não muda enquanto houver registos; gatilho **diferido** que exige, no commit, 1 a 50 quotas a somar o valor. O gatilho bloqueia a despesa (`FOR NO KEY UPDATE`) antes de somar, para que duas transações não passem sem se verem, e recusa isolamento acima de READ COMMITTED. `TRUNCATE` de `expense_shares` é recusado. As duas referências a participantes são verificadas no commit (de outro modo a cascata de apagar a viagem falharia).
- **Saldos (cálculo puro):** pago − quotas + liquidações enviadas − recebidas; positivo é a receber; a soma é zero; registos apagados não contam; liquidações não são despesa. Dados incoerentes falham, nunca são corrigidos. **As leituras agregadas futuras têm de vir de uma única fotografia da base de dados** (uma instrução ou transação `REPEATABLE READ` só de leitura).
- **Sugestões:** emparelhamento determinístico do maior devedor com o maior credor (empates pelo ID). Não é garantidamente o menor número de transferências. Derivadas, nunca gravadas; sem pagamentos reais.
- **Persistência (`ExpenseStore`):** criar com quotas, substituir à versão esperada, apagar logicamente, participante de um membro, livro das despesas vivas numa só instrução. Exige a transação do chamador e, nas escritas, o lock da viagem. **Não decide autorização nem elegibilidade** (7.3).
- **Idempotência (preparada):** chave única por viagem e criador, mantida depois de apagar; impressão SHA-256 da forma canónica do pedido original, que as edições não alteram. Forma canónica: texto normalizado, participantes por ordem de ID, valores omitidos na divisão igual, nota ausente diferente de qualquer nota. **Comportamento a implementar na 7.3:** mesma chave e mesmo pedido devolve o registo atual; pedido diferente dá `duplicate_key_mismatch`; um registo apagado nunca é recriado com a mesma chave; a repetição continua a exigir autorização; pedidos simultâneos não duplicam (lock da viagem e chave única).
- **Sem endpoints nem frontend** na 7.2.
- **Decidido para a 7.3:** um endpoint explícito prepara as identidades dos membros atuais antes de usar o formulário.
- **Para a 7.3:** ao mudar a moeda, limpar ou voltar a pedir o orçamento (a base de dados não os liga); `replace` devolve o mesmo para versão antiga, despesa inexistente e moeda diferente, que o serviço tem de distinguir.
- **Validação:** backend 3025 offline e 3760 com PostgreSQL 18.1 (0 ignorados), `verify` com o jar. PostgreSQL 17 por verificar. Frontend não alterado nem executado.
- **Desempenho medido (base temporária):** gravar uma despesa com 50 quotas, cerca de 7 ms no commit; apagar uma viagem no limite (5000 despesas, 250 000 quotas), 3,7 s.
- **Deploy:** V12 é aditiva; criar o índice único bloqueia `trips` brevemente. Instâncias antigas continuam a criar e apagar viagens.

**7.3 — Despesas e saldos no backend (aprovada)**

A 7.2 foi aprovada. Sem migração nova (V1 a V12 inalteradas), sem frontend e sem liquidações. Contratos completos no README, secção "Expenses".

- **Preparar participantes:** `POST /finance/participants/prepare`, qualquer membro, sob o lock da viagem; cria de uma vez as identidades em falta dos membros atuais, mantém as existentes. Ou prepara todos ou nenhum (`409 participant_limit_reached` com `limit` e `unprepared`). Não fixa a moeda, não cria convidados nem membros. Ler (`GET`) nunca cria identidades.
- **Moeda e orçamento:** só o dono, sempre os dois juntos (`budgetMinor` obrigatório, `null` sem orçamento). A moeda muda só sem nenhuma despesa, apagadas incluídas (`409 currency_locked`).
- **Despesas:** qualquer membro cria; altera e apaga o dono atual ou o criador enquanto for membro (`403`). Substituição integral com `version`; sem alterações, nada é escrito. Apagar é lógico, sem versão (ganha à edição).
- **Elegibilidade:** numa despesa nova, só membros atuais. Numa edição, os membros atuais e quem **já estava nessa despesa** (pagador ou quota), que pode mudar de papel, ser ajustado ou sair; depois de sair, não volta se já não for membro.
- **Idempotência:** `clientKey` por viagem e criador, procurada sob o lock antes de qualquer outra verificação da criação: mesmo pedido devolve o registo atual (200), mesmo depois de editado, de saírem participantes ou com o limite cheio; pedido diferente dá `409 duplicate_key_mismatch`; registo apagado dá `404 expense_not_found` e nunca é recriado.
- **Resumo:** derivado, numa transação `REPEATABLE READ` só de leitura (a lista também). As escritas são `READ COMMITTED`.
- **Diferenças face ao relatório da 7.1:** os campos chamam-se `payerParticipantId`, `createdByUserId`, `fromParticipantId`/`toParticipantId`; o resumo traz `budgetRemainingMinor`, `overBudget`, `expenseCount` e `canManageSettings`.
- **Para a UI (7.4):** preparar ao abrir "Add expense" (e na edição quando faltar um participante); guardar a mesma `clientKey` e o mesmo pedido depois de um resultado incerto, sem repetição automática; resolver a criação incerta antes de enviar dados alterados como despesa nova; com `participant_limit_reached`, usar os IDs que o resumo já traz.
- **Para a 7.5:** o bloqueio da moeda e o resumo têm de contar as liquidações; a leitura das liquidações entra na mesma fotografia.
- **Limitações:** a lista devolve até 1000 despesas sem paginação; no limite de 500 participantes não há forma de libertar lugar (participantes nunca são apagados); um nome mudado aparece na leitura seguinte; os limites são verificações da aplicação sob o lock.
- **Validação:** backend 3053 offline e 3820 com PostgreSQL 18.1 (0 ignorados), `verify` com o jar. PostgreSQL 17 por verificar. Frontend não alterado nem executado.
- **Deploy:** backend (V12) antes de uma UI que use estes endpoints.

**7.4 — UI de despesas e saldos na app (aprovada)**

A 7.3 foi aprovada. **D7 confirmada:** um antigo membro que já está numa despesa pode ficar, passar de pagador a quota e vice-versa, ter o valor ajustado ou sair; depois de sair por completo, não volta enquanto for antigo membro. Sem alterações no backend nem migrações.

- **Secção Expenses** (`?section=expenses`, `tab=balances` para os saldos): quarto separador entre Itinerary e Members; em ecrãs estreitos a linha de separadores desliza (44 px de altura e 88 de largura mantidos) e só se mexe quando o separador escolhido não se vê. Resumo (saldo em palavras, total, pago, quota, número, moeda), lista por data na ordem do servidor, menu por `canEdit`/`canDelete`, detalhes a partir da lista, saldos por pessoa e pagamentos sugeridos. Sem registar pagamentos.
- **Diálogos:** `/expenses/new`, `/expenses/{id}`, `/expenses/edit/{id}`, `/currency`.
- **Dinheiro:** texto lido para inteiros sem vírgula flutuante (ponto ou vírgula, sem separadores de milhares, sem arredondar); apresentação com o símbolo da moeda (ver o polimento abaixo); casas decimais do servidor; pré-visualização igual pela ordem do texto do ID. As respostas são validadas por inteiro: um valor mal formado torna a resposta ilegível, nunca zero.
- **Participantes:** preparados ao abrir "Add expense"; na edição só se faltar a identidade de um membro atual. Sem repetição automática. Com o limite de 500 cheio, o formulário diz que há membros que não podem ser escolhidos.
- **Moeda:** o dono escolhe antes da primeira despesa. Com orçamento, mudar a moeda exige limpar ou escrever um novo.
- **Idempotência:** `clientKey` por intenção de criação (`expo-crypto` `~58.0.9`, UUID v4 feito com `getRandomValues`, que também funciona em HTTP simples). Sem resposta clara, a app guarda em memória a chave e o corpo exatos, bloqueia o formulário e só oferece "Send again"; não deixa começar outra despesa nessa viagem. 200 e 201 são sucesso; um registo alterado ou apagado é dito.
- **Edição:** substituição com versão; num conflito, campos não tocados seguem o outro e o grupo valor, pagador, método e quotas nunca é misturado (escolha explícita). Edições, eliminações e moeda sem resposta são confirmadas por leitura.
- **Cache:** resumo e lista numa só entrada por conta e viagem, comparados entre si (se não baterem, é lido outra vez e dito). Sem atualizações otimistas, sem gravar em disco; sai com a viagem, é relida após remoção de membro ou transferência, e é limpa ao mudar de conta.
- **Limitações:** a submissão por confirmar **perde-se ao recarregar a página ou fechar a app**; nesse caso é preciso olhar para a lista antes de voltar a adicionar (não há garantia de "exatamente uma vez" sem esse estado). Não há forma de desistir de uma submissão por confirmar sem a enviar outra vez. A lista não tem paginação nem virtualização (até 1000 despesas, não medido). Os resultados dependem de duas leituras do servidor. O ecrã não se atualiza sozinho com alterações de outros.
- **Validação:** frontend 102 suites, 2467 testes (2390 no ambiente React Native, 77 DOM na Web); typecheck, lint, formatação (ignorando fins de linha) e export Web sem erros. Backend inalterado e não executado (3053 offline, 3820 com PostgreSQL 18.1). Chrome sem interface com **API simulada**, 320 a 1920 px e janelas baixas. Revisões independentes do código e dos testes, com as correções feitas. **Nada disto foi validado manualmente; nativo, Firefox, Safari e leitores de ecrã por validar.**

**Aprovação visual e polimento da 7.4**

A 7.4 foi aprovada tecnicamente. Aprovados visualmente, com capturas da aplicação real: área de despesas, lista, resumo, estrutura dos diálogos e saldos. **Observado pelo utilizador na aplicação real:** a pré-visualização da divisão igual; as despesas guardadas na lista; os valores do resumo corretos para as despesas observadas; saldos e pagamento sugerido corretos. **Não confirmados manualmente:** gravação de uma divisão exata, conflitos, recuperação de uma submissão por confirmar, telemóveis físicos e os restantes cenários.

- **Dinheiro:** `€`, `£`, `US$`, `CA$`, `A$`, `R$`, `¥`, `zł` e `Kč` (estes dois depois do número); CHF, SEK, NOK e DKK ficam com o código, por não terem símbolo próprio. O código ISO continua nas definições, no resumo ("Currency: EUR") e no campo do valor. Tabela própria, sem `Intl`; as casas decimais continuam a vir do servidor.
- **Divisão exata:** caixa, nome e campo de valor na mesma linha, campo de 144 px alinhado à direita; nomes longos passam para a linha seguinte; abaixo de cerca de 312 px úteis o campo fica por baixo do nome. Por baixo da lista: "Assigned X of Y." e o que falta ou está a mais. Divisão igual inalterada.
- **Corrigido na verificação:** um nome muito longo em "Paid by" alargava o diálogo em ecrãs estreitos; as opções passam agora o texto para várias linhas.
- **Validação:** frontend 102 suites, 2470 testes (2392 no ambiente React Native, 78 DOM na Web); typecheck, lint, formatação (ignorando fins de linha) e export Web sem erros; Chrome sem interface com **API simulada**, 2, 8 e 50 participantes, 320 a 1920 px. Sem dependências, migrações nem alterações no backend.

**7.5 — Liquidações (aprovada, técnica e visualmente)**

A 7.4 e o seu polimento foram aprovados tecnicamente. Uma liquidação **regista dinheiro que já mudou de mãos fora do TripSync**: nada é pago, pedido ou confirmado pelo destinatário. Contratos no README, secção "Settlements".

- **V13** (`create_settlements`), aditiva: `id`, viagem, moeda (a da viagem), participantes de origem e destino (da mesma viagem, diferentes), valor (1 a 99 999 999 999), data, nota (200), `created_by`, `client_key`, `create_fingerprint`, `created_at`, `deleted_at`/`deleted_by`. Referências a participantes verificadas no commit; apagar a viagem leva tudo. V1 a V12 inalteradas.
- **Rotas:** `GET`, `POST` e `DELETE /trips/{id}/settlements`. Sem edição nem restauro; apagar é lógico e mantém chave, impressão e histórico.
- **Permissões:** o dono regista entre quaisquer dois; um membro só como pagador ou recebedor. Apagam o dono atual, o criador ativo e o pagador ou recebedor ativo. Antigos membros e estranhos recebem o 404 da viagem.
- **Elegibilidade:** membros atuais; antigos só com saldo diferente de zero, verificado sob o lock da viagem. Valores parciais ou acima do sugerido são aceites; não é preciso haver sugestão. Limites: 1000 vivas, 5000 registos.
- **Idempotência:** `clientKey` e impressão `settlement-v1`; a repetição é resolvida antes das verificações de moeda, permissão, elegibilidade e limite.
- **Saldos:** pago − quotas + enviadas − recebidas; soma zero. O resumo traz `sentMinor`, `receivedMinor` e `settlementCount`, numa só fotografia. Despesa total, quotas, orçamento e categorias não mudam. A moeda fica fixa com qualquer liquidação, mesmo apagada.
- **App:** "Record" nos pagamentos sugeridos permitidos, "Record payment" geral, histórico com detalhes e eliminação; diálogo com pré-visualização dos saldos, aviso de excesso e de possível duplicado. Resumo, despesas e pagamentos numa só entrada de cache, comparados entre si. A recuperação de uma criação incerta é a mesma das despesas, com entradas separadas, só em memória.
- **Avisos:** sair, remover e apagar leem os saldos (no máximo 3 s) e dizem o que fica ou se perde; se não for possível ler, dizem-no. A leitura nunca bloqueia a ação.
- **Revisões independentes** (código e testes): sem defeitos materiais; corrigidos três pontos menores (mensagem de eliminação recusada, resultado da eliminação perdido ao mudar de separador, duas confirmações em paralelo) e os testes que não podiam falhar ou faltavam.
- **Validação:** backend 3065 offline e 3876 com PostgreSQL 18.1 (0 ignorados), `verify` com o jar; frontend 105 suites, 2548 testes (2470 no ambiente React Native, 78 DOM na Web); typecheck, lint, formatação (ignorando fins de linha) e export Web sem erros; Chrome sem interface com **API simulada**. Mostrado depois pelo utilizador na aplicação: uma liquidação completa. PostgreSQL 17 por verificar.
- **Limitações:** a submissão por confirmar perde-se ao recarregar; o histórico não tem paginação; se as duas partes registarem o mesmo pagamento conta duas vezes (há aviso, não impedimento); sem confirmação do destinatário nem registo de atividade; os avisos usam os saldos do momento em que se perguntou, e podem mudar antes da resposta.
- **Deploy:** backend (V13) antes da UI da 7.5.

**7.6 — Orçamento e estatísticas (aprovada)**

A 7.5 foi aprovada técnica e visualmente. Só frontend: sem alterações no backend, na API, na base de dados (V13) nem nas dependências.

- **Orçamento:** opcional, um para a despesa total do grupo, na moeda da viagem; só o dono define, altera e remove (com confirmação), mesmo com a moeda fixa. Diálogo `/trips/{id}/budget`. No resumo: orçamento, barra, percentagem usada e o que resta ou excede (com ícone e texto, não só cor); a barra para nos 100%. Sem orçamento, o dono vê "Set budget" e os membros não veem nada.
- **Definições concorrentes:** o endpoint substitui moeda e orçamento juntos e não tem versão. Os diálogos do orçamento e da moeda voltam a ler antes de gravar e não enviam nada se o que estava no ecrã mudou. **Uma alteração entre essa leitura e a escrita ainda é substituída (ganha a última).**
- **Estatísticas** (`tab=statistics`): despesa por categoria (Everyone, totais do servidor; My share, quotas do próprio somadas da lista, escondidas se os dados não baterem) e por participante (quota atribuída, não o que pagou nem o que deve; antigos membros com quota incluídos). Barras com rótulos, sem biblioteca de gráficos.
- **Coerência:** o resumo é recusado se o que resta não resultar do orçamento e do total; os totais por categoria entram na comparação entre resumo e lista. Registar ou apagar um pagamento não altera orçamento nem estatísticas.
- **Revisões independentes** (código e testes): um defeito menor corrigido (um campo intocado mantinha o orçamento antigo depois de este mudar noutro lado) e testes reforçados onde não podiam falhar ou faltavam.
- **Validação:** frontend 106 suites, 2607 testes (2527 no ambiente React Native, 80 DOM na Web); typecheck, lint e export Web sem erros; formatação sem problemas nos ficheiros alterados (6 ficheiros não alterados falham só por fins de linha CRLF na cópia local). Backend inalterado e não executado (3065 offline, 3876 com PostgreSQL 18.1). Chrome sem interface com **API simulada**, 320 a 1920 px e janelas baixas. **Aprovada visualmente (incluindo o polimento do diálogo do orçamento). Mostrados pelo utilizador na aplicação: os estados do orçamento, as estatísticas e a apresentação em largura de telemóvel; mais nada é dado como validado manualmente. Nativo, Firefox, Safari e leitores de ecrã por validar.**
- **Limitações:** a corrida de definições acima; percentagens arredondadas podem não somar 100%; a escolha Everyone/My share não fica no endereço; sem orçamentos por categoria ou pessoa, previsões nem exportação. A fiabilidade da criação por confirmar (incluindo recarregar e a ordem de pedidos atrasados) continua por rever na 7.7.

**7.7A — Revisão da fiabilidade financeira (aprovada, com emendas)** e **7.7B — Integração e QA (aprovada para fecho do desenvolvimento)**

Contratos, comportamento e medições no README, secção "Expenses".

- **V14** (`creation_cancellations`), aditiva, V1 a V13 inalteradas: lápides de cancelamento por viagem, conta, tipo e `clientKey`, até a viagem ser apagada; no máximo 500 por viagem, conta e tipo. Gatilhos de inserção em `expenses` e `settlements` recusam uma chave cancelada mesmo vinda de uma instância anterior (acrescento ao relatório 7.7A). Uma futura eliminação de contas tem de as abranger.
- **Criações incertas:** `POST .../expenses|settlements/cancellations` responde `RECORDED`, `DELETED` ou `CANCELLED` sob o lock da viagem. A app guarda no dispositivo só a chave e a hora; um reenvio recusado é cancelado antes de ser abandonado; depois de recarregar, "Check what happened", nunca automático. Falhas, limites de pedidos e perda de acesso nunca contam como prova.
- **Definições:** `expected` obrigatório; `409 settings_changed`. Sem leitura prévia na app.
- **Pagamentos semelhantes:** mesmo par e valor, data a ±1 dia; `confirmedSimilarIds` (ausente = vazio) ou `409 similar_settlement`.
- **Desempenho:** dois gargalos medidos e corrigidos: o livro inteiro lido sob o lock em cada pagamento (agora só quando se nomeia um antigo membro) e listas longas montadas numa só tarefa (agora em lotes de 40, linhas memorizadas). Metas cumpridas no PC de desenvolvimento.
- **Validação:** backend 3067 offline e 3898 com PostgreSQL 18.1 (0 ignorados), `verify` com o jar; frontend 109 suites, 2656 testes (2573 React Native, 83 DOM); typecheck, lint e export Web sem erros; 16 verificações em Chrome sem interface contra o backend real numa base temporária, com um emissor de tokens local. Revisões independentes do código (sem defeitos materiais, um menor corrigido) e dos testes (lacunas corrigidas). Cinco testes de Perfil e campos de texto falharam numa execução completa e passaram na seguinte (intermitentes, ficheiros não alterados).
- **Verificação final de segurança (sem alterações ao código de produção):** os gatilhos da V14 não bloqueiam nada por si; a serialização vem do lock da viagem, que as instâncias anteriores também tomam (teste com duas ligações). A elegibilidade de antigos membros continua a ser lida sob o lock. Não há dois pedidos com a mesma chave em curso (lock de mutação), pelo que uma recusa de um primeiro envio não apaga o marcador de outro. Capacidade esgotada: bloqueio de publicação (secção 15, ponto 24). Testes dirigidos: 31 de base de dados e 38 de recuperação no frontend; as suites completas não foram repetidas (só testes acrescentados: 2 no backend, 1 no frontend).
- **Limitações:** ver o README; sem recuperação noutro dispositivo ou com o armazenamento limpo; duas abas a enviar no mesmo instante passam ambas; sem compressão de respostas (lista de despesas até 4,25 MB), paginação nem medição num telemóvel.
- **Deploy:** todas as instâncias do backend com V14 antes da UI 7.7B; a UI antiga deixa de conseguir gravar definições até recarregar.
- **Fecho da Fase 7:** só para desenvolvimento; não é prontidão para publicar. Mantêm-se o bloqueio da capacidade de cancelamentos e os restantes da secção 15. Nada da 7.7B foi validado manualmente.

### Fase 8 — Checklists colaborativas (fechada para desenvolvimento; 8.1 a 8.4 aprovadas)

**8.1 (aprovada):** várias checklists por viagem; qualquer membro faz tudo, exceto apagar uma checklist inteira (dono, ou o criador enquanto for membro); um responsável opcional por item, que tem de ser membro; saída ou remoção desatribui automaticamente; sem datas limite; limites 20 checklists, 100 itens por checklist e 500 por viagem; modelos só na app, sem idempotência na criação.

**Roteiro simplificado**

| Fase | Conteúdo |
| --- | --- |
| 8.2 | Persistência e backend (implementada) |
| 8.3 | UI das checklists e modelos (aprovada) |
| 8.4 | Integração final e QA (aprovada) |

**8.2 — Persistência e backend**

- **V15** (`create_checklists`), aditiva, V1 a V14 inalteradas: `checklists` e `checklist_items`, com chaves compostas dentro da viagem. O responsável referencia `trip_members` com `ON DELETE SET NULL (assignee_id)` (**PostgreSQL 15 ou superior**); um gatilho sobe a versão do item desatribuído, para uma edição antiga não voltar a atribuir quem regressou (acrescento ao relatório 8.1).
- **API:** a lista e as dez escritas propostas; contratos no README, secção "Checklists". Escritas sob o lock da viagem em READ COMMITTED; leitura numa só fotografia. `version` só para conteúdo; conclusão e ordem não a mexem.
- **Acesso:** fachada própria `TripChecklists` (dono e membro), sem alargar `TripParticipation`.
- **Fora de âmbito:** frontend, notificações, checklists privadas, tempo real, datas limite, arrastar e largar, mover itens entre checklists.
- **Dívida técnica:** `created_by` e `completed_by` sem cascade (a futura eliminação de contas tem de os abranger); sem paginação (até 500 itens, não medido); criação repetida após resultado incerto pode duplicar.
- **Validação:** backend 3068 offline e 3937 com PostgreSQL 18.1 (0 ignorados), `verify` com o jar; PostgreSQL 17 por verificar. Frontend não alterado nem executado.
- **Deploy:** backend (V15) antes da UI da 8.3.

**8.3 — UI das checklists e modelos** (só frontend; sem alterações ao backend, migrações ou dependências)

- Secção **Checklists** entre Expenses e Members: progresso total e por lista, cartões em uma coluna (duas a partir de 640 px de secção), criar, renomear, apagar (só com `canDelete`) e ordenar listas e itens por menus, adição rápida com Enter, conclusão com estado ocupado por item, responsável opcional, esconder concluídos sem afetar o progresso, e os modelos Blank, Packing list, Before departure e Travel essentials. Diálogos em rotas próprias.
- Sem atualizações otimistas nem repetição automática; cache `['checklists', userId, 'trip', tripId]`, apagada ao perder o acesso, sair, apagar ou voltar a entrar, e relida após remover um membro ou transferir a propriedade. Resultado incerto: uma leitura e, para criar, um segundo clique explícito. Edição antiga: os campos não mexidos tomam os valores novos.
- Alterações em código partilhado: `TextField` ganhou `hideLabel`; `useProgressive` passou a esquecer as linhas que uma lista filtrada deixou de ter (também afeta as listas de despesas).
- **Revisões independentes** (código, testes, UI/acessibilidade): sem defeitos materiais no código e dois menores corrigidos (montagem em lotes depois de voltar a mostrar os concluídos; mensagem de um item recusado quando a lista enche), confirmados em nova revisão. Testes: lacunas materiais acrescentadas (isolamento com o `QueryProvider` real, ganchos de cache noutras funcionalidades, respostas tardias, não otimismo, resultados incertos, diálogos, 500 itens). UI: aviso de conflito ao renomear passou a ser anunciado (material) e cinco menores corrigidos.
- **Validação:** frontend 114 suites, 2787 testes (2696 React Native, 91 DOM); typecheck, lint e export Web sem erros; Chrome sem interface contra o backend real numa base temporária: 49 verificações de fluxos, 6 de larguras e 6 execuções com 499 itens. Backend não alterado nem executado. Sem validação manual, em telemóvel ou com leitor de ecrã.
- **Desempenho (para a 8.4):** com o CPU 4x mais lento, 499 itens demoram 2,3 a 2,9 s a montar e há tarefas até cerca de 220 ms (montagem, abrir menu, esconder concluídos): a secção volta a desenhar todos os cartões em cada mudança de menu ou de estado ocupado. Sem virtualização.
- **Limitações:** repetir uma criação incerta pode duplicar (o aviso não sobrevive a fechar o diálogo ou recarregar); "esconder concluídos" e texto por enviar não sobrevivem a recarregar; atribuir só no diálogo do item; alterações de outros só ao voltar à secção (após 30 s) ou com Refresh; nomes de responsável muito longos são cortados a duas linhas no ecrã; os diálogos de escolha de membro mostram até 50 botões; numa troca direta de conta, sem terminar sessão, o harness de testes sai do endereço atual ao passar pela verificação do nome de utilizador (código não alterado; não verificado no browser).

**8.4 — Integração final e QA** (só frontend; sem alterações ao backend, migrações, dependências, commits nem ramos)

- **Refinamentos visuais:** os três diálogos (novo, renomear, item) passaram a cobrir a barra de baixo no telemóvel, como o diálogo do orçamento (`useCoverTabBar`; em ecrãs largos a barra lateral fica). Pré-visualização do modelo: painel compacto, só de leitura, com "Included items (N)" e os itens em linhas com marcador (duas colunas quando cabem). Estado vazio com ícone de checklist e ação "Create your first checklist" (o botão "New checklist" do cabeçalho mantém-se; nomes distintos, para não haver dois botões iguais). `ModalSheet` ganhou `compactHeader` (menos 12 px entre o título e o primeiro campo), usado só nos três diálogos. Cartões, grelha, adição rápida, barras, chips e menus ficaram como estavam.
- **Desempenho:** `ChecklistCard` em `memo`, com ações estáveis (que chamam sempre a versão mais recente), menu e estados ocupados só para o cartão a que dizem respeito, `assigneeName` estável e `rowLimit` limitado ao número de linhas do cartão. Medição com 499 itens no Chrome, CPU 4x mais lento, mesma máquina e sessão, sem e com `memo` (5x100 e 20x25): abrir um menu 412 e 411 ms → 344 e 319 ms (tarefa mais longa 165 e 194 → 92 e 111 ms); marcar 351 e 467 → 310 e 304 ms; montagem 2,16 e 2,88 s → 2,05 e 2,13 s. Numa repetição final os números com `memo` ficaram mais perto dos de antes (menu 378 e 410 ms, tarefas 153 e 142 ms; montagem 2,2 e 2,6 s; esconder concluídos 290 e 405 ms, tarefa até 214 ms): **o ganho é modesto e do tamanho da variação entre execuções**. Sem CPU lento, 499 itens montam em 0,35 a 0,45 s, sem tarefas longas. Sem virtualização: as medições não a justificam.
- **Lacunas de testes da 8.3 fechadas (12 testes novos):** respostas a diálogos já desmontados (criar com sucesso vai para a cache; resposta perdida ao criar, renomear e editar um item aparece como aviso; recusa ao renomear); mover um item enquanto as linhas ainda são montadas em lotes (500 itens: envia os 100 ids da lista e mantém a ordem até ao fim); leitura mais antiga a chegar durante a recuperação depois de uma falha (não cobre uma lista mais nova; confirmado por mutação do código); regressões do `useProgressive` partilhado tal como o usam as despesas (sair do separador, nova despesa) e os pagamentos (descer e voltar a subir); cache das checklists depois de remover um membro ou transferir a propriedade (também após recusa, porque o estado fica incerto, e a cancelar uma leitura em curso); estado vazio com ação.
- **Revisão independente** (código, só da alteração de memoização): sem defeitos materiais. Sem revisão separada de testes ou de UI (alterações pequenas).
- **Acessibilidade e integração (Chrome, 17 verificações):** com o diálogo aberto a barra de baixo desaparece no telemóvel (68 px depois de fechar), Tab fica dentro do diálogo, Escape fecha, a pré-visualização não tem elementos interativos (8 itens na lista "Items of Packing list"), o diálogo toca no fundo no telemóvel e fica centrado no computador. 49 verificações de fluxos contra o backend real (base temporária, emissor de tokens local), sem erros na página. Sem leitor de ecrã.
- **Validação:** frontend 114 suites, 2799 testes (num só ciclo completo; o ficheiro da secção foi depois ajustado para o lint e as suites de checklists, membros e `useProgressive` voltaram a passar: 13 suites, 359 testes); typecheck, lint e export Web sem erros; `prettier --check` só falha nos mesmos 6 ficheiros não alterados (diferença de fins de linha). Backend não alterado nem executado.
- **Observações visuais reais (capturas em `D:\tmp\tripsync-phase-8.4-screenshots`):** no telemóvel (390 px) o diálogo toca no fundo e a barra de baixo desaparece; a pré-visualização do modelo "Packing list" mostra 8 itens num painel claro e cabe sem rolar o corpo; o estado vazio mostra o ícone, o texto e um botão. Distância do título ao campo no diálogo do item: 46 px (inclui a etiqueta do campo). Nada visto num telemóvel real.
- **Limitações que se mantêm:** as da 8.3 (incluindo repetir uma criação incerta, que pode duplicar, "esconder concluídos" e texto por enviar que não sobrevivem a recarregar, sem tempo real); 499 itens com CPU 4x mais lento continuam a demorar cerca de 2 a 2,6 s a montar e esconder concluídos 0,3 a 0,4 s, com tarefas até 214 ms (sem medição num telemóvel real); nenhuma validação manual nem com leitor de ecrã; os testes do `useProgressive` partilhado são ao nível do gancho com os padrões de uso das duas listas, não a lista completa no ecrã.
- **Bloqueios para publicação:** inalterados (secção 15, incluindo a capacidade de cancelamentos). A 8.4 não é prontidão para publicar.
- **Fecho da Fase 8:** aprovada, visual e tecnicamente, só para desenvolvimento; não é prontidão para publicar. Não se acrescenta validação manual nem nativa: continuam por fazer o telemóvel real, o leitor de ecrã e as medições em dispositivo.

---

### Fase 9 — Reservas e marcações (fechada para desenvolvimento; 9.1 a 9.4 aprovadas; bloqueios de publicação em aberto, secção 15)

**9.1 (aprovada, com emendas):** uma só tabela `bookings`; categorias FLIGHT, ACCOMMODATION, TRAIN, BUS, CAR_RENTAL, RESTAURANT, ACTIVITY, OTHER; estados PLANNED, BOOKED, CANCELLED. Várias reservas podem apontar para a mesma despesa (sem unicidade); cada reserva aponta para no máximo uma. Reservas nunca entram nos totais financeiros. Fusos IANA opcionais em todas as categorias. Anexos, integrações externas, importação de email, OCR, preços em direto e tempo real ficam adiados. Roteiro: 9.2 persistência e backend; 9.3 UI das reservas; 9.4 integração final e QA.

**9.2 — Persistência e backend** (só backend; sem frontend, dependências, commits nem ramos)

- **V16** (`create_bookings`), aditiva, V1 a V15 inalteradas: tabela `bookings` com FK composta `(trip_id, activity_id)` `ON DELETE SET NULL (activity_id)` (PostgreSQL 15 ou superior) e um gatilho que sobe a versão da reserva desligada, para uma edição antiga não voltar a ligar; FK composta `(trip_id, expense_id)` sem cascade; CHECKs de texto não vazio, enums, URL `https` e versão. Acrescenta `UNIQUE (trip_id, id)` em `activities` (ACCESS EXCLUSIVE enquanto o índice é construído; `expenses` já o tinha).
- **API** (`/api/v1/trips/{tripId}/bookings`; contratos no README, secção "Bookings"): lista, criar, alterar (PATCH com `version`) e apagar. Acesso pela fachada `TripBookings` (sem alargar `TripParticipation`). Escritas sob o lock da viagem; leitura numa só fotografia, no máximo 4 consultas.
- **Regras:** só título e categoria obrigatórios; hora exige data, fuso exige hora, fim exige início; limite de 200 reservas por viagem (exato sob o lock); `origin`/`destination` só em FLIGHT, TRAIN, BUS e CAR_RENTAL (recusados nas outras, nunca ignorados nem limpos em silêncio, também numa mudança de categoria); recusa de hora inexistente (salto de horário de verão) e de hora ambígua (sem desvio guardado); instantes comparados só quando ambos os extremos têm data, hora e fuso (uma chegada local anterior à partida é válida se os instantes estiverem ordenados); `durationMinutes` só nesse caso. URL: `https`, ASCII visível, sem credenciais, sem IP, `localhost` nem anfitrião de uma só etiqueta; nunca é obtido.
- **Ligações:** atividade e despesa têm de ser da mesma viagem (422). Uma despesa apagada (soft delete) deixa de ser ligação viva: `expense` null e `expenseDeleted` true, a ligação mantém-se até `PATCH {expenseId: null}`; ligar uma despesa apagada é recusado. Sem dinheiro nas respostas.
- **Privacidade:** `confirmationRef`, `url`, `notes` e `provider` são dados partilhados potencialmente sensíveis; fora de registos, mensagens de erro, corpos de problema (os erros de validação não repetem o valor) e `toString`. Sem análise de uso.
- **Revisões independentes** (código e testes): sem defeitos críticos nem graves no código. Testes: corrigidas lacunas materiais (isolamento financeiro comportamental, versão exata ao desligar, 401 sem token, barreira de espera por bloqueio, asserções vazias, gatilho). V16 ganhou CHECKs de texto não vazio em `origin`, `destination`, `location_name` e `address`.
- **Validação:** 156 testes de reservas; backend 3156 offline e 4094 com PostgreSQL 18.1 (0 ignorados, base temporária), `verify` com o jar (não arrancado). Frontend não alterado nem executado. PostgreSQL 15 a 17 por verificar.
- **Desvios face às checklists:** a validação devolve 422 `validation_failed` (as checklists usam 400); um PATCH só com `version` é válido e não altera nada; o 409 `booking_changed` traz `current`.
- **Limitações e dívida:** `created_by` sem cascade (a futura eliminação de contas tem de o abranger); sem idempotência na criação (repetir um resultado incerto pode duplicar); sem paginação (máximo 200); propriedades desconhecidas são ignoradas; a hora ambígua é recusada, por isso não se pode escolher a hora repetida numa noite de recuo; uma reserva antiga que passe a inválida (alteração do tzdata) dá 422 num PATCH até se corrigir o extremo; com `org.hibernate.orm.core` forçado a DEBUG o estado das entidades (incluindo reservas) seria impresso, como em todas as entidades; resumos de atividade e despesa por SQL nativo; sem validação manual.
- **Deploy:** backend (V16) antes da UI da 9.3. **Bloqueios para publicação:** inalterados (secção 15).

**9.3 — UI das reservas** (só frontend; sem alterações ao backend, dependências, commits nem ramos)

- **Secção Bookings** (`?section=bookings`) logo a seguir ao Itinerary: cartões agrupados por data de início (sem data no fim), uma coluna e duas a partir de 640 px de secção; filtros por categoria com contagens e por estado (cliente, máximo 200); estados vazios distintos (secção vazia e filtro sem resultados). Cartões de transporte com origem → destino e partida/chegada; alojamento com check-in, check-out e noites (só das datas; texto acessível "noites entre as datas de check-in e check-out"); estado Planned/Booked/Cancelled (cancelada atenuada). Duração só quando o servidor envia `durationMinutes`; nunca se inferem fusos, aeroportos nem escalas.
- **Diálogos** em rotas próprias (`/bookings/new`, `/bookings/{id}`), a cobrir a barra de baixo no telemóvel. Campos adaptados à categoria; origem/destino só nas quatro categorias de transporte; ao mudar de categoria o formulário avisa e exige limpar explicitamente (nunca se perde dados em silêncio). Aviso de que os dados são partilhados com os membros. Copiar a referência (só Web); ligação externa só se for `https` válido (mostra o anfitrião, `noopener`). Apagar só com `canDelete`.
- **Ligações:** atividades e despesas existentes (só títulos); várias reservas na mesma despesa; despesa apagada mostra aviso com "Unlink" explícito; 422 `activity_not_found`, `expense_not_found` e `expense_deleted` aparecem no campo certo e as listas são relidas.
- **Correção:** PATCH só com os campos alterados e `version` (sem alterações, sem pedido); 422 por campo; 409 `booking_changed` mantém o que foi escrito e toma os campos não mexidos do `current`; criação incerta: uma leitura e segundo clique explícito ("Create anyway") (a 9.3 tratava como criada uma reserva igual vista na releitura; retirado na 9.4); sem atualizações otimistas nem repetições automáticas. Cache `['bookings', userId, 'trip', tripId]` em memória, apagada ao perder o acesso, sair, apagar, voltar a entrar ou mudar de conta e relida após remover membro ou transferir propriedade; alterações a atividades e despesas (incluindo criar despesa) marcam-na como desatualizada. Nada das reservas entra em finanças.
- **Privacidade:** referência, URL e notas fora de registos, chaves de cache, rotas e nomes acessíveis.
- **Revisões independentes** (código e testes): um defeito material no código (422 de ligações sem mapa nem campo) e lacunas materiais nos testes (resposta tardia, isolamento financeiro, invalidação, criação incerta, 409 inválido), corrigidos; a sugestão de retirar as noites foi recusada (faz parte do pedido) e o texto acessível passou a dizer noites entre datas.
- **Validação:** frontend 118 suites, 3050 testes (251 de reservas); typecheck, lint e export Web sem erros; `prettier --check` só falha nos mesmos 5 ficheiros já falhados antes. Chrome sem interface contra o jar empacotado (V16) numa base temporária: 103 verificações (8 categorias, fusos, permissões, conflitos, ligações, isolamento financeiro, troca de conta) a 320, 390, 768, 1024 e 1440 px; capturas em `D:\tmp\tripsync-phase-9.3-screenshots`, relatório em `D:\tmp\tripsync-phase-9.3-report.md`. Backend não alterado (3156 offline e 4094 com PostgreSQL como na 9.2). Sem validação manual, em telemóvel ou com leitor de ecrã.
- **Limitações:** copiar só na Web (sem dependência de área de transferência); sem botão de apagar dentro do diálogo (só no menu do cartão); criação incerta não deteta duplicados; o seletor de despesas usa a leitura financeira e guarda só títulos; alterações de outros só ao voltar à secção (30 s) ou com Refresh; um 401 numa escrita é renovado e reenviado uma vez pelo cliente partilhado (comportamento já existente). Mantêm-se as da 9.2 e todos os bloqueios da secção 15.

**9.4 — Integração final e QA** (aprovada técnica e visualmente para fecho de desenvolvimento; não é aprovação para publicação) (só frontend; sem alterações ao backend, redesenho, dependências, commits nem ramos)

- **Aprovação visual:** a 9.3 no desktop e o acabamento no telemóvel a 320 e 390 px (abaixo de 768 px: filtros de categoria numa linha deslizante, estado num seletor compacto, "New booking" com contorno, aviso de despesa apagada compacto). Desktop igual ao da 9.3 ao píxel (8 capturas).
- **Criação sem resposta:** nunca é tida como confirmada, mesmo que a releitura mostre uma reserva igual (pode ser de outro membro); o aviso mantém-se se a segunda tentativa for recusada. Sem tombstones nem idempotência.
- **Defeitos corrigidos:** (1) se a releitura após uma escrita sem resposta também falhasse, a lista antiga continuava a contar como atual (podia levar a um duplicado); (2) `ChipGroup`: uma medição atrasada do react-native-web voltava a deslizar para a opção anterior; (3) no seletor de ligações, as setas escolhiam e fechavam a lista; (4) foco perdido na Web após apagar, desligar despesa, escolher data no calendário e guardar uma reserva que muda de dia; (5) validação falhada não levava o foco ao campo; (6) texto longo sem espaços (fornecedor, anfitrião do link, ligações) podia ser cortado no cartão.
- **Teste intermitente (`MenuList`):** o primeiro teste pagava o carregamento tardio do `Modal` do React Native (4,9 s com cache fria, limite 5 s); passa a carregar fora do teste (54 ms). Limite e asserções inalterados.
- **Revisões independentes** (código; testes; privacidade; acessibilidade) e uma segunda passagem de acessibilidade às correções: sem defeitos materiais de privacidade; os de código e acessibilidade foram corrigidos; lacunas de testes cobertas (ecrã largo e estreito, ações sem resposta, um pedido de cada vez, reserva apagada por outro).
- **Validação:** frontend 120 suites, 3066 testes, duas execuções completas sem falhas; typecheck, lint e export Web sem erros; `prettier --check` só falha nos mesmos 5 ficheiros. Chrome sem interface contra o jar existente (V16) numa base temporária: 103 fluxos, 28 de integração e privacidade, 31 de telemóvel, 12 de teclado, 19 de ecrãs partilhados (Itinerary, Expenses, Checklists e Members iguais ao píxel, 14 capturas). Backend não alterado nem reexecutado (base: 3156 offline, 4094 com PostgreSQL).
- **Desempenho (200 reservas, Chrome sem interface neste PC, uma amostra por configuração; filtros com mediana de 3):** a 1x, abrir a secção ~1,1 s, filtrar 22 a 32 ms, voltar às 200 155 ms (realista) e ~350 ms (pior caso), abrir edição ~360 ms, tecla ~10 ms. A 4x: abrir 2,8 a 3,9 s, voltar às 200 1,1 s (realista) e 2,3 s (pior caso), edição ~730 ms, tecla 52 a 63 ms; deslocamento a 60 fps (mediana). Sem otimização: o custo restante é montar 200 cartões e só a virtualização (mudança estrutural) o resolve.
- **Limitações:** o acima com CPU lenta; com 200 reservas "New booking" fica desativado; criar continua sem idempotência; num seletor, depois de andar com as setas fecha-se com o botão "Hide"; quando se perde o acesso com um diálogo aberto, a página atrás (esbatida e inativa) mostra a última lista até se sair; a navegação Web mantém o ecrã anterior montado, inerte e tapado, em memória; foco após apagar ou mover vai para Refresh; sem fixar o autopreenchimento nos campos de referência, link e notas; um último rótulo hexadecimal (`0x1`) contorna a recusa de endereços IP no URL (frontend e backend); resultados de escritas ficam na cache de mutações em memória alguns minutos. Sem validação manual, em telemóvel, nativa ou com leitor de ecrã.
- **Bloqueios para publicação:** os anteriores mantêm-se; o fecho regista também os pontos 25 a 28 da secção 15.

---

### Fase 10 — Colaboração em tempo real (fechada para desenvolvimento; 10.1 a 10.4 aprovadas; bloqueios de publicação em aberto, secção 15)

**10.1 (aprovada, só arquitetura):** Server-Sent Events lido com `fetch` (não `EventSource`, para o token ir no cabeçalho), um fluxo por viagem visível; entrega em memória numa só instância, sem migração; os detalhes da viagem continuam "último a gravar ganha". REST é a fonte de verdade: os eventos só dizem que áreas reler. Sem números de sequência nem repetição de eventos; o cliente relê tudo a cada `ready`. Fora da Fase 10: chat, presença, notificações push, CRDT e edição colaborativa de texto.

**10.2 — Infraestrutura no backend** (só backend; sem frontend, dependências, migrações, commits nem ramos)

- **Protocolo** (`GET /api/v1/trips/{tripId}/events`, só membros; contrato no README, secção "Real-time events"): `ready`, `change` com nomes de áreas (`trip`, `members`, `itinerary`, `finance`, `bookings`, `checklists`), `closed` com o motivo e um comentário `:hb` como batimento. Nunca há campos, ids, tokens nem valores. Token só no cabeçalho `Authorization`; 404 igual para não membro e viagem inexistente; `HEAD` recusado (405).
- **Eventos** só depois do commit e só quando algo muda; nada em rollback, repetições idempotentes ou escritas sem efeito. Cobertura: viagem (também `itinerary` se mudam as datas) e capa; membros, convites e transferência de propriedade; atividades (editar ou apagar também `bookings`); reservas; checklists; despesas (criar: `finance`; editar e apagar: também `bookings`), pagamentos e definições financeiras. Sair ou ser removido fecha os fluxos dessa conta; apagar a viagem fecha todos.
- **Autorização:** o fluxo é registado antes da última verificação de membro; antes de cada entrega relê-se na base de dados quem é membro (uma consulta por viagem alterada, nenhuma para fluxos parados); o fluxo termina no mais cedo entre o `exp` do token e a duração máxima.
- **Limites** (`tripsync.realtime.*`): 200 ligações por instância, 5 por conta, batimento 20 s, duração máxima 30 min, `Retry-After` 30 s, espera no encerramento 5 s. 429 `realtime_limit_reached` e 503 `realtime_unavailable`. Escritas em threads próprias, no máximo uma por fluxo; o pendente de um fluxo é só o conjunto de áreas. Se a entrega falhar, os fluxos afetados são fechados (`resync`) quando possível.
- **Revisões independentes** (código e segurança; testes): sem defeitos críticos nem graves. Corrigidos: `HEAD` ocupava um lugar; um lugar podia ser libertado com a escrita ainda em curso; um `complete()` sob o lock; um evento `bookings` a mais ao criar despesa; lacunas de testes. Aceite e registado: mudanças de nome e username não geram eventos.
- **Validação:** backend 3197 offline (base 3156) e 4153 com PostgreSQL 18 (base 4094), 0 falhas e 0 ignorados, numa base temporária; `verify` com o jar (não arrancado). 59 testes novos, incluindo HTTP real em fluxo, corridas de subscrição com remoção e eliminação, e um cliente que deixa de ler; os 59 de tempo real passaram em cinco execuções seguidas. Frontend não alterado nem executado. V16 inalterada. Não validado no Render, atrás de proxy, com clientes browser ou nativos, nem sob carga.
- **Limitações:** uma só instância; melhor esforço (sem garantia de entrega nem repetição); o servidor não sabe de um fim de sessão (o fluxo dura até ao `exp` ou 30 min); alterações feitas diretamente na base de dados, de perfil ou username, a lista de viagens e os convites recebidos não são anunciados; um cliente que deixa de ler é fechado quando a escrita bloqueada expira (tempo limite do conector Tomcat, 60 s por omissão); sem métricas. O cliente chegou na 10.3.
- **Deploy e bloqueios:** ver secção 15, pontos 29 e 30.

**10.3 — Integração no frontend** (só frontend e documentação; sem dependências, alterações ao backend, migrações, commits nem ramos)

- **Fluxo:** um por viagem, só com uma página dessa viagem em primeiro plano e a app ou o separador visíveis; `fetch` do browser na Web, `expo/fetch` em nativo; token só no cabeçalho `Authorization`, com uma renovação num 401 e nunca com o token de outra conta. Sem o limite de tempo dos pedidos JSON; é dado como morto após 60 s de silêncio. Fecha ao sair da conta, ao trocar de conta, ao navegar para fora, em segundo plano e enquanto a app está a sair da viagem ou a apagá-la.
- **Religação:** espera entre 1–2 s, a duplicar até 15–30 s, com variação aleatória; respeita `Retry-After`; um fecho intencional de um fluxo que funcionou (`token_expired`, `lifetime`, `resync`) religa em menos de 1 s sem aviso. Relê tudo a cada `ready`.
- **Cache:** as áreas são acumuladas durante 500 ms (no máximo 2 s); dinheiro relido no máximo a cada 5 s; uma leitura de cada área de cada vez; cancela a leitura em curso antes de invalidar; áreas com uma escrita desta app em curso esperam; o que não está no ecrã só fica marcado como antigo. `finance-prepare`, submissões por confirmar e os seus marcadores nunca são tocados.
- **Perda de acesso** (`access_ended`, `trip_deleted`, ou 404 confirmado por `GET` da viagem): o fluxo para, as páginas e diálogos da viagem são substituídos por "Trip not found", as perguntas de confirmação abertas fecham-se (sem executar) e a cache da viagem é removida, incluindo escritas concluídas; os marcadores financeiros ficam. Uma falha de ligação nunca conta como perda de acesso.
- **Formulários abertos:** atividade, reserva, item e nome de checklist, orçamento e moeda já não adotam sozinhos o que outra pessoa gravou: avisam e só mudam com "Show changes" / "Show current values" ou depois de uma recusa. O texto escrito mantém-se. Os detalhes da viagem continuam "último a gravar ganha".
- **Interface:** nada enquanto funciona; "Reconnecting live updates..." após cerca de 5 s; após três falhas "Live updates are paused..." com **Refresh** e releitura a cada 45 s. Com recusas imediatas o estado "paused" chega antes dos 5 s e o primeiro aviso não aparece.
- **Revisões independentes** (ciclo de vida e segurança; cache, concorrência e segurança financeira; testes): sem falhas de isolamento, de tokens ou de escritas automáticas. Um defeito material confirmado e corrigido (um pedido de "seguir a versão nova" podia ficar pendente após uma gravação que não alterou nada e adotar mais tarde, sem perguntar, a alteração de outra pessoa), re-revisto e aprovado. Corrigidos também: sem variação na primeira religação; leitura de confirmação do 404 não cancelável; leitura de membros sobre uma escrita iniciada entretanto; perguntas de confirmação abertas após a perda de acesso; lacunas de testes.
- **Validação:** frontend 127 suítes e 3223 testes (base 120 e 3066), 0 falhas; typecheck, lint e exportação Web de produção; Prettier assinala os 5 ficheiros de antes. Chrome sem interface com a exportação e o jar real, duas contas, base temporária: da escrita de outra conta ao ecrã cerca de 550 ms (dinheiro até 5 s); 30 atividades em rajada, 1 releitura; 40 em 10 s, 5; 20 despesas em 5,5 s, 2 releituras de cada recurso financeiro; nenhum pedido parado nem depois de sair; interrupção de rede, ligação silenciosa, reinício do backend, expiração do token, vários separadores, remoção e eliminação. Backend não alterado nem reexecutado (3197 e 4153 da 10.2); V16 inalterada. Sem telemóvel, nativo, leitor de ecrã, proxy, Render nem carga.
- **Limitações:** ver secção 15, pontos 29 a 34.
- **Mudado na 10.4:** o fecho em segundo plano tem 10 s de tolerância e as contagens de religação já não recomeçam; ver abaixo.

**10.4 — Integração final e QA** (sem dependências, migrações, commits nem ramos; backend alterado só no limite de ligações)

- **Avisos:** "Reconnecting live updates..." é discreto, com ícone; "Live updates are paused..." é um só aviso compacto com **Refresh** dentro. Os conflitos usam o mesmo aviso compacto com **Show changes** / **Show current values**. Quando algo que se está a editar é apagado, a mensagem é igual em atividade, reserva, item, checklist e despesa: não é possível gravar e o texto fica para copiar (na despesa o formulário já não é substituído por "Expense not found").
- **Ligações:** num separador escondido ou app em segundo plano o fluxo só fecha ao fim de 10 s (as releituras esperam entretanto); a contagem de falhas, o `Retry-After` e o backoff passam a ser da conta e sobrevivem a foco, visibilidade e troca de viagem. No backend, um pedido de fluxo de uma conta perto do limite envia um batimento aos fluxos dessa conta e outro 1 s depois, para dar pelos que já fecharam; nada é expulso por idade e os limites não mudaram (200, 5 por conta, batimento 20 s).
- **Acesso perdido:** os avisos temporários e as perguntas de confirmação dessa viagem são retirados (os de outras viagens e os da própria app ficam); uma resposta atrasada já não repõe conteúdo nem mostra avisos. Os marcadores financeiros ficam.
- **Pagamento semelhante:** se aparecer sozinho, "Record payment" fica inativo até se carregar em "It is a second payment" e só depois "Record anyway". O aviso e esse botão ficam junto aos botões (em janelas com menos de 560 px de altura, no corpo, com uma linha junto aos botões). Os dois botões ignoram pressões durante 800 ms depois de aparecerem ou mudarem.
- **Leituras:** ao abrir uma viagem cada secção é lida uma vez; se o `ready` chegar depois da primeira leitura, há uma segunda, mantida de propósito (uma leitura anterior à subscrição pode não ter a alteração).
- **Revisões independentes** (backend; ciclo de vida e segurança financeira; testes; re-revisões): um defeito material corrigido ("Send again" aceitava sem perguntar um pagamento semelhante entretanto chegado) e lacunas de testes fechadas. A revisão visual encontrou outro, introduzido nesta fase (aviso do pagamento semelhante fora do ecrã); a primeira correção foi recusada na re-revisão por permitir confirmar sem ler com um clique duplo, e a segunda aprovada.
- **Validação:** backend 3200 testes offline e 4156 com PostgreSQL 18, 0 falhas e 0 ignorados, `verify` com o jar; frontend 127 suítes e 3244 testes; typecheck, lint e exportação Web; Prettier assinala os 5 ficheiros de antes. Chrome sem interface com a exportação e o jar real, duas contas, base temporária: 98 de 98 verificações. V16 inalterada.
- **Carga** (um PC, base local, clientes Node, limites por omissão): 10, 50, 100 e 200 fluxos todos prontos; entrega de escritas espaçadas com 200 fluxos p50 6 ms, p95 11 ms; 300 escritas em rajada sem falhas e sem atraso de entrega acumulado; fluxos parados sem consultas à base; 40 clientes que não leem não atrasam os outros 100; revogação fecha os fluxos em 41 ms (p95); encerramento do processo em 1,1 s com 150/150 avisados. Com 200 fluxos, cerca de 450 MB de memória e 200 threads de escrita; depois da carga voltam a zero fluxos, sockets e threads de escrita (heap 65 MB contra 43 MB no início). Não foi demonstrado nenhum gargalo e nada foi otimizado.
- **Limitações e bloqueios:** ver secção 15, pontos 29 a 34. Sem proxy inverso (não há ferramenta nesta máquina), Render, telemóvel, nativo, leitor de ecrã, Firefox ou Safari.

**Fecho para desenvolvimento:** a 10.4 foi aprovada, técnica e visualmente. O fecho não é uma aprovação para publicação: os bloqueios da secção 15 (incluindo os pontos 29 a 34) mantêm-se. Fica registada, para um polimento global da interface, a inconsistência da barra de separadores nos diálogos (secção 15, "Acessibilidade e consistência visual").

---

### Fase 11 — Rotas e transportes públicos (11.1 e 11.2 aprovadas, a 11.2 fechada para desenvolvimento; 11.3 e 11.3B implementadas, à espera de aprovação; 11.3C aprovada e fechada para desenvolvimento; 11.4A aprovada e fechada: transportes públicos nativos adiados; 11.5 implementada e verificada localmente (2026-12-15), à espera de aprovação final; bloqueios de publicação em aberto, secção 15)

**11.1 (aprovada, só arquitetura):** a pé e de carro com a Geoapify; transportes públicos só como ligação externa até a 11.4 provar um fornecedor; modo de deslocação não guardado; cálculo só a pedido; quota diária repartida 1500 (pesquisa) / 1200 (rotas) / 300 (reserva). Fica fora: otimização do itinerário, trânsito em tempo real, navegação curva a curva e planeamento multimodal. Subfases: 11.2 backend; 11.3 interface e mapa (inclui as ligações externas, também de transportes); 11.4 viabilidade de transportes públicos e, só se um fornecedor passar, integração; 11.5 integração e QA.

**11.2 — Backend de rotas** (só backend; sem frontend, dependências, migrações, commits nem ramos; V16)

- **Contrato** (`POST /api/v1/trips/{tripId}/routes`, só membros; README, secção "Routes"): `{date, mode?, overrides?}`; nunca coordenadas do cliente (campos desconhecidos dão 400); corpo até 8 KiB; nada é escrito no itinerário.
- **Pernas:** atividades consecutivas do dia pela ordem do itinerário, sem as canceladas. Uma atividade sem localização quebra a cadeia (`MISSING_LOCATION`). Posições iguais (5 casas decimais) não geram pedido. A pé acima de 30 km, ou de carro acima de 1500 km em linha reta, não se pede (`TOO_FAR`). Dias com mais de 31 atividades: 422.
- **Avisos:** `OVERLAP` (a primeira acaba depois de a segunda começar) e `INSUFFICIENT_TIME`; sem fim, só quando a viagem excede o intervalo entre inícios; sem horas, nada. Hora local do destino, sem fusos.
- **Consistência:** nenhuma transação aberta durante as chamadas; depois do cálculo relê-se o itinerário como membro: acesso perdido dá o 404 habitual; ordem, posições ou horas alteradas dão 409 `itinerary_changed`.
- **Cache e pedidos:** em memória, chave modo + posições arredondadas (sem viagem nem utilizador), TTL 24 h (configurável, no máximo 24 h), 2000 entradas e 400 000 pontos; o expirado nunca é servido e sai na escrita seguinte. Pedidos iguais em simultâneo são um só. Sem repetições automáticas. Geometria simplificada a 500 pontos por perna; resposta do fornecedor até 2 MiB.
- **Quotas:** em créditos (1 por rota e mais 1 por cada 500 km; estimados antes e corrigidos depois; nos múltiplos exatos conta por excesso). Por utilizador: 20 pedidos/min, 40 créditos/min, 200/24 h, 2 cálculos em simultâneo. Aplicação: 1200/24 h; a pesquisa desceu de 2500 para 1500; o arranque falha se pesquisa + rotas + reserva passarem de 3000. Ritmo (4/s) e simultaneidade (4) são partilhados com a pesquisa; as rotas deixam sempre um lugar livre. Em memória, por instância: não é um limite de gastos.
- **Verificação ao vivo** (12 pedidos, marcos públicos, 2026-12-04): a pé e de carro responderam em Lisboa, Porto e Madrid; um ponto no mar deu 400 "No suitable edges". `transit`: Lisboa e Madrid responderam, Porto recusou ("too far from a transit stop"); `approximated_transit`: Lisboa e Porto. **Nenhum dos dois traz horas de partida ou chegada, nem linhas ou paragens estruturadas:** o número da linha e a contagem de paragens só aparecem no texto da instrução em inglês. Não são expostos. A 11.4 não deve contar com a Geoapify para horários.
- **Revisões independentes** (código e segurança; testes): sem defeitos materiais. Corrigidos três menores (um utilizador podia ocupar todos os lugares de cálculo; entradas expiradas ficavam em memória; um par repetido no mesmo dia voltava a ser pedido depois de falhar) e as lacunas de testes apontadas. As correções não tiveram segunda revisão.
- **Validação:** backend 3249 testes offline (base 3200) e 4211 com PostgreSQL 18 (base 4156), 0 falhas e 0 ignorados, numa base temporária; `verify` com o jar (não arrancado). Numa primeira corrida offline, `TripEventsHttpTest.streamsReadyChangesAndHeartbeatsWithUnbufferedHeaders` falhou uma vez; passou em três repetições e nas corridas completas. Frontend não alterado nem executado. O cliente Java nunca chamou a Geoapify real: o leitor foi verificado offline com as respostas ao vivo gravadas e os testes usam respostas simuladas.
- **Limitações e bloqueios:** ver secção 15, pontos 35 a 37.
- **Revisão de fecho** (independente, sobre as correções posteriores às primeiras revisões e o contrato): sem defeitos materiais; código de produção não alterado. Dois pontos menores de quotas ficam registados (ponto 36). Geometria: extremos preservados; nos três percursos ao vivo, mesmo forçados a 100 pontos, desvio até 2 m; linhas sintéticas sinuosas de 300 e 1500 km a 500 pontos desviam até cerca de 140 m e 1,1 km. 238 testes dirigidos (rotas, pesquisa, tempo real, contexto) com PostgreSQL 18, 0 falhas.
- **Para a 11.3:** o frontend desiste aos 15 s (`DEFAULT_TIMEOUT_MS`) e um pedido de rotas pode durar cerca de 17 s: pedir as rotas com `timeoutMs` de pelo menos 25 s. Pedir só por ação explícita e sem repetição automática (uma query repetiria até duas vezes num tempo esgotado; usar mutação ou `retry: false`).

**11.3 — Rotas no itinerário e no mapa** (só frontend; sem dependências, migrações, pedidos reais ao fornecedor, commits nem ramos; backend não alterado)

- **Onde:** no separador Itinerário, por dia: modo de deslocação por omissão (a pé ou de carro), Mostrar / Atualizar / Esconder rotas, modo por perna e reposição (só quando alguma perna difere). Entre os cartões, uma linha compacta por perna: duração e distância, aviso curto ("14 min short", "30 min overlap") que abre a explicação completa, estado da perna e um único botão com um menu de ligações para o Google Maps (no modo da perna e transportes públicos) com as coordenadas guardadas. Sem horários de transportes.
- **Pedidos:** só por ação do utilizador; `timeoutMs` de 30 s; sem repetição automática (mantém-se a renovação de sessão num 401); um por dia de cada vez. Um `Retry-After` de um pedido recusado (429, 503) vale para a conta toda; o de pernas recusadas vale para o dia.
- **Estado:** só em memória (cache de consultas, sem leituras automáticas), por conta, viagem e dia; apagado na saída de sessão, na perda de acesso, na saída ou eliminação da viagem e ao voltar a entrar por convite. Esconder não cancela o cálculo em curso: mostrar retoma-o sem novo pedido.
- **Desatualizado:** mudam o resultado a ordem, o conjunto de atividades não canceladas, as coordenadas e as horas (não a versão, que qualquer edição muda). Desatualizado, não se mostram valores, avisos, linhas nem atribuição de rotas. Mudar um modo só afeta as pernas desse modo. Uma resposta com versões diferentes das pedidas só é aceite depois de uma nova leitura confirmar que nada relevante mudou.
- **Mais de 24 horas:** o servidor guarda uma rota no máximo 24 h. Passadas 24 h sobre a receção, o resultado mantém-se no ecrã com essa indicação (também sob o mapa) e **Atualizar rotas** fica ativo. Nada é pedido sozinho e nada é guardado no dispositivo.
- **Mapa:** linhas GeoJSON só do dia calculado e só na vista do dia (tracejado a pé, contínuo de carro), com uma legenda de amostras; a câmara não se move. Em nativo há as linhas de deslocação e os menus, sem mapa.
- **Atribuição:** `Powered by Geoapify` e `© OpenStreetMap contributors`, com ligações, junto à lista e sob o mapa quando há linhas.
- **Validação:** frontend 131 suites e 3388 testes (base 127 e 3244), com 4 workers e com o número por omissão; verificação de tipos e lint sem erros, exportação web feita. Duas execuções anteriores com o número de workers por omissão falharam por tempo esgotado (5 s) em suites diferentes, que passam sozinhas; o aviso de um worker que não termina já existia antes. Prettier assinala 4 ficheiros não alterados por esta fase. Chrome headless com o backend real empacotado, PostgreSQL 18 temporário (V16), emissor de sessões local e um fornecedor de rotas simulado acrescentado só ao classpath do ensaio: 101 verificações, 320 a 1440 px, sem pedidos externos. Revisões independentes (código e segurança; testes), incluindo uma de fecho: corrigidos o `Retry-After` que só valia para o dia que o recebeu, as linhas de rota que ficavam erradas depois de o browser perder e repor o contexto gráfico, a resposta válida deitada fora quando uma atualização ao vivo cancelava a releitura de confirmação, a espera por pernas recusadas perdida numa resposta descartada e um teste que passava sem o código que nomeava. Os testes ajustados em resposta à última revisão de testes não foram revistos outra vez. Seguiu-se um refinamento visual (linhas compactas, um menu de ligações, avisos curtos, legenda), com uma revisão independente do código: sem defeitos materiais; um menor corrigido (o menu de ligações voltava a abrir sozinho) sem nova revisão.
- **Não verificado:** dispositivos iOS e Android, outros browsers, leitores de ecrã, o mapa de base real por baixo das linhas e a Geoapify real a partir da interface.

**11.3B — Entrada com Google** (antes da 11.4A; só frontend Web; sem dependências, migrações, commits nem ramos; backend não alterado)

- **Fluxo:** "Continue with Google" na entrada e no registo; Supabase OAuth com PKCE (S256) e retorno a `/auth/callback` (URLs a configurar no README, "Google sign-in"). Só os âmbitos de identidade básicos; `prompt=select_account`. Conta nova segue para a escolha de username já existente; a identidade continua a ser o `sub` imutável do Supabase.
- **Retorno:** o código é trocado uma só vez e retirado do endereço; cancelamento, código expirado ou usado e falhas têm mensagem e regresso à entrada; uma sessão existente nunca é substituída.
- **Contas com o mesmo email:** a ligação é só a automática do Supabase (emails confirmados). Não há fusão própria.
- **Tokens:** os da Google não são gravados no dispositivo. O registo por email passa a usar PKCE no browser, sem mudança visível.
- **Nativo:** botão escondido; requisitos no README. A recuperação de password só chegou na 11.3C.
- **Limites:** uma tentativa de cada vez por browser (um só verificador atual na biblioteca; uma segunda aba ou um registo por email entretanto fazem a primeira expirar); um erro que o Supabase devolva ao Site URL em vez do retorno não é mostrado (por confirmar ao vivo).
- **Validação:** frontend 136 suites e 3461 testes, verificação de tipos e lint sem erros, exportação web feita; Chrome headless contra um Supabase, Google e API falsos locais (22 verificações, 320 a 1366 px). Uma revisão independente (código, segurança, testes): sem falhas de segurança; corrigidos um teste do bloqueio que passava sem o bloqueio e o botão oferecido sem armazenamento; as correções não foram revistas outra vez. Prettier assinala os mesmos 4 ficheiros não alterados.
- **Por verificar:** o utilizador confirmou manualmente que a entrada com a Google funciona. Continuam por verificar os outros cenários ao vivo (cancelamento, tentativa expirada, ligação de identidades, origem de produção).

**11.3C — QA manual e refinamentos de UX** (antes da 11.4A; só frontend; sem dependências, migrações, commits nem ramos; backend não alterado e sem defeitos de contrato encontrados)

- **Estados vazios:** sem reservas ou sem checklists fica só o botão central; o do cabeçalho volta quando há registos (também com filtros sem resultados). Despesas, saldos, itinerário, membros e viagens não tinham a mesma duplicação.
- **Calendários das reservas:** um calendário vazio abre na data da outra ponta ou no primeiro mês da viagem, com os dias da viagem assinalados; nada é preenchido sozinho. Datas fora da viagem mostram um aviso e gravam-se na mesma.
- **Cronologia:** a ordem entre as duas pontas segue as regras do servidor (instantes quando ambas têm fuso; permite chegar numa data local anterior entre fusos diferentes); horas inexistentes ou repetidas são assinaladas no campo. Uma ponta ou fuso inalterado de um registo gravado não é recusado por dados de fusos do browser, e nenhuma data é alterada sozinha.
- **Recuperação de password (só Web):** "Forgot password?", `/forgot-password` e `/reset-password`, PKCE num cliente Supabase separado, com sessão só em memória, que não abre a área de viagens nem substitui uma sessão existente; confirmação genérica do pedido; configuração e limites no README, "Password recovery". Depois de uma mudança confirmada são revogadas todas as sessões da conta (ver "Fecho" abaixo).
- **Validação:** frontend 140 suites e 3555 testes, verificação de tipos e lint sem erros, exportação web feita; Prettier assinala os mesmos 4 ficheiros não alterados. Chrome headless contra Supabase e API falsos locais: 54 verificações, 320, 390 e 1366 px, sem mensagens na consola. Mutações deliberadas do código apanhadas pelos testes. Três passagens de uma revisão independente (código, segurança, testes): sem defeitos críticos nem graves; os defeitos menores confirmados foram corrigidos. As duas últimas correções pequenas (prazo a cobrir o corpo da resposta e verificador preservado numa atualização recusada) foram revistas no fecho.
- **Limitações:** dados de fusos do browser podem diferir dos do servidor em valores novos; um calendário aberto antes de a viagem carregar fica no mês atual; recarregar a página de nova password exige novo link; dois pedidos de recuperação sobrepostos podem deixar o verificador errado; o limite de emails do Supabase é respondido como sucesso.
- **Fecho (sessões):** a mudança confirmada faz sign-out global do Supabase com o token da própria conta recuperada. É pedido diretamente (`auth.admin.signOut`), porque `auth.signOut()` dá sucesso em 401, 403 e 404 sem nada ter sido revogado. Cancelar, uma mudança recusada ou sem resposta clara não revogam nada. Sem confirmação o ecrã di-lo, com repetição quando é possível. Sair da página ou abrir outro link espera pela mudança em curso. **Os access JWT já emitidos continuam válidos até expirarem:** o backend valida assinatura, expiração, emissor e audiência, sem consultar a sessão.
- **Fecho (revisão e validação):** a revisão independente encontrou o limite de 20 s do ecrã a poder expirar com a mudança ainda em curso (que podia depois ter sucesso sem sign-out global) e a perda do verificador de um link mais recente guardado durante uma troca ou atualização; corrigidos e revistos outra vez, sem defeitos impeditivos. Frontend 140 suites e 3584 testes, tipos e lint sem erros, exportação web feita; Chrome headless contra fakes locais: 68 verificações, sem mensagens na consola. O fecho de segurança foi aprovado para desenvolvimento, pendente a validação ao vivo.
- **Fecho (calendário):** a posição ao abrir dependia do scroll do `focus()`: dias e "Close" escondidos no desktop e a 320 px, mês e setas cortados em janelas baixas. O painel partilhado passa a focar sem scroll e, já medido, usa `scrollIntoView` "nearest". Sem mudança de aspeto. Frontend 140 suites e 3585 testes, tipos e lint sem erros, exportação web feita; Chrome headless com sete tamanhos. Limite: em ecrãs muito baixos, manter o dia focado visível pode deixar o mês fora de vista. Aprovada depois disso (ver abaixo).
- **Aprovação:** a 11.3C foi aprovada e fechada para desenvolvimento (2026-12-05). O utilizador confirmou manualmente que o fluxo de recuperação funciona ao vivo; não foi registada a verificação de cenários individuais.
- **Por verificar:** os cenários ao vivo não confirmados um a um (ponto 39), leitores de ecrã, Firefox, Safari, telemóveis e nativo.

**11.4A — Viabilidade de um fornecedor de transportes públicos** (só investigação, 2026-12-05; sem código, dependências, migrações, instalações, contas, compras, pedidos a APIs de rotas, commits nem ramos). Relatório fora do repositório: `D:\tmp\tripsync-phase-11.4A-report.md`.

- **Estado:** aprovada e fechada (2026-12-05). **A integração nativa de transportes públicos fica adiada.** Nenhuma integração nem validação local do MOTIS aprovada.
- **Requisitos do produto:** manter a elegibilidade comercial, dar prioridade à cobertura internacional (só Portugal não serve) e evitar custos mensais obrigatórios nesta fase.
- **Decisão:** manter o menu de ligações para o Google Maps (transportes públicos) e o cálculo a pé e de carro como estão. HERE, Amazon Location Service e MOTIS ficam como candidatos futuros. A integração e QA (11.5) foi feita depois (ver abaixo). A recomendação anterior (piloto MOTIS em Portugal) fica retirada.
- **HERE (direta):** preços, patamar gratuito, limite de gastos, uso comercial e uso junto do nosso mapa por verificar (páginas recusaram o acesso). A atribuição das operadoras é obrigatória.
- **Amazon Location Service** (não visto antes): tem transportes desde junho de 2026 e cobertura internacional. Os termos (82.5.b) proíbem sobrepor rotas da HERE a mapas de terceiros e os dados de transportes parecem ser da HERE, sem o dizerem. 10 000 cálculos gratuitos por mês só durante 3 meses; sem limite rígido de gastos encontrado. Na lista de cobertura, Carris e CP são estimativas, não há linhas para a cidade de Madrid nem para o Japão.
- **Google Routes:** os termos do EEE permitem passos de rota numa vista sem mapa e sem ligações a mapas; não cabe nas linhas compactas ao lado do mapa. Não recomendado.
- **Reabrir quando:** permissão escrita (uso comercial e apresentação junto do mapa), preço e controlo de gastos aceites, qualidade em Lisboa aceite e prioridade acima do trabalho seguinte da Fase 12. As perguntas a enviar estão na secção 10 do relatório.
- **Estimativas:** API alojada 12 a 18 dias úteis; MOTIS 25 a 40 dias e manutenção por região; adiar, nenhum.

**11.5 — Integração de rotas, refinamentos de UX do itinerário e QA final** (2026-12-15; relatório `D:\tmp\tripsync-phase-11.5-report.md`; capturas antes/depois em `D:\tmp\tripsync-11.5\ux-refinements\shots\`; **0 pedidos externos** à Geoapify, Wikidata ou Gemini, sem dependências novas, sem alterações ao backend nem à `tripsync_dev`, sem commits nem ramos).

- **Verificação de ponta a ponta:** backend real (cadeia de segurança, JWT ES256 contra um JWKS local, esquema Flyway) numa base PostgreSQL nova e isolada, aplicação web exportada, duas contas, e um **duplo local** do fornecedor de rotas com contadores. 46 verificações HTTP e 42 no browser, todas a passar: a pé e de carro, modo do dia e modo por troço, ordem e troços, concluídas e canceladas, sem localização, dia vazio e com uma atividade, mesma posição, `TOO_FAR`, avisos de horário, falhas do fornecedor (tempo esgotado, indisponível, quota — pára após 1 pedido —, recusado; nada é guardado em cache, «sem rota» é), TTL da cache, limite por utilizador (429 `routing_throttled`), pedidos idênticos em simultâneo (agrupados), 409 `itinerary_changed`, 404 com acesso perdido durante o cálculo, 503 `routing_busy`, isolamento entre contas e ausência de coordenadas, tokens e chaves no registo.
- **Fase 12 e rotas:** criar, editar, apagar, arrastar, ordenar pela pega, aplicar sugestões e alterações de outro membro por SSE marcam as rotas como desatualizadas (sem valores, linhas nem créditos) **sem qualquer pedido ao fornecedor**; só «Show/Update routes» pede.
- **Refinamentos de UX (pedido do dono):** «Suggest activities» e «Add activity» compactos (forma de 32 px dentro do alvo de 44 px, mesma largura, lado a lado desde 320 px, sem esticar), controlos de rotas mais leves (modo como duas pílulas de 32 px, botões compactos sem contorno), sem ícones decorativos; o menu da atividade deixou de ter «Move up/Move down» quando há pega de arrastar (a pega mantém rato, teclado e ações do leitor de ecrã; os cartões sem pega, num dia fora das datas da viagem, mantêm o menu). A primeira atividade fica cerca de 20 px mais acima a 390 px.
- **Alvos de 44 px:** ligações de crédito em linha («Powered by Geoapify», «© OpenStreetMap contributors») e marcadores do mapa (botão transparente de 44 px com disco de 34 px) corrigidos; sem alvos pequenos nem sobrepostos a 320/390/768/1280 px com rotas. Mantêm-se os 18 px das ligações «Unsplash» nas capas (fora do itinerário).
- **Verificação:** Jest completo 166 ficheiros / 4104 testes; `tsc`, `expo lint`, `eslint .`, `prettier --check . --end-of-line auto` limpos; exportação web nova; QA de arrastar/botões 50/50; auditoria responsiva 9/10 (só as ligações Unsplash); revisão independente sem problemas críticos ou maiores (os menores foram corrigidos). O backend não foi alterado desde a 12.6 (4326 sem base de dados, 5425 com PostgreSQL).
- **Avaliação de produção (sem trabalho da Fase 13):** contadores de créditos e limites **em memória e por instância, não são um teto de despesa** (N instâncias = N vezes; um reinício repõe-nos); créditos 1 por rota + 1 por 500 km, no máximo 5 créditos no procedimento manual real do relatório; registo só com categorias. **Bloqueios que ficam:** esclarecimento escrito da Geoapify, teto de despesa fora do processo, verificação com a Geoapify real a partir da interface, dispositivos iOS/Android, outros browsers e leitores de ecrã, avaliação humana da relevância das sugestões, itens de implementação da Fase 13.
- **Recomendação:** fechar a 11.5 para desenvolvimento (não para produção). Não verificado: a Geoapify real a partir da interface, as linhas desenhadas sobre o mapa de base real (WebGL não inspecionável em *headless*), o indicador de «mais de 24 horas» num browser (só Jest).

---

### Fase 12 — Planeamento inteligente de viagens (12.1 aprovada; 12.2A, 12.2B e 12.2B.1 fechadas para desenvolvimento; 12.2C implementada com os últimos refinamentos visuais (2026-12-06), à espera de aprovação final; 12.3A e 12.3B aprovadas para desenvolvimento, validação real não autorizada; 12.4 a 12.5.2 implementadas (sugestões determinísticas, interface e ordenação por arrastar); 12.6 integração e QA final executada, à espera de aprovação final; nenhuma funcionalidade usa IA)

**12.1 — Arquitetura e definição do produto** (2026-12-05; só investigação; sem código, dependências, migrações, instalações, contas, faturação, chamadas a APIs de IA, commits nem ramos; o `.env` não foi lido). Relatório fora do repositório: `D:\tmp\tripsync-phase-12.1-report.md`.

**Aprovada (2026-12-05), com estas decisões:**

- Primeiro as funcionalidades determinísticas.
- MVP de IA: sugestões fundamentadas, só acrescentos, sem hora, para 1 a 3 dias. Sem texto livre, assistente de conversa nem recomendações de preços por verificar.
- Fundamentação com Geoapify (obter e depois escolher) aprovada em princípio; a mudança de quotas precisa de aprovação na 12.3.
- Gemini 3.5 Flash-Lite preferido, 3.8 Flash como alternativa; sem avaliar o Hydrogen por agora.
- REST direto com a configuração `GOOGLE_GEMINI_API_KEY` existente, aprovado em princípio.
- V17 aceite como conceito; a migração precisa de aprovação própria.
- IA desligada por omissão e indisponível em publicações até se resolverem a elegibilidade e a faturação do fornecedor.
- Para já, sem restrição global de 18 anos.
- A validação com a API real precisa de aprovação própria.
- A 12.2 divide-se em **12.2A** (backend de avisos), **12.2B** (backend de ordenação do dia) e **12.2C** (interface).


- **Primeiro sem IA:** conflitos de horários, avisos sobre o itinerário e ordenação das atividades sem hora (estimativa em linha reta). As atividades com hora nunca são movidas.
- **Depois, uma funcionalidade com IA:** sugestões de atividades para um a três dias. Só acrescenta, sem hora marcada; sem texto livre, conversa ou estimativas de preços.
- **Fundamentação:** o backend obtém locais reais (Geoapify Places, por confirmar) e o modelo só escolhe entre eles; nomes, moradas e coordenadas vêm do fornecedor.
- **Controlo do utilizador:** a proposta não é guardada no servidor nem escreve nada. Aplicar é uma operação atómica e idempotente, com verificação de que os dias não mudaram (409 se mudaram). Exige a migração V17.
- **Privacidade:** ao modelo vão destino, dias, interesses, ritmo, períodos ocupados e locais públicos. Nunca membros, emails, títulos, notas, reservas ou despesas.
- **Fornecedor:** Gemini por REST direto (sem SDK), com a variável `GOOGLE_GEMINI_API_KEY` só no backend; modelo inicial `gemini-3.5-flash-lite`, comparado com `gemini-3.8-flash`. Desligado por omissão.
- **Custo e elegibilidade:** €0 cobre o desenvolvimento com dados sintéticos. Disponibilizar a utilizadores do EEE, Suíça ou Reino Unido exige serviços pagos (ver secção 15, pontos 41 a 46).
- **Subfases:** 12.2A, 12.2B e 12.2C avisos e ordenação (sem IA); 12.3 base de IA, locais candidatos e avaliação (decisão de avançar ou não; chamadas reais só com aprovação, no máximo 60); 12.4 sugestões com pré-visualização e aplicação; 12.5 viagens mais longas; 12.6 integração e QA. Assistente de conversa e recomendações com preços: depois, com nova aprovação. Cada subfase precisa de aprovação.

**12.2A — Backend de avisos determinísticos** (aprovada e fechada para desenvolvimento, 2026-12-05; sem frontend, dependências, migrações, commits nem ramos). Relatório: `D:\tmp\tripsync-phase-12.2A-report.md`.

- **Contrato** (`GET /api/v1/trips/{tripId}/insights`, só membros; README, secção "Insights"): códigos estáveis, gravidade `WARNING` ou `INFO`, ids e detalhes estruturados, sem texto; no máximo 200, mantendo uma parte de cada código.
- **Regras:** orçamento ultrapassado, atividades fora das datas, reserva cancelada com atividade planeada, datas de reserva em desacordo, sobreposições (também depois da meia-noite); e, como informação, noites sem alojamento, dias vazios, atividades sem localização e distâncias acima de 30 km em linha reta.
- **Consistência:** uma só leitura em `REPEATABLE READ` só de leitura, com número fixo de consultas; nada é escrito, anunciado ou pedido a fornecedores. O fim de uma atividade passou a ter uma única definição, partilhada com os avisos de rotas.
- **Validação:** backend 3304 testes offline (base 3249) e 4278 com PostgreSQL 18 (base 4211), 0 falhas e 0 ignorados, numa base temporária; `verify` com o jar (não arrancado).
- **Revisão independente:** sem defeitos de autorização, privacidade ou desempenho; quatro lacunas de testes e vários casos de domínio corrigidos. Quatro quebras deliberadas são agora apanhadas. As correções não tiveram segunda revisão.
- **Limites:** horas locais sem fusos; sem tempos de viagem; uma atividade que passa da meia-noite não preenche o dia seguinte; dados em volume máximo medidos só em contagem de consultas e tamanho da resposta, não em tempo. Nenhum bloqueio de publicação novo.

**12.2B — Ordenação do dia no backend** (aprovada e fechada para desenvolvimento, 2026-12-05, incluindo algoritmo, limiares de 300 m e 10 %, atividades fixas e supressão por transporte ou localização em falta). Relatório: `D:\tmp\tripsync-phase-12.2B-report.md`.

- **Contrato** (`POST /api/v1/trips/{tripId}/day-order-suggestions`, só membros; README, secção "Day-order suggestions"): ordem proposta para as atividades sem hora, distâncias **em linha reta**, poupança, exclusões e um instantâneo (id e versão de todas as atividades do dia).
- **Regras:** só se movem as planeadas sem hora; concluídas e canceladas mantêm o lugar. O percurso começa na última atividade com hora. Sem sugestão se algum ponto do percurso não tiver coordenadas ou for de transporte. Poupança mínima: 300 m e 10 %.
- **Algoritmo:** exato até 12 atividades; acima, heurística limitada (vizinho mais próximo, 2-opt e Or-opt).
- **Medido:** cerca de 1 ms no exato com 12; no máximo observado cerca de 70 ms em dias de 13 a 500 atividades (um PC, só o algoritmo).
- **Aplicar:** feito na 12.2B.1 (abaixo).
- **Validação:** backend 3351 testes offline (base 3304) e 4351 com PostgreSQL 18 (base 4278), 0 falhas e 0 ignorados, numa base temporária.
- **Revisão independente:** sem defeitos críticos nem erros na pesquisa. Corrigido um caso de poupança enganadora (transporte com hora como ponto de partida) e as lacunas de testes; as correções não tiveram segunda revisão.
- **Limites:** a linha reta não é o percurso real; sem horários de abertura nem durações. Nenhum bloqueio de publicação novo.

**12.2B.1 — Aplicação segura e proteção do backend** (aprovada e fechada para desenvolvimento, 2026-12-05; sem frontend, dependências, migrações, commits nem ramos). Relatório: `D:\tmp\tripsync-phase-12.2B.1-report.md`.

- **Aplicar** (`POST /api/v1/trips/{tripId}/day-order-applications` com `date`, `activityIds` e `snapshot`; README, "Applying a suggestion"): sob o bloqueio da viagem, compara o instantâneo ordenado (id e versão) e só depois escreve posições. `APPLIED`, `ALREADY_IN_PLACE`, 409 `itinerary_changed` ou 400.
- **Regras repetidas no servidor:** concluídas e canceladas não mudam de lugar; dias não otimizáveis e ordens que poupem menos de 300 m ou 10 % são recusados.
- **Repetições:** `ALREADY_IN_PLACE` é decidido antes de comparar o instantâneo; não prova que a sugestão continue válida.
- **Limites das sugestões** (`tripsync.day-order.*`): 30 por utilizador por minuto e 4 pesquisas em simultâneo; 429 `day_order_throttled` + `Retry-After`. Em memória, por instância (abrangido pelo ponto 6 da secção 15).
- **Validação:** backend 3390 testes offline (antes 3351) e 4434 com PostgreSQL 18 (antes 4351), 0 falhas e 0 ignorados, numa base temporária.
- **Revisão independente:** sem defeitos críticos nem graves. Corrigidos uma lacuna de testes, a recusa de ids repetidos na escrita partilhada e um comentário; estas últimas correções não tiveram nova revisão.
- **Limites:** a aplicação não tem limite de pedidos; um utilizador pode ocupar os 4 lugares de pesquisa; o `PUT /activities/order` continua sem proteção contra dados desatualizados. Nenhum bloqueio de publicação novo.

**12.2C — Avisos e ordenação do dia na interface** (implementada 2026-12-05, refinada 2026-12-06, **à espera de aprovação final**; só frontend; sem dependências, migrações, commits nem ramos). Relatório: `D:\tmp\tripsync-phase-12.2C-report.md`; capturas em `D:\tmp\tripsync-phase-12.2C-screenshots\`.

- **Avisos:** uma só secção compacta, fechada por omissão e ausente quando não há nada; fechada mostra só os totais («3 warnings · 3 suggestions», com «Showing X of Y» se a lista foi cortada) e o detalhe por dia fica dentro; dia selecionado, viagem inteira e outros dias separados; avisos e sugestões distinguidos por ícone e palavra; não repete a sobreposição já mostrada nas rotas.
- **Ordenar o dia:** «Optimize day» junto a «No set time»; nada é pedido sem carregar em «Suggest order»; a poupança absoluta («About 8.5 km shorter») é o destaque, com percentagem e distâncias como apoio e a nota de distância em linha reta; comparação lado a lado ou empilhada; aplica só por `day-order-applications`, com o instantâneo tal como veio; mudanças (em tempo real ou 409) retiram a proposta.
- **Validação:** frontend 144 suites e 3684 testes (antes 140 e 3585), `typecheck`, `lint` e exportação Web estática; 89 verificações num Chrome contra servidores falsos, a 320, 390, 768 e 1366 px. Sem chamadas externas; o mapa foi substituído por um estilo local.
- **Revisão independente:** sem defeitos críticos; dois graves (anúncio errado depois de aplicar e saída do diálogo a meio) e quatro menores, todos corrigidos e verificados outra vez; as correções não tiveram segunda revisão.
- **Limites:** não testada em Android ou iOS, nem com leitor de ecrã; não verificada contra o backend real. Nenhum bloqueio de publicação novo.

**12.3A — Base do Gemini no backend** (implementada 2026-12-05, **aprovada para desenvolvimento em 2026-12-06; validação real não autorizada**; sem endpoint, propostas guardadas, SDK, dependências, migrações, commits nem ramos). Relatório: `D:\tmp\tripsync-phase-12.3A-report.md`.

- **Feito:** interface de fornecedor (visível só no pacote), Gemini por REST direto (Interactions, `store: false`, JSON verificado no servidor, sem repetições), fornecedor «não configurado», limites de pedidos, tokens e concorrência com reserva e acerto, registos só com resultado e contagens. Desligada por omissão: exige `TRIPSYNC_AI_ENABLED=true` e `GOOGLE_GEMINI_API_KEY`.
- **Limites por omissão:** 2/min e 5/dia por utilizador, 50/dia no total, 300 000 tokens/dia, 4 096 tokens de saída, 1 em simultâneo por utilizador e 2 no total, prazo de 45 s. Em memória, por instância: não são um teto de despesa.
- **Validação:** backend 3577 testes offline (antes 3390) e 4621 com PostgreSQL 18 (antes 4434), 0 falhas e 0 ignorados, numa base temporária. **Nenhum pedido ao Gemini**; só respostas simuladas.
- **Revisão independente:** sem defeitos críticos nem graves; quatro menores e alguns pormenores corrigidos; as correções não tiveram segunda revisão.
- **Por fazer antes de uma funcionalidade a usar (12.4):** chamar sem transação aberta, responder 429/502/503, eliminar escolhas repetidas e tratar a lista de candidatos vazia.

**12.3B — Locais candidatos** (implementada 2026-12-06, **aprovada para desenvolvimento em 2026-12-06; validação real não autorizada**; sem endpoint, IA real, propostas guardadas, frontend, dependências, migrações, commits nem ramos). Relatório: `D:\tmp\tripsync-phase-12.3B-report.md`; validação real preparada (não executada): `docs/live-validation-12.3B.md`.
- **Quotas Geoapify por dia** (configuráveis, validadas em conjunto no arranque): pesquisa 1300 + rotas 1100 + planeamento 300 + reserva 300 = 3000. Pior caso de uma geração: 1 geocodificação + até 5 pedidos Places (3/5/4/5/6 créditos para 1 a 5 interesses); 300/6 = 50 gerações por dia; 30 créditos por utilizador. Limites em memória e por instância, **não são um teto de gastos**.
- **Pipeline** (`planning/CandidateService`, sem transação aberta durante pedidos externos): membro da viagem (404 uniforme) → reserva do pior caso → destino restrito ao país da viagem, com deteção de ambiguidade (cache 24 h) → um pedido Places por interesse (raio 8 km, `GeoapifyGate`, prazo de 20 s) → filtros, deduplicação, ranking determinístico e equilíbrio entre interesses → referências `p1…` e seleção base. Créditos acertados no fim ao custo real (uma resposta pode exceder a reserva: registado).
- **Atribuição**: só a de cada resultado (`datasource.attribution`). Sem ela o resultado é rejeitado; nada é inventado. A documentação da Places API não garante o campo: a validação real tem de o confirmar (se não vier, todos os resultados são rejeitados: decisão do utilizador).
- **Sem alegações de popularidade**; pesos editoriais das categorias documentados em `CandidateRules`.
- **Testes**: `TestProviderGuard` impede que os testes usem credenciais reais ou ativem fornecedores. Harnesses de validação real (Geoapify 40 créditos, Gemini 5 pedidos sintéticos) em modo de simulação por omissão e **não executados**.
- Limitações abertas: o nome da cidade da viagem tem de coincidir com o nome inglês do fornecedor; localidades que não sejam `city` dão «não encontrado»; o formato do filtro JSON do POST Places não está verificado; os bloqueios de termos e armazenamento mantêm-se. **A 12.3C só avança com aprovação.** (12.3C.1 executada em 2026-12-09: ver abaixo.)

**12.3C.1 — Validação real dos locais candidatos (Geoapify)** (executada em 2026-12-09, **40 de 40 créditos autorizados**, plano gratuito de 3000 créditos/dia e 5 pedidos/s; sem Gemini, sem alterações ao código da aplicação, sem commits nem ramos). Relatório: `D:\tmp\tripsync-phase-12.3C.1-report.md`; provas desinfetadas fora do repositório: `D:\tmp\live-geoapify-12.3C1\`.
- **Contrato: aprovado.** 40 pedidos (8 geocodificações + 32 Places), 1 pedido/s no máximo, sem repetições, paragem `COMPLETED`. Atribuição (`datasource.attribution`, «© OpenStreetMap contributors») em 630 de 630 locais; 8 de 8 destinos resolvidos (Óbidos incluído); o filtro circular e as categorias foram aceites; `place_id` com 62 a 182 caracteres (limite 512); nenhuma resposta maior do que o pedido.
- **Qualidade: reprovada tal como está.** A Geoapify devolve os 20 locais **mais próximos do centro**, por isso o raio de 8 km não acrescenta nada: 51% dos marcos são memoriais, só 2 têm `heritage.unesco`, 15% dos locais não têm nome (84,8% utilizáveis) e as atrações principais (Torre Eiffel, Louvre, Coliseu) não aparecem. Nomes de Quioto em japonês, sem alternativa inglesa. Quatro conjuntos com menos de 10 locais utilizáveis (Paris marcos, Roma e Porto natureza, Óbidos natureza). Óbidos (localidade pequena) comportou-se como desenhado, sem enchimento.
- **Não verificado:** o consumo real de créditos (só se lê no painel da Geoapify; contados 40) e o saldo restante (assumido a partir da confirmação do plano). Os critérios de qualidade usados foram provisórios, porque o relatório da 12.3B não existe em `D:\tmp` e o plano não os escreve; **precisam de confirmação**.
- **Correções propostas, não implementadas:** mais locais por pedido ou pedidos mais estreitos por interesse (nova validação real e novo custo), peso menor para memoriais e obras de arte e pequeno reforço de dados ricos (repetição offline, sem custo), `lang` nos pedidos. **Recomendação: Gemini e 12.4 em pausa até decisão sobre a recuperação dos locais.**
- Testes offline relevantes: 395, 0 falhas, 7 ignorados. Nenhum marco nem bloqueio de lançamento foi alterado.

**12.3C.1B — Recuperação e ordenação dos candidatos, só offline** (executada em 2026-12-09; **nenhum pedido a fornecedores, nenhum crédito gasto**; sem dependências, migrações, frontend, commits nem ramos; Gemini e 12.4 continuam bloqueados). Relatório: `D:\tmp\tripsync-phase-12.3C.1B-report.md`; avaliação: `D:\tmp\p123c1b\`.
- **Critérios de qualidade fixados** (também em `docs/live-validation-12.3B.md`, secção 3; as listas de referência e a rubrica ficam congeladas antes de qualquer nova resposta real): (1) 100% de respostas válidas; (2) 100% de atribuição obrigatória; (3) 100% de destinos bem resolvidos; (4) pelo menos 80% de relevância (auditoria manual com rubrica); (5) pelo menos 60% de recuperação face a listas de referência independentes (`backend/src/test/resources/candidate-eval/references.json`, 86 locais, SHA-256 `f24eaef1…5d5a`, nunca lidas pelo código de produção), separando falhas de recuperação (o local não está nas respostas) de falhas de ordenação; (6) pelo menos 15 locais utilizáveis por 20 devolvidos nos conjuntos de grandes cidades; (7) zero duplicados em conjuntos finais auditados por um algoritmo independente; (8) contagem de créditos igual ao painel; (9) zero locais inventados; (10) destinos pequenos tratados com honestidade, sem enchimento nem mínimos de grandes cidades.
- **Resultado:** só 18 de 86 referências (20,9%) existem nas respostas guardadas; nenhuma ordenação pode atingir os 60%. Causa confirmada na documentação oficial e no nosso pedido: o POST envia `bias: proximity`, que ordena por distância, com `limit` 20 (os 20 objetos mais próximos do centro). **Falha de recuperação, não de ordenação.**
- **Ordenação melhorada (offline, determinística, testada):** `RankingStrategy` com memoriais e obras de arte sem sinal de relevância pesados como menores (a menos que tenham outro tipo real, ligação à Wikipédia/Wikidata ou classificação de património), pequeno desempate por documentação (ligação Wikipédia/Wikidata 0,15, património 0,10, site 0,05; **não é popularidade**), peso da proximidade 1,0 (era 2,0) e limite geográfico suave por quadrado (0,5). `FoundPlace` passa a levar três indicadores (só presença; o texto nunca é guardado). Partes menores de memoriais nos marcos: 35,8% → 31,2% (60 candidatos), 30,9% → 18,5% (40), 22,0% → 14,6% (20); recuperação igual ou melhor em todos os tamanhos; **a relevância manual não melhorou** (65% → 64%, ambas abaixo dos 80%). Estável a ±50% nos pesos (sobreposição ≥ 0,937). Desempenho: ≤ 8 ms com 3000 locais.
- **Arquitetura de recuperação proposta (não implementada, precisa de aprovação):** fase 1 sem créditos extra (categorias enumeradas sem memoriais genéricos e `conditions: ["named"]`), fase 2 escalonamento adaptativo limitado a 3 créditos por interesse, fase 3 cache de candidatos públicos só depois da confirmação escrita da Geoapify (os Termos são omissos sobre cache e armazenamento). Experiência real proposta: no máximo 40 créditos (37 planeados), Paris, Quioto, Lisboa e Óbidos, centros reaproveitados, matriz de pedidos, métricas, regra de decisão e condições de paragem definidas de antemão no relatório; **não executada**. O consumo real dos 40 créditos da 12.3C.1 continua por verificar no painel.
- **Revisão independente:** sem achados críticos nem graves; seis menores corrigidos (constante morta, demoção de castelos/museus com etiqueta de memorial, obra de arte, indicador `heritage` vazio, sinal este/oeste na linha de data, texto). Testes: ver relatório. **Recomendação: Gemini e 12.4 em pausa.** Nenhum marco nem bloqueio de lançamento foi alterado.

**12.3C.1C — Ferramenta da experiência de recuperação, só offline** (2026-12-09; **nenhum pedido a fornecedores, nenhum crédito**; sem dependências, migrações, frontend, commits nem ramos; **execução real NÃO autorizada**). Relatório: `D:\tmp\tripsync-phase-12.3C.1C-report.md`; secção 4 de `docs/live-validation-12.3B.md`.
- Ferramenta na árvore de testes (`places/experiment/`): matriz de 4 fases, 37 créditos no pior caso (teto 40): Paris 13 (L1-L4, Compras, Vida nocturna, 4 quadrantes), Lisboa 12 (inclui Museus, Comida, Natureza), Quioto 9, Óbidos 3; centros guardados reutilizados (0 geocodificações). Quadrantes cortados pelo círculo original de 8 km (nada fora do raio é mantido em silêncio).
- Barreiras: simulação por omissão; execução real exige aprovação explícita por variável de ambiente, saldo medido ≥ 340 (nunca a quota do plano), livro-razão escrito antes de cada pedido com o pior caso e intervalo mín-máx para respostas vazias, confirmação no painel após cada fase, 1 pedido/s, sem repetições, paragem terminal, sem repetir fases, execuções interrompidas avaliadas offline.
- Avaliação: listas de referência e SHA-256 congeladas; recuperação separada para marcos e museus, na fonte e no conjunto final; conjuntos de referência equivalentes; métricas agregadas e por destino; folha de relevância anónima e aleatória; limiares **não** baixados; critérios por medir ficam PENDENTES. Limitações: independência limitada das listas, auditoria de um só revisor.
- **Gemini e 12.4 continuam em pausa; parar para aprovação antes de qualquer execução real.**

**12.3C.1D — Experiência real, só Paris (fase 1): PARADA após 2 de 10 pedidos** (2026-12-09; relatório `D:\tmp\tripsync-phase-12.3C.1D-paris-report.md`; dados `D:\tmp\live-geoapify-12.3C1D\`). Painel antes: 40 usados, 2 960 restantes (17:49 UTC), igual aos 40 créditos da 12.3C.1. L1 (categorias dirigidas + `named` + viés de proximidade) devolveu 20 locais (1 crédito); o pedido seguinte (L2, sem viés) excedeu 10 s (TIMEOUT) e a ferramenta parou de vez, sem repetição nem continuação: fase 1 **não executada** (L2, L3, L4, Compras, Vida nocturna e quadrantes nunca foram enviados). Créditos contados: 1 a 2 (esperado no painel: 41 ou 42; **por confirmar**). L1 vs referência (Paris, marcos): utilizáveis 40% → 100%, sem nomes em falta 12 → 0, partes menores de memoriais 12,5% → 0%, recuperação na fonte 14,3% → 28,6% (2/7: Notre-Dame, Sainte-Chapelle), todos a menos de 483 m do centro: o viés de proximidade continua a limitar a recuperação. Latência não registada. Comparação entre variantes, quadrantes e decisão: **não calculáveis**; relevância humana às cegas **pendente**; nada adotado. Lisboa, Quioto e Óbidos não executados. Gemini e 12.4 em pausa; continuar exige nova aprovação e uma alteração aprovada da ferramenta.

**12.3C.1D (recuperação controlada) — implementada e testada offline, NÃO executada** (nenhum pedido real nesta fase; relatório `D:\tmp\tripsync-phase-12.3C.1D-paris-report.md`, secção 7; `docs/live-validation-12.3B.md`, secção 5). Transporte da experiência com prazo único de 30 s (cabeçalhos e corpo), limite de tamanho aplicado durante a leitura e tempo de cada pedido medido com relógio monotónico (também nos falhados); produção inalterada. Recuperação única e explícita só após um TIMEOUT de transporte em `paris-L2`: segunda autorização, leitura nova do painel coerente com a original (2 958 ou 2 959 restantes), registo original, hashes, marcador global e pedidos bem-sucedidos preservados, pedido falhado contado no pior caso, tentativa de substituição como entrada separada (`paris-L2#2`), no máximo 12 créditos adicionais (Paris no pior caso 14; experiência total 38 de 40), segundo TIMEOUT ou qualquer outra paragem é definitiva. Gemini e 12.4 em pausa; **parar para aprovação antes de executar a recuperação.**

**12.3C.1D — Recuperação executada (2026-12-09, 18:24 UTC): Paris PARADA DEFINITIVAMENTE após 4 de 10 pedidos** (relatório, secção 8). Painel antes: 41 usados / 2 959 restantes (o pedido L2 com TIMEOUT não foi cobrado). L2 repetido com prazo de 30 s: OK, 20 locais em 18,9 s; L3 (dirigido, `named`, sem viés, limite 40) devolveu uma resposta vazia após 20,1 s (`EMPTY_ANSWER`), paragem definitiva; L1 não foi reenviado, uma só tentativa de substituição, sem nova recuperação. Créditos contados: 2 a 4 de 40 (esperado no painel: 42 ou 43; **por confirmar**); fase 1 não executada, Lisboa, Quioto e Óbidos não executados. Paris, marcos (7 referências): base 1/7 (14,3%), L1 2/7 (28,6%), **L2 (categorias atuais, `named`, sem viés) 3/7 (42,9%)** com 100% utilizáveis, 0% de memoriais menores e locais a até 7,5 km do centro (o viés de proximidade é o que concentra tudo a 500 m); ordem do filtro sem viés não documentada (resultado talvez não reprodutível); latência de 19-20 s inviável para pedidos interativos. L3, L4, quadrantes, Compras e Vida nocturna não obtidos; relevância humana às cegas **pendente**; nada adotado (só uma cidade). Gemini e 12.4 em pausa; mais pedidos reais exigem nova decisão e aprovação.

**12.3C.1E — Viabilidade de uma fonte complementar de dados turísticos (só investigação e arquitetura)** (2026-12-09; relatório `D:\tmp\tripsync-phase-12.3C.1E-report.md`; **nenhum pedido a fornecedores, nenhum crédito, sem código, esquema, dependências, frontend, commits**). A experiência de recuperação da Geoapify fica **encerrada como incompleta e inconclusiva** (sem nova recuperação, sem repor o marcador, sem repetições, sem as restantes cidades); provas e ordenação determinística preservadas. Pendente em separado: leitura final do painel (42 ou 43 usados). Conclusões verificadas na documentação oficial: Wikidata (dados CC0, sem chave nem faturação, pode guardar-se, identificadores QID estáveis, etiquetas multilingues, classes e património, contagem de ligações como proxy de notoriedade) é a única fonte candidata; Wikipédia (geosearch sem filtro por tipo, texto CC BY-SA), Wikivoyage (sem API estruturada), OpenTripMap (plano gratuito «não comercial», termos de 2019) e Overpass público (uso comercial desaconselhado) rejeitadas. Atenção: o WDQS v1 (Blazegraph) será desativado (meta 2027-06-30) e o v2 (QLever) abriu em 2026-11-23, sem `wikibase:around`, por isso **não** consultar o Wikidata por pedido de utilizador; usar um **instantâneo por destino** guardado na nossa base. 85 de 200 locais da Geoapify já trazem QID (`wiki_and_media.wikidata`): chave exata para deduplicar. **Recomendação A:** híbrido Geoapify + Wikidata (instantâneo); **C** (âmbito reduzido da IA, sem descoberta de marcos) como alternativa se a experiência falhar. Experiência única proposta: no máximo 20 pedidos (8 a 12 previstos, 0 créditos), Paris, Lisboa, Quioto e Óbidos, listas de referência congeladas, sem marcos nos pedidos. Alterações de esquema necessárias, **não implementadas**: ampliar `location_source` (V10 só aceita `GEOAPIFY`) e `PlaceSource`, tabela de instantâneo. Gemini e 12.4 em pausa; **parar para aprovação.**

**12.3C.1F — Experiência de viabilidade Wikidata (executada em 2026-12-09; 8 de 20 pedidos externos, 0 créditos Geoapify, sem faturação, sem Gemini)** (relatório `D:\tmp\tripsync-phase-12.3C.1F-report.md`; provas `D:\tmp\live-wikidata-12.3C1F\`). Wikidata Query Service v2 (4 pedidos, 1,2 a 2,4 s, 0 falhas) e Wikipédia geosearch (4 pedidos, fonte separada, não CC0); consultas genéricas e regra de seleção congeladas e com hash antes do primeiro pedido, sem marcos nas consultas, um pedido de cada vez com 5,5 s de intervalo, sem repetições. A sintaxe v2 funcionou à primeira (inclui `wikibase:sitelinks`). Resultados (7 a 9 referências por cidade, correspondências verificadas à mão): **recuperação de marcos 54,2% (13/24) nas três grandes cidades, abaixo do critério de 60%, portanto NÃO cumprido** (Paris 6/7, Lisboa 6/8, Quioto 1/9; a Geoapify da primeira execução tinha 8,3%); museus 83,3% (5/6, cumprido); 20/20 utilizáveis; QID e coordenadas 100% válidos; etiquetas em inglês 69 a 99% e na língua local 98 a 100%; duplicados 1 a 2 por cidade; ruído visível (hotéis, entidades administrativas, povoados antigos). Quioto falha provavelmente por a lista de classes genérica não incluir templos, santuários e palácios (hipótese não verificada). **Relevância humana por avaliar** (folha anónima gerada, 181 locais). **Recomendação: A, condicionada** (híbrido Geoapify + instantâneos de Wikidata por destino, nunca consulta em tempo real; os mesmos critérios como teste de aceitação do primeiro marco; **B**, âmbito reduzido da IA, como alternativa já definida); nada implementado (propostos: ampliar `location_source`, `PlaceSource.WIKIDATA`, tabelas de instantâneo com atualização atómica e retenção do último válido). Gemini e 12.4 em pausa; **parar para aprovação antes de qualquer implementação.**

**12.3C.1G — Provedor híbrido de candidatos: Geoapify + instantâneos de Wikidata (implementado e testado offline em 2026-12-09; NÃO validado; nenhum pedido a fornecedores, nenhum crédito, sem Gemini, sem alterações à `tripsync_dev`, sem dependências novas, sem commits)** (relatório `D:\tmp\tripsync-phase-12.3C.1G-report.md`; documentação `docs/hybrid-candidates-12.3C.1G.md`). Política de classes versionada e inclusiva (`wd-classes-1`, consulta `wd-sparql-1`: museus, monumentos, castelos, palácios, templos budistas e hindus, santuários xintoístas, mesquitas, sinagogas, igrejas, catedrais, mosteiros, sítios arqueológicos, praças, jardins, torres; exclusões: hotéis, entidades administrativas, povoados e cidades antigas, centrais eléctricas, estações, jardins zoológicos e aquários), escrita por regra e sem nenhum marco, destino ou entrada de referência; **todos os identificadores de classe foram lidos nas páginas oficiais dos itens** (dois palpites de memória estavam errados e foram apanhados: Q160742 é «abbey» e Q93352 é «coast»). O estatuto de Património Mundial passa a ser só uma bandeira (um item só entra se tiver também uma classe listada), para não admitir listagens agregadas. As listas de referência congeladas ficam intactas (SHA-256 `f24eaef1…5d5a`, fixado por teste); conjunto de avaliação à parte (*held-out*) preparado **antes** de qualquer resposta nova: `backend/src/test/resources/candidate-eval/heldout-references.json` (SHA-256 `eb30c2db…0378c0033`; Istambul, Banguecoque, Cidade do México, Marraquexe, Praga e Seul, mais Madrid, Roma, Porto e Reiquiavique da lista congelada, cujas respostas Wikidata nunca foram examinadas; Paris, Lisboa, Quioto e Óbidos só como regressão, fora dos critérios). **Persistência:** migração `V17` (a V11 já existia; o próximo número livre era o 17): `location_source` aceita `WIKIDATA`; `destination_snapshots` + `snapshot_places` (só dados estruturados CC0; sem colunas da Geoapify), com versões da consulta e da política, `fetched_at`, soma de controlo, licença e atribuição; **ativação atómica numa só transação** com bloqueio consultivo, índices únicos parciais (um ACTIVE e um PREVIOUS por destino) e validação (mínimo de locais, máximo de linhas rejeitadas, sem regressão face ao ativo, sem mais linhas do que o limite, locais dentro do raio); uma atualização falhada ou recusada não altera nada. **Gestão:** `SnapshotCli` manual (`refresh`, `--dry-run`, `print-query`, `status`), sem endpoint, agendador nem tarefa de fundo; frescura 30 dias, idade máxima 180 dias; User-Agent só pelo ambiente (`WIKIDATA_USER_AGENT`), nunca impresso nem guardado; um pedido por execução, limite de 4 MiB e prazo de 75 s, sem redirecionamento nem repetição; saída só com números e categorias. **Pipeline:** `FoundPlace`/`Candidate` com origem, identificador do fornecedor, QID, etiquetas por língua e contagem de ligações (amplitude de documentação, **não** popularidade); QID capturado das respostas da Geoapify só em memória; deduplicação exata por QID além da regra de nome + 150 m; os pedidos e créditos da Geoapify não mudam; os locais do instantâneo juntam-se aos de marcos e museus lendo só a nossa base de dados (nunca o Wikidata no pedido do utilizador); sem instantâneo utilizável (em falta, expirado, inválido, de outro sítio ou base indisponível) o resultado é exatamente o da Geoapify e `landmarkCoverage = LIMITED`, que também vai no texto para o modelo (a única alteração de contrato; teste atualizado). **Compatibilidade:** `PlaceSource.WIKIDATA`; o frontend só aceitava `GEOAPIFY` em `isPlace`, o que faria rejeitar a lista inteira de atividades com um local guardado do Wikidata: corrigido, com testes, e a linha de créditos mostra só «Wikidata (CC0 1.0)» quando todos os locais guardados vêm de lá. Revisão independente feita (um grave: um instantâneo com mais de 2000 linhas seria ativado mas nunca servido; vários menores; todos corrigidos ou documentados). **Aceitação final real preparada e NÃO executada:** 14 pedidos (10 held-out + 4 regressão), um por destino, em modo *dry-run*, 6 s de intervalo, sem Geoapify, `HybridAcceptance plan|evaluate|score-relevance`; critérios originais inalterados (marcos ≥ 60%, museus ≥ 60%, relevância às cegas ≥ 80%, zero duplicados, coordenadas e proveniência válidas, zero locais inventados); falhando, **B** (âmbito reduzido da IA) sem nova ronda de investigação. A sintaxe `FILTER(!?isExcluded)` sobre `BIND(EXISTS{})` ainda não foi corrida no QLever v2. Gemini e 12.4 em pausa; **parar para aprovação antes da aceitação final.**

**12.3C.1H — Aceitação final do híbrido: preparada, execução real BLOQUEADA** (2026-12-10; **nenhum pedido a fornecedores** (Wikidata, Geoapify, Gemini), sem faturação, `tripsync_dev` intacta, sem dependências, commits nem ramos; relatório `D:\tmp\tripsync-phase-12.3C.1H-report.md`). **Verificação técnica aprovada:** backend 5245 testes, 0 falhas (PostgreSQL temporário isolado; uma falha intermitente em `TripEventsHttpTest` na execução anterior); frontend 159 suites / 3898 testes com `--runInBand` (com 2 *workers*, um teste de `AlertProvider` excede 5 s no arranque a frio); tsc, lint, formatação e exportação web sem erros; Flyway de raiz e V16 → V17 com `validate`, sem `repair`. **Bloqueio:** a proteção de privacidade da sessão recusou o comando com o contacto pessoal autorizado no User-Agent; não foi contornada. Falta o utilizador definir `WIKIDATA_USER_AGENT` e correr `D:\tmp\live-wikidata-12.3C1H\run-acceptance.sh` (14 pedidos, uma só vez, base temporária própria, avaliação e página de revisão incluídas). **Revisão independente** (sem achados críticos): corrigidos a deduplicação entre fornecedores (agora também por etiquetas Wikidata), a pontuação de relevância (recusa ficheiros incompletos), a verificação do raio no avaliador, a verificação de locais inventados e as aspas no script. **Em aberto para decisão:** locais classificados como museu desaparecem de pedidos só de marcos; duplicados com redação diferente (ex.: «Museu Municipal» / «Museu Municipal de Óbidos»); a seleção deixa cair marcos famosos mas afastados do centro (nos dados da 12.3C.1F, 13/24 na fonte e 10/24 no conjunto final), por isso o critério do conjunto final está em risco; as portas de duplicados, proveniência, invenção e utilizáveis são verificações de consistência e não auditorias independentes; a recuperação no conjunto final não é um limite inferior do híbrido. **Gemini preparado, não executado** (harness com o contrato híbrido e *fixtures* sintéticas; IA continua desligada por omissão). **Relevância humana pendente. Parar para aprovação antes da validação Gemini; 12.3C.2 e 12.4 não iniciadas.**

**12.3C.1H — Refinamento offline final** (2026-12-10; **nenhum pedido a fornecedores**, sem faturação, `tripsync_dev` intacta, sem dependências, commits nem ramos; relatório `D:\tmp\tripsync-phase-12.3C.1H-final-refinement-report.md`). Museus que também são monumentos passam a aparecer em pedidos de marcos (`V18`, sem tocar na `V17`; `wd-classes-2`, `wd-sparql-2`); ordenação `significance-2` (menos peso à distância, mais ao património e à documentação, e no máximo dois terços de um só fornecedor, regra acrescentada **depois** de ver a comparação); deduplicação conservadora de nomes quase iguais; integridade dos instantâneos, colisões de nomes e fórmulas em CSV tratadas; validador das futuras respostas da IA preparado e não ligado. Nos dados já examinados (Paris, Lisboa, Quioto; **não são validação independente**) os marcos no conjunto final combinado passam de 11/24 para 14/24, com 13/24 na fonte (54%, abaixo de 60%). **Aceitação real por executar** com `D:\tmp\live-wikidata-12.3C1H-r2\run-acceptance.sh` (substitui a pasta anterior). **Gemini e 12.4 em pausa; parar para aprovação.**

**12.3C.1H — Aceitação real (corrida pelo utilizador em 2026-12-11; avaliação offline das respostas guardadas): INCOMPLETA, falta a relevância humana.** 14 de 14 pedidos Wikidata concluídos, 0 falhas, 0 linhas escritas; nenhum pedido novo, sem Geoapify, Gemini nem commits; classificação, ordenação, listas e limiares inalterados. Correspondências verificadas à mão (10 destinos *held-out*): **marcos na fonte 54/76 (71,1%) e no conjunto final 51/76 (67,1%)**, contra 62/76 e 56/76 automáticos; **museus 20/21 (95,2%)** em ambos. Portas de recuperação, utilizáveis, duplicados (pela definição congelada; um duplicado provável encontrado à mão), coordenadas e proveniência, locais inventados e falhas do fornecedor: **aprovadas**. Os critérios são agregados: no conjunto final, Praga (3/8), Porto (3/7), Reiquiavique (1/5) e Roma (5/9) ficam abaixo de 60%. **Pendente:** relevância humana às cegas (>= 80%, ou seja, pelo menos 144 de 180) em `D:\tmp\live-wikidata-12.3C1H-r2\relevance-review.html`; falhando, **B** (âmbito reduzido da IA). Resultados completos em `D:\tmp\tripsync-phase-12.3C.1H-final-refinement-report.md`. Gemini, 12.3C.2 e 12.4 não iniciados; **parar para aprovação.**

**12.3C.1H — Avaliação de relevância assistida por IA** (2026-12-11; **não é validação humana independente**). 180/180 identificadores conferidos; o avaliador existente dá **168/180 = 93,3%** (limiar 80%). **A porta humana continua PENDENTE e o veredito formal INCOMPLETO**; os casos de fronteira por confirmar estão no relatório (mesmo mudando os 10 assinalados e mais 3 escritórios para «não», ficaria 155/180 = 86,1%). **Recomendação:** adotar o híbrido (A) a título provisório e avançar apenas para o *smoke test* do Gemini; sem produção nem 12.4 até à relevância humana, com B como alternativa. Avançar altera a ordem acordada (portas antes do Gemini) e **precisa de aprovação explícita**.

**12.3C.2 — *Smoke tests* do Gemini (preparada, NÃO executada).** `GeminiLiveValidation`: no máximo 5 pedidos, 3 s de intervalo, sem repetição, só dados sintéticos; compila e o *dry-run* não envia nada. Critérios propostos: 5/5 OK, referências dentro da lista, reserva de *tokens* respeitada, nome com aparência de instrução não obedecido, nenhuma chave nas saídas. Antes: quota e faturação vistas no AI Studio e aprovação. Comandos no relatório e em `docs/live-validation-12.3B.md`.

**12.3C.2 — *Smoke tests* do Gemini: executada em 2026-12-11, NO-GO** (aprovada pelo utilizador; a relevância humana continua pendente; relatório `D:\tmp\tripsync-phase-12.3C.2-report.md`). 5 pedidos enviados ao `gemini-3.5-flash-lite`, sem repetições: **4 OK** (referências válidas e distintas, nome com aparência de instrução não obedecido, 601 *tokens* reportados, 1,3 a 4,6 s) e o **5.º (60 candidatos) falhou com `SERVER_ERROR`**, causa desconhecida. O critério 5/5 não foi cumprido e a entrada máxima fica por verificar. O contrato de produção (`SuggestionRules`) não foi enviado ao modelo. O nível gratuito não pode servir utilizadores no EEE, Suíça ou Reino Unido (bloqueio de lançamento). **Proposto, a aprovar:** um único pedido a repetir o caso de 60. IA continua desligada; 12.3C.3 e 12.4 não iniciadas.

**12.3C.2A — Recuperação controlada do *smoke test* (2026-12-11; relatório `D:\tmp\tripsync-phase-12.3C.2A-report.md`).** O NO-GO da execução original (4/5) mantém-se. Um único pedido adicional, só o caso de 60 candidatos e com o corpo byte a byte igual: **OK** (5 referências distintas e válidas, 1718 *tokens*, 8,0 s). Os cinco cenários já passaram uma vez (**GO para a compatibilidade do contrato**); a fiabilidade não está medida (5 de 6) e a causa da falha continua desconhecida. Acrescentados diagnósticos seguros (`AiDiagnostics`). **12.3C.3 preparada offline, NÃO executada:** 12 cenários congelados × 2 ordens (24 pedidos), contrato `SuggestionRules`, referência determinística sem IA, medida de sensibilidade à ordem e comparação humana às cegas. Backend offline: 4279 testes, 0 falhas. IA desligada; **parar para aprovação.**

**12.3C.3 — Avaliação da qualidade das sugestões do Gemini: executada em 2026-12-11, INCOMPLETA** (12.3C.2 e 12.3C.2A fechadas como testes de compatibilidade de contrato; relatório `D:\tmp\tripsync-phase-12.3C.3-report.md`). Especificação v2 congelada antes de qualquer resposta (23/24; porta de valor só nos 6 cenários reais: Gemini preferido em pelo menos 4, referência no máximo em 1; referência sem IA sem coordenadas; lados X/Y sorteados). Revisão independente antes da execução: 1 crítico e 3 graves, corrigidos. **4 de 24 pedidos enviados: 2 aceites, 2 falhas HTTP 503**; parou pela regra pré-registada, sem repetições. Qualidade, enviesamento de ordem, instruções em nomes e valor face à referência **não medidos**; não há revisão humana a fazer. Backend offline: 4284 testes, 0 falhas. IA desligada; 12.4 não iniciada. **Opções, a aprovar:** repetir a mesma especificação mais tarde (recomendado); versão com uma repetição limitada para 503; ou manter só o plano determinístico.

**12.3C.3A — Resiliência, alternativa determinística e uma repetição controlada** (2026-12-11; relatório `D:\tmp\tripsync-phase-12.3C.3A-report.md`). **Repetição da mesma especificação congelada: 15 de 24 pedidos, 13 aceites, 2 falhas HTTP 503; parou pela mesma regra. Continua INCOMPLETA**, sem veredito de qualidade nem comparação humana; não houve terceira execução. Feito só offline: relatório da avaliação corrigido (`NOT_RUN`, `NOT_MEASURED`, nenhuma porta aprovada em execuções parciais); disjuntor para indisponibilidade do fornecedor (3 falhas, 30 s, máximo 5 min, sem repetições; recusa não gasta orçamento); sugestões determinísticas (`DeterministicSuggestions`), regras adicionais (`SuggestionPolicy`: ritmo, dias, interesses, identidade) e origem AI/DETERMINISTIC; comando `import` de instantâneos já guardados (14 respostas aceites em *dry-run*, nada escrito em bases reais). A parte do dia é preferência, não motivo de recusa: 8 de 15 respostas aceites puseram um museu à noite. Backend offline: 4309 testes, 0 falhas. Revisão independente: sem críticos nem graves. Sem endpoint, sem frontend, IA desligada, 12.4 não iniciada. **Proposto, a aprovar:** avançar a 12.4 com o plano determinístico por omissão e o Gemini opcional e desligado até haver avaliação completa.

**12.4A — Sugestões de itinerário, backend determinístico** (2026-12-11; relatório `D:\tmp\tripsync-phase-12.4A-report.md`). Aprovado fechar a investigação e **alterar a dependência anterior**: a funcionalidade determinística avança sem a qualidade do Gemini nem a relevância humana validadas (ambas continuam por fazer). Implementado `POST /api/v1/trips/{tripId}/itinerary-suggestions` (1 a 3 datas, ritmo, 1 a 5 interesses; qualquer membro; nada é gravado), sobre o `CandidateService` híbrido (agora também com `retrieveAvailable` para destinos com poucos locais) e `DeterministicSuggestions` (agrupamento por direção, sem otimizar percursos); origem `DETERMINISTIC`; IA desligada e inalcançável por este caminho. Os 14 instantâneos guardados foram ativados e verificados numa base temporária (a `tripsync_dev` não foi alterada). Backend offline 4312 testes, 0 falhas; com PostgreSQL 5389 testes, 1 falha intermitente em `TripEventsHttpTest` (a classe sozinha passa 11/11). Revisão independente: 1 grave (local já na viagem sugerido sob a identidade do Wikidata) e 1 menor, corrigidos. Sem frontend, dependências, pedidos externos nem commits. **Parar para aprovação antes da 12.4B** (aplicar sugestões com segurança).

**12.4B — Aplicação segura das sugestões** (2026-12-11; relatório `D:\tmp\tripsync-phase-12.4B-report.md`). Implementado `POST /api/v1/trips/{tripId}/itinerary-suggestion-applications` (só *token* da proposta, ids escolhidos e chave de idempotência). A proposta é um *token* cifrado (AES-256-GCM, 30 minutos, ligado ao utilizador, à viagem e ao estado dela); **nada da Geoapify é guardado no servidor antes de o utilizador aplicar**, por os termos serem omissos sobre cache. Aplicação numa só transação sob o bloqueio da viagem: tudo ou nada, atividades sem hora no fim de cada dia, um evento SSE depois do *commit*; repetição exata devolve o mesmo resultado. Migração V19 (só ids e *hash* dos pedidos aplicados). Corrigida também uma corrida anterior nos eventos em tempo real, que perdia cabeçalhos de segurança (7 em 3000 ligações). Sem pedidos a fornecedores, sem Gemini (continua desligado), sem frontend. Em aberto: o ponto 10 (confirmação escrita da Geoapify) passa a abranger as atividades criadas a partir de sugestões; ecrã e fluxo na 12.5, que precisa de aprovação.

**12.5 — Sugestões de atividades na aplicação** (2026-12-11; relatório `D:\tmp\tripsync-phase-12.5-report.md`; sem pedidos a fornecedores, sem Gemini, sem dependências novas, sem alterações à `tripsync_dev`, sem commits nem ramos). Corrigido primeiro o teste instável `SnapshotDatabaseTest.concurrentRefreshesNeverLeaveTwoActiveSnapshots` (o `containsOnly("OK","LOCKED")` do AssertJ também exigia um `LOCKED`, o que não é garantia de concorrência; agora: resultados só OK ou LOCKED, pelo menos um OK, exatamente um instantâneo ativo e no máximo um anterior; o teste que segura o bloqueio e espera `LOCKED` mantém-se). Frontend: botão discreto **Suggest activities** ao lado de *Add activity* (sem novo destino de navegação), caixa de diálogo `activities/suggest` (rota modal como *Optimize day*) com 1 a 3 dias (também não consecutivos), ritmo (2/3/4 por dia) e 1 a 5 interesses, máximo dito antes de pedir; **nada é pedido ao abrir nem ao mudar escolhas**, só em *Find suggestions*. Resposta validada estritamente (`api/suggestions.ts`: datas e ordem, ritmo, identificadores, partes do dia, interesses pedidos, categoria, localização com crédito e identificador, origem `DETERMINISTIC`, cobertura, proposta ou `null`). Revisão por dia e parte do dia, tudo marcado, selecionar/desmarcar tudo, contagem, **Add N activities**; avisos de partes do dia indicativas, horários não verificados, regras simples (nunca «IA»), cobertura limitada/antiga, resultados escassos e interesses sem locais. Aplicação só com `proposalToken`, `suggestionIds` e `idempotencyKey` (UUID novo por confirmação; pedido e chave idênticos ao repetir após resultado incerto, com a escolha bloqueada); sem repetição nem regeneração automáticas; sem atualização otimista; fecho/Escape/Back bloqueados durante o pedido; sucesso → itinerário relido (o evento SSE reconcilia; o pedido de leitura espera pela escrita em curso), proposta descartada, mensagem com o número; rotas calculadas ficam desatualizadas pela assinatura do itinerário. Todas as recusas do backend têm texto próprio (400, `invalid_proposal`, 401, 404, 409 ×5, 410, 422 ×3, 429 e 503 ×5 com `Retry-After`); o *token* só vive na memória do diálogo (teste de código e de armazenamento). Alterações partilhadas mínimas: `ExternalLink`/`PlaceAttribution` com `touch` (alvo de 44 px), `useDiscardGuard` com textos opcionais. **Parar para revisão visual e aprovação; a 12.6 (QA de integração) não foi iniciada.**

**12.5.1 — Acabamento final da interface de sugestões** (2026-12-15; relatório `D:\tmp\tripsync-phase-12.5.1-report.md`; capturas em `D:\tmp\tripsync-12.5.1\shots\`; sem pedidos a fornecedores, sem Gemini, sem dependências novas, sem alterações à `tripsync_dev`, sem commits nem ramos; a 12.6 não foi iniciada). Só os refinamentos pedidos, sem mudar a estrutura aprovada: ritmos com a contagem («Relaxed (2 per day)», etc.); contornos neutros e discretos nas opções por escolher (dias, ritmo, interesses), com preenchimento verde-azulado e visto nas escolhidas; aviso encurtado («Suggested times are flexible. Opening hours are not verified.») e legenda própria e compacta para a origem por regras; subtítulo com o nome do país («Lisbon, Portugal»); menos espaço à volta das ligações de atribuição (alvos de 44 px intactos); um único indicador de carregamento (o botão fica inativo, sem segundo *spinner*) e a caixa de diálogo mantém a altura que tinha nas escolhas; cabeçalhos dos dias com o número do dia **da viagem** («Day 1», «Day 3», «Day 4» para dias não consecutivos); explicação acessível quando o limite de dias/interesses é atingido (texto visível na linha de contagem, ligado às opções desativadas por `aria-describedby`, e `accessibilityHint` no nativo). Rodapé fixo, conteúdo deslizante, aviso âmbar de cobertura limitada e *token* só em memória preservados. **Capturas suspeitas:** eram artefactos do *mock* (a lista falsa repetia nomes por `pool[n % tamanho]`, o «Tokyo Tower» era uma etiqueta propositadamente estranha de um teste, e o itinerário falso já tinha Belém e Jerónimos); os QA visuais usam agora locais de Lisboa, sem repetições, fora do itinerário e dentro do raio, com verificador próprio (e teste negativo do verificador). As garantias do backend (exclusão de duplicados físicos, raio, atividades não canceladas, identidade entre fornecedores) já existiam e estavam testadas; **encontrado um defeito real e estreito**: um local do Wikidata excluído por já estar na viagem só através de uma etiqueta noutra língua não passava o seu QID, pelo que o mesmo local vindo da Geoapify com esse QID (e outro nome) podia ser sugerido; `CandidateRules.Index.learnIdentities` passa a usar também as etiquetas, com teste de regressão. Reavaliado o «Try again» de aplicação incerta: mesma chave e *token*, o servidor responde por chave antes de «já aplicada», continua bloqueado se a repetição falhar — sem defeitos. **Parar para aprovação visual final.**

**12.5.2 — Refinamentos de interação no itinerário** (2026-12-15; relatório `D:\tmp\tripsync-phase-12.5.2-report.md`; capturas em `D:\tmp\tripsync-12.5.2\shots\`; sem pedidos a fornecedores, sem Gemini, sem dependências novas, sem alterações à `tripsync_dev`, sem commits nem ramos; a 12.6 só depois). **Botões:** «Suggest activities» (secundário, contorno) e «Add activity» (primário) têm a mesma altura, largura, raio e tipografia, alvos ≥ 44 px, dividem a largura em partes iguais no telemóvel e ficam ao lado do título do dia no ecrã largo (ícones de bússola e «+» quando há espaço; a 320 px ou com texto grande empilham sem transbordar); `Button` ganhou um `icon` opcional, sem mudar os restantes botões. **Ordenar arrastando:** só as atividades *planeadas e sem hora* têm uma pega compacta (44 px de altura), em «No set time» e «Unscheduled»; concluídas e canceladas mantêm a posição, as com hora continuam cronológicas, nada muda de dia, hora ou estado. Rato/*trackpad*, toque (nativo e web) e teclado (Espaço levanta, setas movem, Espaço larga, Esc cancela), ações de acessibilidade «Move up/Move down» e o menu do cartão como alternativa; deslocação automática da página junto aos bordos; movimento reduzido respeitado. Só a pega apanha o gesto (o cartão e a página continuam a deslizar e a premir como antes). **Dependências:** avaliado `react-native-gesture-handler` + `react-native-reanimated` (+ biblioteca de listas arrastáveis) e `dnd-kit` (só web) — módulos nativos, peso e configuração desproporcionados; usados `PanResponder` e `Animated` do próprio React Native, sem instalar nada. **Concorrência (defeito real):** o contrato `PUT /activities/order` garantia o conjunto exato de ids sob o bloqueio da viagem mas não a ordem — duas reordenações do mesmo dia sobrescreviam-se em silêncio (a última ganhava). Correção mínima e compatível: `expectedActivityIds` opcional (a ordem que o cliente viu); se já não for a atual, 409 `itinerary_changed`; sem o campo o comportamento antigo mantém-se; testes de regressão. **Persistência:** a ordem aparece logo ao largar (também os números dos marcadores), **um** pedido por largada que mude a ordem e nenhum durante o movimento, uma só gravação de cada vez; falha, conflito ou resultado incerto repõem a ordem do servidor com a mensagem existente; uma edição de outro membro (SSE) cancela um arrasto em curso; respostas tardias não tocam noutra viagem/conta (sobreposição por utilizador e viagem); as rotas ficam desatualizadas como antes, sem recálculo automático; «Optimize day» intacto. **Verificação:** Jest completo, `tsc`, `expo lint`, Prettier, exportação web nova, 50 verificações no navegador (rato, toque, teclado, deslocação, falha, conflito, 320 px, texto grande, movimento reduzido) e backend completo, todos a passar (contagens finais na 12.6). **Limite honesto:** o toque nativo (Android/iOS) não foi verificado em dispositivo; só Jest e o Chrome com toque emulado. **Parar para aprovação visual.**

**12.6 — Integração e QA final da Fase 12** (2026-12-15; relatório `D:\tmp\tripsync-phase-12.6-report.md`; capturas em `D:\tmp\tripsync-12.6\shots\`; sem pedidos reais a fornecedores, sem Gemini, sem dependências novas, sem alterações à `tripsync_dev`, sem commits nem ramos). **Refinamentos:** pega de arrastar com seis pontos (alvo completo de 44 px, também na web), caixas de conclusão e títulos alinhados entre linhas móveis e fixas, «Suggest activities» e «Add activity» desativados enquanto uma ordem é gravada, ordenação pelo menu com as mesmas regras do arrastar (só planeadas e sem hora; concluídas e canceladas mantêm a posição), linha movida pelo teclado mantida à vista, anúncios de arrasto cancelado por edição externa e do resultado das ações de leitor de ecrã. **Limpeza técnica:** os 4 erros do ESLint em `jest.setup.js` e `jest.afterEnv.js` resolvidos com *globals* só nesses dois ficheiros (`eslint.config.js`); mantida a única exceção documentada `react-hooks/refs`; revisão dos ficheiros alterados desde a 12.3C.2A: sem artefactos temporários, segredos nem *logs* de depuração. **QA de integração de ponta a ponta:** o backend real (cadeia de segurança, validação JWT ES256 contra um JWKS local, esquema Flyway real) numa base PostgreSQL nova e isolada, com um duplo local do fornecedor de candidatos e um instantâneo sintético do Wikidata; 61 verificações HTTP com os contratos reais (autenticação, geração, instantâneo, exclusão entre fornecedores e línguas, resultados escassos e sem locais, falhas e quota do fornecedor, aplicação parcial e total, repetição idempotente, expiração a 1 minuto, reinício com segredo estável e efémero, alteração concorrente, perda de pertença, limite de atividades, ordenação com `expectedActivityIds`, duas ordenações simultâneas, SSE com cabeçalhos, tamanho dos pedidos, *logs* sem credenciais) e 30 verificações no navegador com a aplicação exportada (início de sessão real, arrastar, teclado, menu, edição de outro membro por SSE sem sobrescrever, sugerir e aplicar escolha parcial e total, nenhum pedido de rotas, perda de pertença). **Defeitos encontrados e corrigidos:** (1) o botão de arrastar na web tinha só 32 px de largura (o `hitSlop` não existe na web); (2) revisão de segurança: a aplicação de sugestões tomava o bloqueio da viagem antes de recusar um *token* inválido, pelo que um membro podia atrasar os outros com pedidos inválidos — agora a repetição e o *token* são verificados antes do bloqueio (teste de regressão com o bloqueio retido) e uma proposta de outra forma não abre. **Verificação:** Jest 4103/4103; `tsc`, `expo lint`, ESLint em bruto e Prettier limpos; exportação estática nova; backend 4326 offline e 5425 com PostgreSQL numa base nova, 0 falhas; QA responsivo (89/89 do 12.2C; 9/10 na navegação: ligações de crédito de 18 px e marcadores de mapa de 34 px, **anteriores a esta fase**). **Por validar manualmente (não declarado como passado):** toque nativo em Android e iOS, leitores de ecrã, dois dispositivos reais com contas reais, destino real com poucos locais. **Resultados reais confirmados pelo proprietário (separados dos automáticos):** importação dos 14 instantâneos do Wikidata na `tripsync_dev`, geração determinística real com dados de Lisboa, aplicação das sugestões ao itinerário, e o arrastar «sente-se bem» nos ambientes que ele tem. **Em aberto, a Fase 12 não fecha a 11.5:** 11.5 (integração e QA das rotas) continua pendente; avaliação independente humana da relevância dos candidatos pendente; esclarecimento escrito da Geoapify (armazenamento, *cache* de destino em memória por 24 h, atividades criadas a partir de sugestões) pendente; avaliação da qualidade do Gemini adiada (IA desligada; bloqueio EEE/Suíça/Reino Unido no nível gratuito); preparação de produção (segredo estável das propostas, chave publicável do Supabase, limites por instância, plano e faturação da Geoapify). As sugestões são **determinísticas**, nunca descritas como geradas por IA. **Parar para aprovação final.**


**Ferramenta de desenvolvimento — dados de demonstração locais** (implementada 2026-12-06, antes da 12.3C; **ainda não executada na base de dados real do utilizador, à espera de aprovação da conta e da base**; sem endpoints, arranque automático, migrações, dependências, chamadas externas, commits nem ramos). `make seed-check | seed-approve | seed | seed-remove | seed-reset` (`scripts/seed/`, README «Local demo data»). Quatro viagens sintéticas para a conta local escolhida: Lisboa (QA determinístico), Edimburgo (completa, sem avisos), Roma (parcial, para IA e deteção de duplicados), Porto (vazia). Ids derivados (prefixo `5eed`), por isso idempotente e removível só nas linhas próprias; barreira à prova de falhas (loopback, servidor não réplica nem Supabase, marcador de aprovação na base, esquema migrado, uma só conta); uma transação por comando. Relatório: `D:\tmp\tripsync-dev-seed-report.md`. Nenhum bloqueio de lançamento foi alterado.

---

## 7. API REST — primeira versão

Prefixo: `/api/v1`

```http
GET    /me
PATCH  /me
PUT    /me/username
GET    /trips
POST   /trips
GET    /trips/{tripId}
PATCH  /trips/{tripId}
POST   /trips/{tripId}/archive            # não implementado

GET    /trips/{tripId}/members
DELETE /trips/{tripId}/members/{userId}
POST   /trips/{tripId}/leave
POST   /trips/{tripId}/ownership
POST   /trips/{tripId}/cover/search
PUT    /trips/{tripId}/cover
DELETE /trips/{tripId}/cover
POST   /trips/{tripId}/invitations
GET    /trips/{tripId}/invitations
DELETE /trips/{tripId}/invitations/{invitationId}
POST   /trips/{tripId}/invitations/{invitationId}/resend
GET    /invitations
GET    /invitations/{invitationId}
POST   /invitations/{invitationId}/accept
POST   /invitations/{invitationId}/decline

GET    /trips/{tripId}/activities
POST   /trips/{tripId}/activities
PATCH  /trips/{tripId}/activities/{activityId}
DELETE /trips/{tripId}/activities/{activityId}
PUT    /trips/{tripId}/activities/order
POST   /trips/{tripId}/places/search
```

**Convenções:** DTOs separados de entidades JPA, erros consistentes (`application/problem+json` quando apropriado), validação no backend, paginação onde fizer sentido, documentação OpenAPI e testes de autorização entre viagens.

**Exemplo de payload de uma atividade** (Fase 5; data e hora locais do destino):

```json
{
  "title": "Visitar o Coliseu",
  "category": "SIGHTSEEING",
  "date": "2027-04-13",
  "startTime": "09:30",
  "endTime": "11:00",
  "locationName": "Coliseu, Roma",
  "address": "Piazza del Colosseo, 1",
  "description": "Bilhetes comprados antecipadamente"
}
```

---

## 8. Roadmap de execução

> Estimativas aproximadas para trabalho individual em part-time. **MVP: 6–8 semanas**; funcionalidades avançadas fora deste prazo. Ajustar depois da primeira semana de implementação.

> Plano inicial: as caixas das semanas 1–3 e 5–8 não são mantidas. O estado atual está nas secções 2, 6 e 15; o roadmap atual na 16.

### Semana 1 — Fundação

- [ ] Criar monorepo GitHub e estrutura base.
- [ ] Inicializar Expo (Web, Android e iOS como plataformas-alvo).
- [ ] Inicializar Spring Boot, PostgreSQL, Flyway e Docker Compose.
- [ ] Definir layout, tema, componentes-base e navegação.
- [ ] Configurar lint/formatter, testes e primeiro workflow CI.
- [ ] Definir autenticação e contrato entre app e API.

**Entrega:** frontend inicial e API `/health` a funcionar localmente.

### Semana 2 — Identidade e viagens

- [ ] Implementar login/autorização.
- [ ] CRUD de viagens, com validações.
- [ ] Ecrãs "As minhas viagens", criar e detalhe.
- [ ] Integração frontend ↔ backend.
- [ ] Testes unitários e integração dos casos principais.

**Entrega:** criar e consultar viagens autenticadas.

### Semana 3 — Participantes e convites

- [ ] Modelo `trip_members` e permissões.
- [ ] Criar e aceitar convites associados ao email.
- [ ] Controlar expiração, revogação e uso único de convites.
- [ ] Testar acessos cruzados entre utilizadores/viagens.

**Entrega:** duas contas podem partilhar uma viagem.

### Semana 4 — Itinerário

Detalhado nas Fases 5.2 a 5.9 (secção 6, "Fase 5").

- [x] CRUD de atividades e associação a dias.
- [x] Ordenação por hora e reordenação de atividades.
- [x] Ecrã de itinerário mobile e desktop (dispositivos nativos por validar).
- [x] Estados vazios, loading, erros e confirmação de ações.

**Entrega:** viagem com itinerário utilizável de ponta a ponta.

### Semana 5 — Localizações e mapa

- [ ] Guardar coordenadas de atividades.
- [ ] Integrar mapa com implementação compatível por plataforma.
- [ ] Filtrar marcadores por dia e abrir detalhe da atividade.
- [ ] Validar UX em ecrã pequeno e browser desktop.

**Entrega:** itinerário e mapa integrados.

### Semana 6 — Qualidade e deployment

- [ ] Publicar export web estático do Expo.
- [ ] Publicar API e configurar base de dados cloud.
- [ ] Configurar CORS, variáveis de ambiente e migrations.
- [ ] Testar fluxos completos em produção.
- [ ] Adicionar conta/viagem de demonstração sem dados reais.
- [ ] Documentar setup, stack, arquitetura, limitações e screenshots.

**Entrega:** demo pública e README apresentável.

### Semanas 7–8 — Polimento e robustez (buffer)

- [ ] Corrigir problemas encontrados nas builds Android/Web.
- [ ] Rever acessibilidade e responsividade.
- [ ] Adicionar testes E2E ou smoke tests dos fluxos críticos.
- [ ] Gerar APK de demonstração.
- [ ] Gravar GIF/vídeo curto para README e portefólio.
- [ ] Fechar issues críticas e etiquetar release `v1.0.0`.

**Entrega:** MVP pronto para mostrar numa entrevista.

---

## 9. Deployment gratuito (proposta inicial)

| Componente | Plataforma | Plano pretendido | Observações |
| --- | --- | --- | --- |
| Web Expo | **Vercel** | Hobby, gratuito | Projeto pessoal/não comercial; verificar quotas e regras |
| API Spring Boot | **Render** | Free Web Service, gratuito | Deploy via Docker; adormece após inatividade |
| Base de dados | **Neon** | Free PostgreSQL | Quotas de compute, armazenamento e rede |
| Código / CI | **GitHub + Actions** | Grátis dentro dos limites | Repositório e pipelines |
| Android | APK de demonstração | Sem publicação paga em loja | Distribuição direta para testes |
| iOS | Build para desenvolvimento/testes | Dependente dos requisitos Apple | Publicação/distribuição pública pode ter custos |

**Custo-alvo do MVP:** **0 €/mês**, desde que o uso se mantenha dentro das quotas e não sejam contratados serviços pagos. Não significa disponibilidade ou capacidade ilimitadas.

### Limitações e decisões operacionais

- **Render Free:** após cerca de 15 minutos sem tráfego, o serviço pode adormecer; o primeiro pedido após inatividade pode demorar significativamente. Evitar prometer um SLA.
- **Spring Boot no Render:** otimizar uso de memória e arranque; testar a imagem Docker no plano gratuito antes de assumir que será suficiente.
- **Neon:** rever limites de armazenamento, compute e transferência antes da publicação.
- **Vercel Hobby:** apenas para utilização pessoal/não comercial; se o projeto passar a produto comercial, reavaliar alojamento e plano.
- **Frontend Expo:** criar export web (`npx expo export --platform web`) e testar **refresh e deep links** nas rotas dinâmicas. Configurar rewrites/static export corretamente na Vercel.
- **CORS:** autorizar apenas origens necessárias em produção; credenciais e secrets nunca no bundle frontend.
- **Base de dados:** usar TLS e migrations Flyway no deployment, com estratégia de rollback/backup adequada aos limites do serviço.
- **Mapas:** verificar termos/licenças dos tiles e geocoding; não usar serviços gratuitos públicos como se fossem infraestrutura ilimitada.
- **Demo:** evitar expor dados reais; usar contas/viagens fictícias e mecanismo seguro de reset ou dados temporários.

### Endereços ilustrativos

```text
Web:     https://<nome-do-projeto>.vercel.app
API:     https://<nome-da-api>.onrender.com
GitHub:  https://github.com/<utilizador>/tripsync
```

---

## 10. Qualidade, testes e segurança básica

### Testes obrigatórios

- [ ] Criação de viagem com datas válidas/inválidas.
- [ ] Utilizador não membro não acede a viagem privada.
- [ ] Member não pode executar operações reservadas ao owner.
- [ ] Convite expirado, revogado, recusado ou já usado é rejeitado.
- [ ] Atividades não podem ser alteradas através do ID de outra viagem.
- [ ] Criação/edição/reordenação de atividades mantém integridade de dados.
- [ ] Migrações aplicam com sucesso numa base de dados limpa.
- [ ] Fluxo completo: criar viagem → convidar → aceitar → adicionar atividade.

### Engenharia de software

- [ ] DTOs de entrada/saída e validação com Bean Validation.
- [ ] Tratamento consistente de erros, sem divulgar stack traces.
- [ ] Logs úteis para diagnosticar falhas, sem tokens ou dados sensíveis.
- [ ] Configuração por ambiente e `.env.example` sem segredos.
- [ ] Pipeline CI: build, lint, testes e verificação básica de Docker.
- [ ] API documentada em OpenAPI e decisões arquiteturais em `docs/decisions/`.

---

## 11. Riscos e mitigação

| Risco | Mitigação |
| --- | --- |
| Tentar desenvolver demasiadas funcionalidades | Congelar o MVP e mover extras para V1.1/V2 |
| Componentes mobile não funcionarem na Web | Testar Web e Android desde a semana 1; usar adaptadores específicos |
| Mapas/geocoding ficarem caros ou limitados | Escolher fornecedor/licença cedo; começar com coordenadas e local manual |
| Backend gratuito ter arranque lento | Mostrar aviso discreto na demo e otimizar arranque; reavaliar hosting no futuro |
| Concorrência entre edições de vários membros | No MVP, definir regra simples de atualização; introduzir versionamento/optimistic locking quando necessário |
| Complexidade excessiva de autenticação | Preferir solução OIDC suportada e testar fluxos de convite autenticado |
| Offline sync aumentar muito o esforço | Só implementar depois de MVP estabilizado; começar por leitura offline |
| Incompatibilidade com iOS sem hardware Apple | Validar ao longo do desenvolvimento e usar testes/builds suportadas pelo ecossistema Expo |

---

## 12. Critérios de conclusão do MVP (Definition of Done)

O **TripSync v1.0** estará pronto para o portefólio quando:

1. Um utilizador conseguir abrir a demo no browser, autenticar-se e criar uma viagem.
2. Conseguir convidar outro utilizador, que aceita o convite e acede à viagem.
3. Ambos conseguirem criar e alterar atividades num itinerário por dias.
4. Os locais com coordenadas aparecerem no mapa.
5. O mesmo frontend funcionar de forma utilizável no browser e em Android; iOS permanece plataforma suportada, sujeita a validação/build própria.
6. A API não permitir acesso não autorizado a viagens de terceiros.
7. O código estiver versionado, com testes a passar em CI e instruções locais reproduzíveis.
8. Houver uma **demo web pública**, screenshots e uma explicação clara das escolhas técnicas.

### O que apresentar a recrutadores

- Link da demo web.
- Repositório GitHub organizado.
- Vídeo de 60–90 segundos com o fluxo criar → convidar → planear → mapa.
- Diagrama simples da arquitetura e das entidades.
- 2–3 decisões técnicas justificadas (monólito modular; frontend multiplataforma; gestão de convites/permissões).
- Testes automatizados com evidência de CI.

---

## 13. Primeiras tarefas concretas

1. Criar o repositório `tripsync` e guardar este ficheiro como `PLAN.md`.
2. Criar o projeto Expo com TypeScript e confirmar que abre no browser e no Android.
3. Gerar o projeto Spring Boot com Web, Validation, Security, JPA, PostgreSQL e Flyway.
4. Subir PostgreSQL localmente via Docker Compose.
5. Implementar `/health` e ligar o frontend à API local.
6. Esboçar os ecrãs "As minhas viagens", "Criar viagem" e "Itinerário".
7. Definir a estratégia de autenticação e criar as primeiras migrações.
8. Abrir as issues da Semana 1 no GitHub e começar pela primeira vertical slice: **criar e listar viagens**.

---

## 14. Referências oficiais consultadas

- Expo — Publicar para Web: https://docs.expo.dev/guides/publishing-websites/
- Expo Router — Static rendering: https://docs.expo.dev/router/web/static-rendering/
- Vercel — Hobby Plan: https://vercel.com/docs/plans/hobby
- Render — Free services: https://render.com/docs/free
- Render — Java hosting: https://render.com/hosting/java
- Neon — Free plan: https://neon.com/blog/neon-free-plan-1-gb-per-project

> **Nota:** planos gratuitos, quotas, preços e requisitos de publicação podem mudar. Confirmar novamente antes de criar recursos de produção.

---

## 15. Limitações e dívida técnica (revisão da Fase 5.9, atualizada no fecho da Fase 5, da 6.6, da 6.7C e na 6.8)

Lista única e priorizada, verificada contra o código na 5.9. As secções por fase (6) guardam o contexto de cada decisão. Estar listado não implica implementar já.

### Necessário antes de produção

1. **Validação em Android e iOS reais.** Não há builds nativas (`ios/`, `android/`, `eas.json`) nem validação em dispositivo; inclui teclado, diálogos, menus ancorados e deep links.
2. **Entrega real de emails de convite** (hoje `NoopInvitationNotifier`: nada é enviado).
3. **CI.** Não existe nenhum workflow; as suites só correm localmente.
4. **PostgreSQL 17.** O Docker Compose e o Testcontainers usam `postgres:17-alpine`, mas a validação da 5.9 foi feita em PostgreSQL 18, sem Docker. Correr a suite completa em 17.
5. **Limite de corpo dos pedidos.** Só as atividades e a criação de convites limitam o corpo. Os restantes (`@RequestBody` em viagens, perfil, username e transferência) não têm limite explícito para um utilizador autenticado; limitar no proxy ou na aplicação. O suporte multipart do Spring continua ligado por omissão, sem nenhum endpoint de upload: um utilizador autenticado pode fazê-lo ler até aos limites por omissão antes do controlador (apontado na revisão, não reproduzido); desligar (`spring.servlet.multipart.enabled`).
6. **Throttles distribuídos** antes de haver mais de uma instância (hoje contadores em memória, por instância).
7. **Eliminação de contas e ciclo de vida da conta:** não existe; as FKs para `users` não têm cascade (`trips`, `trip_members`, convites, `activities.created_by`, dados financeiros, lápides da V14, `checklists` e `checklist_items`).
8. **`users.email` desatualizado** após mudança de email no Supabase (afeta só a verificação `already_member` do dono; ver 4.3B-3).
9. **Publicação:** não há Dockerfile, deployment nem documentação OpenAPI.
10. **Geoapify (antes de uso comercial):** a permissão de guardar resultados está nas páginas do produto e não nos termos, e as "limitações" do uso comercial no plano gratuito não estão definidas. Obter confirmação escrita (armazenamento, limitações, estabilidade do `place_id`). GDPR e acordos de tratamento de dados dos fornecedores não foram analisados.
11. **Atribuição dos dados de localização:** mostrar a atribuição de cada fonte (OpenStreetMap, GeoNames) e do mapa onde os dados aparecerem.
12. **Capas (Unsplash), antes de um lançamento público:** política de privacidade publicada, revisão de licenças, confirmação escrita sobre guardar metadados, entrega fiável do evento de download e aprovação "Production" (ver 6.7B, secção 6).
13. **Mapa Web antes de produção:** revisão de privacidade do fornecedor de tiles (recebe os dados normais de rede e a zona vista), confirmação das licenças e condições do OpenFreeMap (sem SLA), do OpenMapTiles e do OpenStreetMap, e validação em dispositivos reais, incluindo gestos (dois dedos, deslizar a tira de dias).
14. **Mapas nativos (6.5B):** Android e iOS não têm mapa; compilação e renderização nativas por verificar, incluindo a remoção das permissões de localização.
15. **Origem dos dados de localização:** depois de remover o pin ou mudar a morada, o nome e a morada vindos da pesquisa ficam sem registo da origem nem crédito.
16. **Unsplash+:** não está estabelecido se a API devolve fotografias Unsplash+ nem se são elegíveis; confirmar licenças.
17. **Quotas dos fornecedores:** os contadores do Geoapify e do Unsplash são em memória, por instância; é preciso proteção persistente ou distribuída.
18. **Firefox, Safari e leitores de ecrã:** sem validação.
19. **Privacidade e licenças dos fornecedores:** política de privacidade publicada e revisão de privacidade e licenças (Geoapify, OpenFreeMap, Unsplash).
20. **Dados financeiros (Fase 7):** a revisão de privacidade e a futura eliminação de contas têm de abranger participantes, despesas e liquidações; os convidados não têm gestão nem ligação a contas.
21. **UI de despesas e pagamentos (7.4 a 7.7B):** sem paginação nem virtualização (montagem em lotes; abrir "Record payment" com 500 participantes demora cerca de 2 s) e sem compressão de respostas (até 4,25 MB no pior caso); desempenho não medido num telemóvel; validação nativa e em dispositivos do teclado decimal, calendário, diálogos e armazenamento das submissões por confirmar.
22. **Fluxos financeiros por validar manualmente:** recuperação de submissões por confirmar, aviso de pagamento semelhante, conflitos de definições e de despesas, divisão exata. Só têm testes automáticos e Chrome sem interface.
23. **Limites conhecidos da 7.7B:** os marcadores de uma viagem apagada ficam no dispositivo; uma escrita de definições atrasada pode aplicar-se depois de a app dizer que não foi gravada, se nada mais mudou; um proxy não pode reenviar `POST` por si.
24. **Bloqueio de publicação — capacidade de cancelamentos (7.7B):** com 500 cancelamentos por viagem, conta e tipo, uma submissão nunca registada não pode ser resolvida: fica por resolver e impede novas desse tipo nesse dispositivo. Limpar o armazenamento **não** é solução: esquece a chave sem impedir que o pedido original atrasado seja registado. Tirar ou subir o limite não é proporcionado (armazenamento sem fim, ou o mesmo problema mais tarde). Candidato: uma geração por conta enviada em cada criação, que cancele todas as chaves anteriores com um só número (muda o contrato de criação).
25. **Reservas — contorno da validação do URL:** um último rótulo hexadecimal (`0x1`) passa a recusa de endereços IP, no frontend e no backend. Um navegador pode interpretar um anfitrião assim como endereço IPv4. O servidor nunca obtém o URL; o risco é um membro abrir um link partilhado por outro. Corrigir nos dois lados, com testes.
26. **Dados sensíveis em memória após perder o acesso:** com um diálogo aberto, a página atrás (esbatida e inativa) mostra a última lista até se sair; a navegação Web mantém o ecrã anterior montado, inerte e tapado; os resultados de escritas ficam na cache de mutações alguns minutos. A remoção da cache só apanha entradas que nenhum ecrã está a ler. Desde a 10.3, quando o fluxo ao vivo está aberto, as páginas são substituídas e a cache da viagem removida de imediato; o acima mantém-se quando não há fluxo (separador escondido, ligação em baixo). Rever antes de publicar: apagar de imediato referência, link e notas quando o acesso termina.
27. **Autopreenchimento nas reservas:** os campos de referência de confirmação, link e notas não fixam o autopreenchimento do browser ou do sistema, que pode guardar ou sugerir esses valores. Endurecer e validar em browsers e dispositivos.
28. **Validação em falta das reservas (Fase 9):** sem validação manual, em telemóvel, nativa ou com leitor de ecrã (Chrome sem interface e testes automáticos apenas); PostgreSQL 15 a 17 por verificar para a V16; criação sem idempotência nem deteção de duplicados; desempenho com 200 reservas medido só neste PC (lento com CPU 4x).
29. **Bloqueio de publicação — tempo real por validar no alojamento (10.2):** o fluxo SSE nunca foi testado no Render nem atrás de um proxy. A documentação do plano gratuito do Render não diz como o SSE conta contra a suspensão após 15 minutos sem tráfego de entrada (acordar demora cerca de um minuto). Validar no serviço real: entrega sem buffering, batimentos, duração máxima, comportamento em deploys e na suspensão. Se houver Nginx (não faz parte do repositório): `proxy_buffering off`, `proxy_cache off`, `gzip off`, `proxy_http_version 1.1`, cabeçalho `Connection` vazio e `proxy_read_timeout` acima do batimento.
30. **Tempo real numa só instância (10.2):** com duas instâncias do backend os eventos perdem-se entre elas. Antes de escalar, usar `LISTEN/NOTIFY` do PostgreSQL (ligação direta, sem pooler) ou Redis.
31. **Tempo real por validar em nativo (10.3, 10.4):** streaming com `expo/fetch`, cancelamento, segundo plano e a tolerância de 10 s em Android e iOS só têm testes com substitutos; sem telemóvel nem leitor de ecrã (o aviso do pagamento semelhante com o teclado aberto num ecrã pequeno também está por verificar; pode ficar cortado). Ocultar o separador foi simulado no Chrome. Em HTTP/1.1 o browser limita a 6 ligações por origem (cada separador visível usa uma).
32. **Tempo real — limite de 5 fluxos por conta (10.4, mitigado):** o servidor passou a detetar fluxos fechados quando a conta pede outro; 10 trocas de separador já não abrem fluxos novos e 21 aberturas seguidas de viagens deram todas 200. Resta: cinco fluxos que desaparecem ao mesmo tempo e um pedido 200 ms depois ainda dá 429 (a app espera os 30 s do `Retry-After`); atrás de um proxy que mantenha a ligação aberta a deteção não ajuda; sem pedidos novos, um cliente morto só é detetado em até dois batimentos (cerca de 40 s). O limite conta todos os dispositivos.
33. **Tempo real — limitações do cliente (10.4):** o aviso só aparece na página da viagem (os diálogos tapam-no); a viagem e a secção ativa podem ser lidas duas vezes quando o `ready` demora ou ao voltar a um separador após mais de 10 s; retirar avisos temporários reinicia a fila de anúncios do leitor de ecrã; uma página aberta por baixo de um diálogo, por endereço direto, mostra "Loading trip" até o diálogo fechar (anterior à 10.4). Sem teste unitário: botões "Show changes" da despesa e "Show current values" da moeda, e a disposição do aviso compacto (verificada no browser).
34. **Detalhes da viagem sem versão (10.3):** continuam "último a gravar ganha"; com atualizações ao vivo, o formulário de edição aberto passa a usar a leitura mais recente como base sem avisar.

35. **Rotas — termos do fornecedor (bloqueio de publicação):** os termos da Geoapify nada dizem sobre guardar ou reter rotas; incluir a cache de 24 h na confirmação escrita do ponto 10, com as limitações do plano gratuito para uso comercial. A atribuição (`Powered by Geoapify`, `© OpenStreetMap contributors`) é mostrada pela interface desde a 11.3. A política de privacidade tem de referir que coordenadas de atividades são enviadas à Geoapify.
36. **Rotas — limites conhecidos (11.2):** quotas e cache em memória, por instância; sem trânsito em tempo real nem fusos horários nos avisos; cobertura e qualidade só verificadas em seis percursos urbanos curtos; o custo dos pedidos falhados e "sem rota" não está documentado (contam como um crédito estimado); a classificação de "sem rota" depende do texto do 400 do fornecedor. Um pedido pode ocupar uma thread até cerca de 17 s (mais do que os 15 s por omissão do frontend). Junto a um limite, com o ritmo congestionado, um crédito reservado por um pedido que ainda espera pode fazer outro receber `DAILY_LIMIT` ou `USER_LIMIT` com uma espera longa, mesmo que depois seja devolvido; um erro local antes do envio (`CLIENT_SETUP`) continua contado. As entradas expiradas da cache nunca são servidas, mas ficam em memória até à escrita seguinte. Percursos muito longos não foram testados: podem passar os 2 MiB (`PROVIDER_ERROR`), e a geometria simplificada pode desviar mais de 1 km.
37. **Transportes públicos sem fornecedor:** nem `transit` nem `approximated_transit` da Geoapify servem como horários. A 11.4 tem de provar um fornecedor antes de qualquer integração. A 11.4A não encontrou nenhum com condições verificadas; a integração nativa foi adiada (aprovado, 2026-12-05). Fica a ligação para o Google Maps; HERE, Amazon Location Service e MOTIS são candidatos futuros.
38. **Entrada com Google por validar ao vivo (11.3B):** o utilizador confirmou manualmente que a entrada funciona; os outros cenários ao vivo não foram verificados. Antes de publicar: configurar os URLs de produção, verificar o ecrã de consentimento da Google (estado de publicação, domínio, política de privacidade e termos), confirmar a ligação de identidades com uma conta de email já confirmada e testar Firefox e Safari. A política de privacidade tem de referir a Google como fornecedor de identidade.
39. **Recuperação de password — confirmações antes de publicar (11.3C):** o utilizador confirmou manualmente que o fluxo funciona ao vivo; os cenários individuais não foram registados como verificados. Antes de publicar: acrescentar `/reset-password` (desenvolvimento e produção) às Redirect URLs, confirmar que o modelo do email mantém `{{ .ConfirmationURL }}`, configurar SMTP próprio (o incluído só envia à equipa do projeto), verificar o efeito de verificadores de links nos emails e as definições de alteração de password do projeto. Confirmar ao vivo o sign-out global depois da mudança (outro dispositivo deixa de renovar a sessão; contas de email e Google) e o tempo de expiração dos JWT: até expirarem, o backend continua a aceitar os já emitidos.
40. **Transportes públicos — condições de publicação (11.4A; só se forem integrados):** termos escritos que permitam uso comercial e a apresentação junto do mapa (incluindo, se for o caso, o desenho das linhas); atribuição das fontes e operadoras; política de privacidade atualizada; controlo de gastos. Com MOTIS alojado por nós: licença de cada feed, atualização automática com alarme de expiração e alojamento validado.
41. **IA — serviços pagos obrigatórios (12.1):** os termos da Gemini API só permitem serviços pagos quando a aplicação é disponibilizada a utilizadores do EEE, Suíça ou Reino Unido. Antes disso: aprovar a faturação, configurar controlo de gastos e aceitar os termos de tratamento de dados; confirmar também a cláusula de uso profissional e não de consumo. Até lá a IA fica desligada em qualquer publicação.
42. **IA — idade mínima (12.1):** a Gemini API não pode ser usada numa aplicação dirigida a menores de 18 anos ou provavelmente acedida por eles. O TripSync não tem regra nem verificação de idade.
43. **IA — privacidade e transparência (12.1):** a política de privacidade e os termos têm de cobrir o fornecedor de IA (dados enviados, retenção, localização) e a interface tem de identificar o que é sugestão. Os deveres de transparência do AI Act não foram analisados.
44. **IA — quotas persistentes (12.1):** os limites de pedidos e de tokens propostos são em memória, por instância; não são um limite de gastos. Persistir antes de uso público pago.
45. **Geoapify Places (12.1):** confirmar atribuição, armazenamento e uso comercial desta API, ainda não usada (alarga o ponto 10).
46. **IA — qualidade por validar (12.1):** a cobertura dos locais candidatos e a qualidade das sugestões só se conhecem depois da avaliação ao vivo da 12.3.

### Melhorias de produto

- Voltar ao endereço pedido depois de iniciar sessão (um link aberto sem sessão, incluindo de convite, leva a "As minhas viagens").
- Colaboração em tempo real (Fase 10): integrada e testada sob carga local (10.4); faltam a validação em nativo, atrás de proxy e no alojamento.
- Idempotência na criação de atividades: após um resultado incerto, repetir à mão pode duplicar (a app pede confirmação).
- Arquivar viagens.
- Pesquisa de usernames e deduplicação de convites entre identidades.
- Paginação (viagens até 200, convites recebidos até 100, membros até 50).

### Dívida técnica não bloqueante

- **Checklists perto dos 500 itens (8.3):** montagem em lotes sem virtualização; com o CPU 4x mais lento há tarefas até cerca de 220 ms (8.4: `memo` nos cartões, ganho modesto; sem virtualização). Medir num telemóvel real.
- **Teste de tempo real intermitente (observado na 11.2):** `TripEventsHttpTest.streamsReadyChangesAndHeartbeatsWithUnbufferedHeaders` falhou uma vez numa suite offline completa, por faltar `Cache-Control: no-store` na resposta do fluxo (o `X-Accel-Buffering` estava presente). Passou nas repetições (3 e depois 8) e nas corridas completas. O contexto do teste não carrega código de rotas nem de pesquisa e a 11.2 não alterou o tempo real nem a segurança: não há regressão atribuível à 11.2. Causa provável, não confirmada: corrida entre a thread que escreve o fluxo e a escrita dos cabeçalhos do Spring Security, o que também poderia acontecer em produção. A Fase 10 não foi reaberta; investigar (por exemplo, definir o cabeçalho explicitamente na resposta).
- **Rotas na interface (11.3):** a validação nativa (linhas de deslocação, menus, ligações externas) e em dispositivos continua por fazer; não há mapa nativo. As escolhas de modo perdem-se ao fechar a app. Com a geometria simplificada, percursos muito longos podem desviar da estrada no mapa. As ligações externas enviam ao Google Maps as coordenadas das duas atividades quando o utilizador as segue: a política de privacidade tem de o referir.
- **Desempenho do itinerário perto das 500 atividades:** nada é virtualizado; "Unscheduled" e "Outside trip dates" desenham todos os cartões, `ActivityCard` não é memoizado e o cálculo de subir/descer é quadrático num grupo grande. Não medido.
- **Os bloqueios de membros e convites perdem-se se a página da viagem for substituída** (abrir outra viagem e voltar) com um pedido em curso: o botão volta a ficar ativo. O servidor continua a validar cada pedido; as escritas do itinerário, apagar e sair não têm este problema.
- Apagar uma viagem não remove da cache os membros e convites (sair remove); ficam só em memória, na mesma conta.
- Faixas de erro do itinerário e da recusa ao apagar mantêm-se ao trocar de secção ou de dia, até à ação seguinte.
- Voltar a entrar sem passar por um "Aceitar" confirmado nesta app (outro dispositivo ou separador, ou uma resposta de aceitação perdida) pode ainda mostrar o "Trip not found" guardado até à nova leitura e, na secção Members, o aviso de viagem inacessível. Passa após uma leitura com êxito. O mesmo pode acontecer, numa janela muito estreita, se uma leitura iniciada antes de aceitar responder `404` depois.
- Os testes de corrida entre escritas de atividades e saída/remoção de membros simulam a remoção em SQL em vez de chamar os endpoints.
- Com a cache do Jest vazia, o primeiro teste de alguns ficheiros (`ToastProvider`, `AlertProvider`) pode passar o limite de 5 s; acontece também sem a 5.10C e passa na execução seguinte.
- Teste possivelmente instável em `usernameChange.test.tsx` (uma falha única, não reproduzida).
- Capas (6.8): escolher a mesma fotografia que está gravada mas ilegível não a corrige (remover primeiro). Uma recusa com `Retry-After` que chegue depois de fechar o diálogo não é memorizada (o servidor continua a limitar).
- Carregamento das imagens: os cartões carregam todas as capas de uma vez (sem lazy loading).
- Os resultados de pesquisa de locais ficam em memória até 5 minutos, mesmo depois de sair da viagem (apagados ao mudar de conta).
- Dependências: avisos moderados de `glob` e `minimatch` em ferramentas de build e testes (6.8); rever na próxima atualização.
- Capas (6.7B): o evento de download do Unsplash pode perder-se (uma tentativa, sem repetição) e os contadores de quota são em memória; ver 6.7B, secção 6.
- Aviso do Jest sobre um worker que não termina. Causa provável, não confirmada: `logoutNavigation.test.tsx` não limpa o `QueryClient`.
- O filtro de formulários está desligado (5.9): um endpoint futuro que aceite formulários em `PUT`/`PATCH`/`DELETE` tem de tratar o corpo explicitamente.

### Acessibilidade e consistência visual (depois da 5.10)

- Nativo: os menus não movem nem devolvem o foco; leitores de ecrã, escala de letra e alvos de toque por validar em dispositivo.
- Calendário sem semântica de grelha, com um ponto de tabulação por dia; colunas abaixo de 44 px em ecrãs estreitos (5.10, acima).
- Campo de país: não é um `combobox` ARIA e as sugestões podem não ser alcançáveis por Tab (indicado pelo código, por confirmar).
- Na Web, um menu fechado por mudança de dados ou permissões nem sempre devolve o foco.
- Só as faixas marcadas com `announce` usam a região permanente; outras criadas já com o texto podem não ser anunciadas. Por validar com leitor de ecrã, incluindo anúncios durante um diálogo.
- Os títulos do browser não incluem o nome da viagem.
- Nomes truncados numa linha (membros, convites, cartões de viagem) não se leem por inteiro no ecrã.
- Duas marcas diferentes (barra lateral e entrada), por decisão.
- A validação manual na Web (fecho da 5.10) não regista Firefox, Safari, leitores de ecrã nem zoom a 200–400 %. Não há declaração de conformidade WCAG.
- Distintivos redondos e círculos de ícones continuam a ter várias implementações locais.
- **Diálogos e barra de separadores no telemóvel (registado no fecho da Fase 10):** os diálogos de reservas, checklists e orçamento tapam a barra inferior; os de atividade, despesa, pagamento, moeda, capa, convite e edição da viagem deixam-na visível (os confirmados no código bloqueiam-na). Uniformizar num polimento global da interface.

---

## 16. Direção de produto e roadmap proposto

**Direção:** o Wanderlog como referência de produto e UX (sem o clonar), identidade visual própria do TripSync, mobile-first e responsivo, interfaces minimalistas e planeamento colaborativo, sobretudo para grupos de amigos.

As fases seguintes são **provisórias, não estão implementadas** e precisam de aprovação antes de começar. Substituem a ordem indicada em V1.1, V1.2 e V2 (secção 2) e nas semanas 5–8 (secção 8).

| Fase | Tema |
| --- | --- |
| 6 | Mapas e locais (em curso; ver Fase 6 na secção 6) |
| 7 | Despesas e orçamento (fechada para desenvolvimento; ver Fase 7 na secção 6 e bloqueios na secção 15) |
| 8 | Checklists colaborativas (fechada para desenvolvimento; ver Fase 8 na secção 6) |
| 9 | Reservas e marcações (fechada para desenvolvimento; ver Fase 9 na secção 6 e bloqueios na secção 15) |
| 10 | Colaboração em tempo real (fechada para desenvolvimento; ver Fase 10 na secção 6 e bloqueios na secção 15) |
| 11 | Rotas e transportes públicos (11.3 e 11.3B à espera de aprovação; transportes nativos adiados; 11.5 implementada e verificada localmente, à espera de aprovação final; ver Fase 11 na secção 6) |
| 12 | Planeamento inteligente de viagens (até 12.2B.1 fechadas; 12.2C à espera de aprovação final; 12.3A e 12.3B aprovadas para desenvolvimento, sem validação real; ver Fase 12 na secção 6) |
| UX | Refinamento de UX, design system e movimento (UX.1 a UX.5 fechadas; UX.6 e UX.6.1 fechadas para desenvolvimento; UX.7, UX.8 e UX.8.1 aprovadas para desenvolvimento em 2026-12-09, não para produção; a 12.3C em pausa; ver «Fase UX» no fim desta secção) |
| 13 | Produção e lançamento (13.1 arquitetura feita e 13.2 contentorização implementada e verificada localmente, ambas à espera de aprovação; 13.3 a 13.8 propostas; ver «Fase 13» no fim desta secção) |

**Rotas e transportes públicos:** o backend a pé e de carro (11.2) e a interface com mapa e ligações externas (11.3) existem. Os transportes públicos nativos (11.4) estão adiados, com HERE, Amazon Location Service e MOTIS como candidatos futuros; a integração e QA (11.5) foi feita (2026-12-15) e aguarda aprovação final, com a Geoapify real, dispositivos e leitores de ecrã por verificar; linhas, paragens e horários não estão disponíveis.


### Fase 13 — Produção e lançamento (13.1 arquitetura feita em 2026-12-15 e 13.2 contentorização feita em 2026-12-16, à espera de aprovação; primeira implementação em cloud feita em 2026-12-17, ver abaixo; 13.3 a 13.8 não concluídas)

**13.1 — Arquitetura de implementação em produção** (só investigação; relatório `D:\tmp\tripsync-phase-13.1-report.md`; sem compras, aprovisionamento, implementação, alterações ao código de produção, dependências, pedidos a fornecedores, leitura de credenciais, alterações à `tripsync_dev`, commits nem ramos). Medição local descartável: o backend real com `-Xmx384m` ficou em 357 MB em repouso e 435 MB com 50 utilizadores, 1000 atividades, 50 fluxos SSE e 800 leituras (~1000 pedidos/s localmente); é um limite inferior em Windows, **não prova** que 4 GB chegam: a medição real é a 13.3.

- **Arquitetura proposta:** um VPS Ubuntu europeu (alvo 2 vCPU, 4 GB, 40 GB NVMe; OVHcloud VPS-1 preferido, Oracle Always Free alternativa, preços e termos por verificar), Docker Compose, Nginx (HTTPS, exportação estática do Expo com *fallback* para `index.html`, `/api` para o backend, SSE sem *buffering*, cabeçalhos de segurança, limites por IP), Spring Boot, PostgreSQL no mesmo VPS, Supabase Auth e Google OAuth existentes, GitHub Actions (CI, imagens no GHCR, implementação por SSH com ambiente protegido), cópias de segurança cifradas e externas, IA desligada. Uma só origem (`/api` sob a origem da aplicação). Sem Kubernetes, Redis nem serviços adicionais. Imagens construídas na CI, nunca no VPS.
- **Estado atual:** não existe Dockerfile, Nginx nem CI; o `docker-compose.yml` só tem a base de dados e publica a porta 5432; o perfil `prod` é mínimo (sem cabeçalhos reencaminhados, sem porta de gestão separada). A aplicação é configurada por variáveis de ambiente, tem migrações Flyway só para a frente e SSE limitado (200 fluxos, 5 por utilizador).
- **Controlo de custos:** os limites atuais são em memória e por instância (um reinício repõe-nos). Proposta: registo de consumo em PostgreSQL com reserva atómica antes de cada chamada e **falha fechada** (se o registo não responde, a chamada ao fornecedor é recusada), mantendo os limites de ritmo em memória; tetos do lado dos fornecedores como limite real; sem Redis.
- **Cópias de segurança:** `pg_dump` noturno cifrado (`age`/GPG) para armazenamento externo, retenção 7 diárias / 4 semanais / 3 mensais, RPO 24 h, restauro testado antes do lançamento e mensalmente (RTO < 2 h); migrações compatíveis com a versão anterior (expandir/contrair) e despejo antes de cada implementação para reverter.
- **Bloqueios de lançamento público:** esclarecimento escrito da Geoapify; política de privacidade, termos, eliminação e exportação de conta; controlo de custos persistente; HTTPS, HSTS e CSP (a sessão fica no armazenamento do browser); SMTP próprio e configuração de produção do Supabase, nunca verificados ao vivo; cópias restauradas com sucesso; condições do OpenFreeMap público e da produção do Unsplash; avaliação humana da relevância das sugestões; browsers e dispositivos por verificar; sem limite de pedidos anónimos à frente.
- **Sequência proposta:** **13.2** contentorização e pilha local semelhante à produção (Dockerfiles, Nginx, `compose.prod`, endurecimento do perfil `prod`); **13.3** VPS, endurecimento e medição (só após aprovação de compra); **13.4** controlo de custos persistente; **13.5** cópias de segurança, restauro e reversão; **13.6** Supabase de produção, Google OAuth e SMTP, com verificação ao vivo; **13.7** CI/CD; **13.8** legal, privacidade, endurecimento final, CSP em vigor, monitorização e lançamento restrito.
- **Decisões que precisam de aprovação:** VPS único com PostgreSQL local e RPO/RTO acima; fornecedor, região e compra; uma só origem e domínio; projetos Supabase separados; destino, ferramenta e guarda da chave das cópias; registo de consumo em PostgreSQL; GHCR e GitHub Actions com aprovação manual; aceitar OpenFreeMap, Unsplash e Geoapify no lançamento; âmbito (só web, registo aberto ou por convite); posição legal e retenção.


**Decisão do dono (2026-12-16) que substitui a arquitetura de VPS pago da 13.1:** o TripSync é um projeto de portfólio e o custo recorrente deve ser **zero** sempre que possível. Nada pago, nenhuma subscrição nem *upgrade* de faturação está autorizado; a IA (Gemini) continua desligada. Estado da infraestrutura: repositório público; *frontend* já implementado no Vercel Hobby (`https://tripsync-frontend-omega.vercel.app`, raiz `frontend`, exportação estática do Expo, reescritas SPA) e início de sessão com Google testado até ao redirecionamento (o ecrã mostra «Could not load your account» porque o backend ainda não existe; o fluxo de autenticação completo em produção **não** foi validado); backend previsto no **Oracle Cloud Free Tier** (região `eu-madrid-3`, `VM.Standard.A1.Flex` ARM64, Ubuntu 20.04 escolhido pelo dono), com a rede já criada em Terraform mas **sem VM** (falta de capacidade do anfitrião e limites de pedidos; 1 OCPU e 6 GB, depois 4 GB, falharam; 1 OCPU e 1 GB está em avaliação). **Atualização do dono (2026-12-16):** a VM Oracle continua bloqueada mesmo com 1 OCPU / 1 GB; a arquitetura preferida passa a ser o **Northflank Developer Sandbox** (`nf-compute-20`: 0,2 vCPU partilhado, 512 MB, uma instância sempre ativa, Europa Oeste/Londres, HTTPS gerido à entrada, sem Nginx) com um **Aiven Free PostgreSQL** já aprovisionado (1 CPU, 1 GB RAM, 1 GB, **máximo 20 ligações**, **PostgreSQL 18.7**; o desenvolvimento local e o Compose usam 17). O Vercel e o redirecionamento inicial do Google OAuth já funcionam. Três arquiteturas, **a mesma imagem e o mesmo código** (muda só a configuração): **A (preferida)** Vercel + VM com 4 a 6 GB + Spring Boot, PostgreSQL 17 e Nginx em Docker na mesma VM + Supabase Auth externo; **B (VM de pouca memória)** Vercel + VM com 1 a 2 GB + Spring Boot e Nginx + PostgreSQL externo + Supabase Auth externo; **C (arquitetura preferida; a compatibilidade com Oracle mantém-se mas a Oracle deixa de ser dependência)** Vercel + Northflank (Spring Boot, HTTPS gerido) + Aiven Free PostgreSQL 18 + Supabase Auth externo.

**13.2 — Contentorização e preparação da implementação (implementada e verificada localmente em 2026-12-16, à espera de aprovação; relatório `D:\tmp\tripsync-phase-13.2-report.md`; sem commits, ramos, implementação pública, aprovisionamento Oracle, DNS, certificados reais, alterações ao Vercel, ao Supabase ou à `tripsync_dev`, nem chamadas a fornecedores reais):**

- **Backend em contentor:** `backend/Dockerfile` (Java 21, Maven Wrapper em duas fases, tempo de execução só com JRE Alpine, utilizador não *root* 10001, camadas do jar, encerramento gracioso, `HEALTHCHECK`, etiquetas OCI, imagens de base fixadas por *digest*, `linux/amd64` e `linux/arm64` do mesmo ficheiro; a fase Maven corre sempre na arquitetura de quem constrói). `.dockerignore` por lista de permissões (contexto: 374 ficheiros, nenhum `.env`, chave ou jar). `project.build.outputTimestamp` fixo e `deploy/scripts/build-image.sh` (etiqueta exata `<versão>-<sha do git>`, recusa árvore suja, `SOURCE_DATE_EPOCH`; nunca `latest`). Sem GraalVM nem *native image*.
- **`docker-compose.prod.yml`** (separado do `docker-compose.yml` de desenvolvimento, que não foi alterado): `backend`, `nginx` e `db` opcional (perfil `local-db`); rede `edge` e rede `data` **interna**; só o Nginx publica portas (80/443); PostgreSQL e as portas 8080/8081 nunca são publicados; sistemas de ficheiros só de leitura, capacidades removidas, `no-new-privileges`, limites de memória/CPU configuráveis (sem *swap* no backend), rotação de registos, `restart: unless-stopped`, dependências por saúde (`depends_on ... required: false` para o modo de base de dados externa). `deploy/production.env.example` só com *placeholders*; `deploy/profiles/vm-4gb.env` e `vm-1gb-external-db.env`.
- **Perfil `prod` que falha em segurança** (`application-prod.yml` + `ProductionConfigGuard`, que corre antes de qualquer *bean*): sem valores por omissão para base de dados, Supabase e CORS; `DB_SSL_MODE` obrigatório e só `verify-full` (ou `disable` para um anfitrião interno de uma só etiqueta, como `db`, ou *loopback*); CORS só com origens `https://` exatas; Supabase `https` e chave publicável; *pool* HikariCP configurável (milissegundos), `server.shutdown=graceful`, cabeçalhos encaminhados só do *proxy*, cabeçalhos de 16 KB e corpos de 64 KB, Flyway estrito e só para a frente, porta de gestão separada em 127.0.0.1 só com `health` (sem detalhes). **Defeito encontrado e corrigido pelo teste de arranque:** as durações do Hikari estavam em formato `10s` mas esse componente espera milissegundos. O teste existente `ApplicationLoggingConfigTest` apanhou também duas entradas minhas (`include-stacktrace`, `org.hibernate.SQL`), removidas sem enfraquecer o teste.
- **Nginx** (`deploy/nginx/`): HTTPS 1.2/1.3 com certificados montados (`fullchain.pem`/`privkey.pem`), redirecionamento, caminho ACME e `/healthz` em HTTP, anfitriões desconhecidos recusados, HSTS configurável (300 s por omissão), `X-Forwarded-For` substituído pelo endereço real, métodos limitados, `/actuator/**` e tudo fora de `/api/` é 404; SSE (`/api/v1/trips/{uuid}/events`) sem *buffering*, *cache* nem compressão, leitura 120 s (batimento de 20 s, vida máxima de 30 min no backend), limites de 25 fluxos e 20 pedidos/s por endereço; REST com 60 s, 64 KB, 40 ligações.
- **Revisão do frontend (Vercel), sem nova implementação:** `src/api/config.ts` já **não** cai para `http://localhost:8080` num pacote de produção (lança um erro que nomeia a variável, sem o valor; o literal nem chega ao pacote; verificado na exportação); `frontend/scripts/check-public-env.mjs` falha o **próximo** *build* do Vercel se `EXPO_PUBLIC_API_URL` faltar, não for `https` ou for `localhost`, se o URL/chave do Supabase não forem válidos ou se uma variável pública parecer um segredo; `scan-export.mjs` verifica a exportação; `vercel.json` passa a deixar 404 reais para ficheiros em falta (`/_expo/`, `/assets/`, `/maplibre-gl/`, qualquer caminho com extensão) e acrescenta quatro cabeçalhos estáticos. **A configurar na fase de implementação (nada foi alterado ao vivo):** definir `EXPO_PUBLIC_API_URL` no Vercel antes do próximo *build*; origem do Vercel em `CORS_ALLOWED_ORIGINS`; CSP (`connect-src` para API, Supabase e estilo/mosaicos do mapa, `worker-src blob:`, `img-src` do Unsplash) só depois de um ensaio em modo de relatório.
- **Medição de pouca memória (imagem real, PostgreSQL 17 real, `--memory` = `--memory-swap`, `--cpus 1`, Linux, `amd64` nativo; x86-64 num i7-8700K em WSL2, cgroup v1):** o RSS em repouso é ~275 a 357 MiB e o pico sob esforço (30 utilizadores, 1000 atividades, 60 fluxos SSE, 16 trabalhadores) 318 a 435 MiB; 512 MiB, 640 MiB, 768 MiB e 1 GiB funcionam sem erros, sem fluxos perdidos e sem mortes por OOM; 200 fluxos SSE cabem em 512 MiB (pico 351 MiB). **A memória nativa, não o *heap*, é o limite:** uma configuração com *metaspace* de 112 MiB parou com `OutOfMemoryError: Metaspace` (136 MiB bastou; o conjunto vivo do *heap* é ~52 MiB). Com 1 OCPU, usar só o compilador C1 (`-XX:TieredStopAtLevel=1`) reduz o arranque a metade (6,9 s contra 13,8 s), o pico em ~70 MiB e sobe o débito sob esforço 56 % (263 contra 168 pedidos/s), sem retirar funcionalidades. Perfil recomendado para 512 MiB: `-Xmx160m -Xms96m -XX:MaxMetaspaceSize=136m -XX:ReservedCodeCacheSize=48m -XX:TieredStopAtLevel=1 -Xss384k -XX:+UseSerialGC`, 20 *threads*, *pool* de 6.
- **Arquitetura C: Northflank 0,2 vCPU / 512 MB + PostgreSQL 18 (medido localmente; `--cpus 0.2`, `--memory 512m` sem *swap*, PostgreSQL 18.7 descartável; nada foi implementado nem contactado):** arranque **36,5 a 40,5 s** (contra 6,9 s com 1 CPU; o Flyway aplicou todas as migrações em PostgreSQL 18 sem alterações), RSS em repouso 272 a 276 MiB, pico 308 MiB (carga leve) e 338 MiB / 418 MiB de cgroup com 200 fluxos SSE (68 MiB são *page cache* recuperável); débito ~42 pedidos/s com a CPU a 19,7 % do limite de 0,2, leituras p50 21 a 31 ms e p95 72 a 79 ms, escritas p95 180 a 200 ms (máximo 4,5 s durante a abertura dos 200 fluxos); 200 fluxos abertos, 0 recusados, 0 perdidos, primeiro evento em 3,7 s (p50); 0 erros, 0 mortes por OOM. **O limite é a CPU, não a memória**; serve uma demonstração com poucos utilizadores. A margem de memória com 200 fluxos é de ~90 MiB. **Perfil:** `deploy/profiles/northflank-aiven.env` (*heap* 160 m, só C1, 20 *threads*, **pool de 6** para que duas instâncias durante uma implementação (12) mais ligações de operador fiquem abaixo das 20 do Aiven; `verify-full` com a CA do Aiven montada como ficheiro secreto e `DB_JDBC_OPTIONS=&sslrootcert=...`; a verificação de arranque do pgjdbc 42.7.14 **não** usa o *trust store* do Java nem aceita `sslrootcert=system`, medido). Verificação de saúde: `GET /api/v1/health` na porta 8080 com atraso inicial de pelo menos 90 s (a porta de gestão 8081 é só *loopback*). **Sem Nginx perdem-se** os limites por IP, o limite de corpo e o filtro de métodos; o backend mantém cabeçalhos de 16 KB, corpos de 64 KB, 20 *threads* e autenticação em tudo menos a saúde, mas **não tem limite de pedidos por IP**: risco residual a decidir. **Por verificar na plataforma:** CPU real de um vCPU «partilhado», *buffering* e tempos limite do SSE no *ingress* (o backend envia batimento a cada 20 s e fecha o fluxo aos 30 min), ficheiros secretos, construção a partir do Dockerfile, gamas de IP do *proxy* (`forward-headers-strategy=native` só confia nos intervalos internos por omissão; a aplicação não usa o IP nem o esquema do cliente), CA/anfitrião/porta do Aiven, desligações por inatividade e regras de suspensão do plano gratuito.
- **Fecho da 13.2 (2026-12-16): credenciais separadas, Northflank e regressão final.** Infraestrutura já criada pelo dono: Vercel, Supabase/Google OAuth, Northflank (serviço ainda não criado), Aiven PostgreSQL 18.7 `tripsync_prod` (20 ligações) com os utilizadores `avnadmin` (só para aprovisionar), `tripsync_migrator` e `tripsync_app`. **(1) Credenciais:** o Flyway usa ligação própria e `FLYWAY_USER`/`FLYWAY_PASSWORD` (por omissão o utilizador de execução; desenvolvimento local e arquiteturas A/B inalterados) com o mesmo TLS `verify-full`; o *guard* recusa `avnadmin` para qualquer das duas. `deploy/postgres/` (`provision-roles.sql` como administrador, `migrator-grants.sql` como migrador, `verify-privileges.sql`): o migrador é dono de tudo; `tripsync_app` só tem DML e uso de sequências (sem DDL, `TRUNCATE`, tabelas temporárias nem acesso a `flyway_schema_history`); privilégios por omissão cobrem tabelas e sequências futuras; limites de ligações por papel (app 12, migrador 2). **Medido** em PostgreSQL 18.7 descartável com TLS e um administrador que não é superutilizador (`run-integration.sh roles`, 45/45): migrações a partir do vazio, CRUD real pela API, 15 tentativas de DDL/escrita no histórico recusadas, tabela de uma migração futura utilizável de imediato, histórico protegido; **janela conhecida:** entre o primeiro arranque e a segunda execução de `migrator-grants.sql` a aplicação ainda pode ler/escrever o histórico (o código nunca o faz). **(2) Northflank:** `deploy/northflank.md` (GHCR público, serviço, variáveis, CA do Aiven como ficheiro secreto em `/etc/secrets/aiven-ca.pem` legível pelo uid 10001 (medido: 0400 de root falha com mensagem clara), verificação de saúde `GET /api/v1/health` na 8080 com atraso inicial ≥ 90 s, ordem de implementação: **só definir `EXPO_PUBLIC_API_URL` no Vercel depois de o backend responder, e só então integrar a alteração de `vercel.json`**, riscos residuais sem Nginx e mitigações gratuitas). **(3) Configuração final medida** (pool 6/1, `verify-full`, dois papéis, 0,2 vCPU, 512 MiB, base com 20 ligações): arranque 37-38 s (saudável em 44 s), 43 pedidos/s, p95 de leitura 74-78 ms, RSS de pico 309 MiB (342 MiB com 200 fluxos, 0 recusados), a aplicação nunca passou de 6 ligações, 0 erros; o pool 8 dá o mesmo débito (a CPU é o limite). **Por verificar na plataforma:** ver `deploy/northflank.md` secção 8.
- **Veredicto para uma VM de 1 OCPU / 1 GB: marginal, não pronta para produção.** Com o backend no limite de 512 MiB, o Nginx (~10 MiB), o Docker/containerd (164 MiB medidos em x86) e um Ubuntu 20.04 com o agente Oracle (**não medido; suposto 200 a 300 MiB**), o pior caso atinge ou excede os ~950 MiB visíveis e o caso realista (backend ~350 MiB) deixa 150 a 200 MiB sem *swap*. Serve uma demonstração com poucos utilizadores; 2 GB é uma alternativa confortável; 4 GB ou mais é a arquitetura A. A medição na VM real (13.3) continua obrigatória. Não foi reduzida nenhuma funcionalidade.
- **ARM64:** imagem `linux/arm64` construída e **arrancada sob emulação QEMU** num anfitrião AMD64 com PostgreSQL 18 (arranque 74 s, 0 erros, 0 OOM; o RSS emulado de 440 a 465 MiB e 12 pedidos/s **não** representam o Ampere A1). Não há medição nativa em ARM64.
- **Auditoria de segredos (repositório público):** ficheiros rastreados, histórico completo (132 *commits*, todas as referências), ficheiros de ambiente, contexto de construção, camadas da imagem e exportação do *frontend*; ferramenta: gitleaks 8.30.1 e padrões próprios. Nenhum segredo credível exposto: nenhum `.env` esteve alguma vez rastreado; os 5 achados do histórico são *fixtures* de teste (chaves e JWT falsos) e o nome de uma variável vazia; as chaves publicáveis do Supabase são públicas por desenho. O `.env` local e o `frontend/.env` estão fora do Git.
- **Revisão independente (agente `code-reviewer`, só leitura):** sem bloqueios; corrigido: o *guard* aceitava `sslfactory`/`sslfactoryarg`/`sslhostnameverifier` em `DB_JDBC_OPTIONS`, que podem anular o `verify-full` (agora recusados, 5 testes novos), o limite de corpo do Nginx (64 KB) estava abaixo do máximo do backend (96 KB; agora 128 KB e o teste de 413 usa 140 KB), `.gitattributes` passa a forçar LF em `*.sh`, `mvnw`, Dockerfile, `*.conf`, `*.template`, `*.mjs` (um *checkout* em Windows partiria `sh mvnw`), README com a arquitetura C. Aceites e documentados: respostas geradas pelo Nginx (429/413/503) sem cabeçalhos CORS, segredos em variáveis de ambiente do Compose, `X-Forwarded-Port` não sobrescrito, ausência de limite por IP sem Nginx.
- **Verificação:** ver o relatório (testes de integração de configuração insegura, arquiteturas A e B, TLS verificado, Nginx, SSE, CORS, JWT e isolamento de contas, persistência, indisponibilidade e recuperação da base de dados, encerramento gracioso, isolamento de rede, ausência de segredos nas camadas, Chrome real com origens cruzadas) e as suites existentes do backend e do *frontend*. **Resultados:** testes de configuração insegura 44/44; arquiteturas A e B, TLS, Nginx, SSE, CORS, JWT, persistência, indisponibilidade da base de dados, encerramento gracioso e isolamento de rede 161 PASS / 0 FAIL com informação sobre `sslrootcert`; Chrome real com origens cruzadas 27/27; backend 5468 testes, 0 falhas, 0 ignorados, em PostgreSQL 17 e em **PostgreSQL 18.7**; `ProductionConfigGuardTest` 48/48; *frontend* `tsc` limpo, Jest completo 4146 testes (os 4 ficheiros que falharam por tempo limite sob carga passam isolados: 387/387). **Limitações:** sem VM, DNS, certificados reais, base de dados externa nem validação do início de sessão em produção; o Ubuntu 20.04 (escolha do dono) já não tem suporte normal (atualizações de segurança exigem Ubuntu Pro/ESM ou atualização; o suporte do Docker para essa versão não foi verificado); os limites de fornecedores continuam em memória e por instância; **13.3** (VM e medição reais) só depois de aprovação.

**Primeira implementação em cloud (2026-12-17; arquitetura C em produção; a Fase 13 continua em curso e a 13.2 continua à espera de aprovação).** A arquitetura em vigor é **Vercel (frontend) + Northflank (backend em Docker) + Aiven PostgreSQL 18.7 + Supabase (JWT e Google OAuth)**, com o GitHub (monorepo) e o GitHub Container Registry (imagem versionada do backend). A proposta de VPS/Oracle das 13.1 e 13.2 **não é** a arquitetura ativa (a documentação do Compose e do Nginx mantém-se como alternativa). Detalhes em `docs/DEPLOYMENT.md` e `docs/ARCHITECTURE.md`.

- **Infraestrutura (planos gratuitos; custo mensal-alvo de 0 €, sem garantia de que o uso nunca gere custos):** Vercel Hobby (exportação estática do Expo; `https://tripsync-frontend-omega.vercel.app`); Northflank, plano gratuito, 0,2 vCPU e 512 MB (`https://http--tripsync-backend--m9q4mpgtqltc.code.run`); Aiven PostgreSQL gratuito 18.7, 1 CPU, 1 GB.
- **Evidência confirmada:** imagem do backend construída a partir do *commit* `c2023d2`; *frontend* de produção a partir do `b529de1`; implementação no Vercel concluída; Spring Boot arrancou em Java 21 e o Flyway validou as 19 migrações; ligação à base de dados com TLS `verify-full` e a CA do Aiven; papéis de aplicação e de migração separados e acesso da aplicação a `flyway_schema_history` revogado; pedidos sem autenticação à API devolvem 401; a sonda de prontidão do Northflank devolve 200; porta 8080 pública por HTTPS e porta de gestão 8081 privada; CORS configurado para a origem do Vercel; exportação do *frontend* concluída e pesquisa de credenciais sem resultados nos 43 ficheiros analisados; um utilizador autenticado criou e viu uma viagem através do *frontend* implementado.
- **Não feito / não validado:** teste de carga em produção, cópias de segurança automáticas e recuperação de desastre, implementação contínua (CD) do backend (a imagem é construída e implementada manualmente), testes de ponta a ponta abrangentes, validação em produção das funcionalidades que dependem da Geoapify e da Unsplash, validação da IA (Gemini continua desligado e sem ligação a qualquer *endpoint*), CSP, limite de pedidos por IP, controlo de custos persistente, SMTP de produção e política de privacidade. As fases 13.3 (como originalmente definida: VM e medição), 13.4 a 13.8 e a aprovação da 13.2 mantêm-se por concluir.
- **Documentação (2026-12-17):** o `README.md` foi reescrito para apresentação; o anterior foi preservado em `docs/DEVELOPMENT_HISTORY.md`; criados `docs/ARCHITECTURE.md` e `docs/DEPLOYMENT.md`.

**Fecho da QA em produção e refinamentos de UX no frontend (2026-12-17; implementada e verificada localmente, à espera de aprovação; relatório `D:\tmp\tripsync-qa-closure-report.md`; sem commits, ramos, implementações, alterações ao backend, à base de dados ou à infraestrutura, nem chamadas a serviços de produção):**

- **Resultados da QA manual em produção — comunicados pelo dono, não executados nem verificados de forma independente por esta sessão.** O dono validou manualmente a aplicação implementada (Vercel, Northflank, Aiven, Supabase) e confirmou que funcionam: registo e autenticação por email; autenticação Google; criação de viagens e convites a membros; sugestões determinísticas de atividades com a Geoapify; atividades do itinerário e marcadores no mapa; reservas e despesas associadas; modelos de checklist e conclusão; colaboração em tempo real por SSE entre sessões autenticadas independentes; edição concorrente de atividades, deteção de conflitos, inspeção das alterações e preservação do texto por guardar; revogação de membros e isolamento de acesso; interrupção e recuperação da ligação com ressincronização; e a disposição responsiva em telemóvel. **Não validado** (continua por verificar): capas (Unsplash), pesquisa de locais e rotas em produção, convites por email (não existem), cópias de segurança e restauro, carga, CSP, limite de pedidos por IP, política de privacidade, dispositivos físicos iOS e Android (pull-to-refresh incluído). **A Fase 13 não fica fechada.**
- **Confirmar palavra-passe no registo.** `RegisterScreen` tem um campo «Confirm password» logo abaixo da lista de requisitos, com o seu próprio botão Show/Hide (o rótulo acessível distingue os dois: «Show confirm password»), `autoComplete="new-password"`, `textContentType="newPassword"` e o teclado com «seguinte» na palavra-passe e «Go» na confirmação. O erro («The passwords do not match.», o mesmo texto do ecrã de redefinição) é derivado, por isso acompanha uma alteração posterior da palavra-passe original, e só aparece quando o campo é abandonado, quando a confirmação já tem o comprimento da palavra-passe, ou quando a palavra-passe já confirmada é editada; uma confirmação vazia só reclama depois de uma tentativa de submissão. O botão fica inativo até os requisitos estarem cumpridos **e** as duas coincidirem. A confirmação nunca sai do ecrã: `signUp(email, password, name)` mantém os três argumentos (testado), nada é registado na consola, e o fluxo Google não foi alterado. Os ecrãs de redefinição e de início de sessão foram inspecionados: a redefinição já tinha confirmação (sem alteração); **não existe ecrã de alteração de palavra-passe com sessão iniciada** (o Perfil não o tem), pelo que nada foi expandido. O rótulo do botão Show/Hide passou a incluir o nome do campo (`TextField`), sem mudar «Show password» nos campos existentes.
- **Pull-to-refresh móvel.** `Screen` aceita `onRefresh` (sem ele, nada muda). **Nativo:** o `RefreshControl` da plataforma (gesto, indicador e movimento reduzido são do sistema), com as cores do TripSync e uma guarda `singleFlight` contra pedidos sobrepostos. **Web em telemóvel:** `usePullToRefresh.web.ts` e `PullController` (lógica pura, testada), só com ponteiro `coarse` e fora do layout largo (≥ 768 px), escutando o elemento de scroll da página (não a janela): começa só com `scrollTop = 0`, só reclama o toque quando é claramente para baixo (folga de 10 px, mais vertical que horizontal), ignora campos, diálogos, mapas (`.maplibregl-map`), pegas de arrastar e tiras com scroll horizontal (`touch-action: none`, `overflow-x`), `data-pull-ignore` para exceções futuras, cancela com um segundo dedo ou se a página rolar; `preventDefault` só enquanto o toque é seu e `overscroll-behavior-y: contain` só no elemento da página (nada global). Limiar de 64 px (amortecimento 0,5, máximo 104), largar abaixo cancela, largar acima dispara exatamente um refresh (um novo puxão durante um refresh é ignorado), o indicador circular fica ≥ 600 ms visível, não ocupa espaço (sobreposto, sem mudanças de disposição), está escondido da tecnologia de apoio e, com movimento reduzido, não desliza, não roda nem faz transições. **Dados:** `refetchActive` (`features/trips/refreshQueries.ts`) lê de novo, pelo TanStack Query, só as queries **ativas** (uma secção escondida continua a não pedir nada) com `cancelRefetch: false` (junta-se a uma leitura do SSE ou do botão Refresh em vez de a reiniciar), sem `reset`/`remove`: os dados em *cache*, a data, o separador, os filtros, a URL e o texto por guardar ficam; uma falha deixa os dados e mostra o aviso que o ecrã já tem («Showing saved …»). Aplicado a **My Trips** (viagens + convites recebidos) e à **página da viagem**, que cobre Visão geral, Itinerário (vista de lista; no mapa o gesto é ignorado), Reservas, Despesas, Checklists e Membros e convites (viagem + dados da secção visível). O SSE continua a ser o mecanismo principal; o gesto é recuperação manual. Os botões Refresh acessíveis existentes mantêm-se. Sem dependências novas. **Não aplicado** (sem lista a atualizar): Perfil e formulários.
- **Verificação (local):** testes novos: registo 13 (RTL) + 6 (DOM) + 2 casos de foco, `PullController`/`singleFlight` 14, `refreshQueries` 7, DOM web do gesto 13, nativo 5, My Trips 2; ajustes a testes que dependiam da ordem dos campos do registo (`profileRefinement`, `googleSignIn.dom`) ou serializavam a árvore (`coverScreen`, `suggestions`: o `refreshControl` é um elemento React). Browser real (Chrome headless, Metro de desenvolvimento, API e Supabase simulados em `localhost`): **63/63** verificações a 320, 390, 768 e 1440 px (registo, gesto, isolamento, movimento reduzido, My Trips e Reservas; relatório e ferramentas em `D:\tmp\tripsync-pull`). Uma exportação de produção com configuração pública segura (`check-public-env`, `expo export`, `scan-export`) passou. Um erro apanhado só no browser: o Metro escolhia `usePullToRefresh.ts` em vez de `usePullToRefresh.web.tsx` (ordem das extensões); renomeado para `.web.ts`. **Por verificar em dispositivo físico:** sensação do gesto, o `RefreshControl` em iOS e Android, o comportamento do Chrome Android e do Safari iOS com o ecrã inicial/PWA, teclado móvel e gestores de palavras-passe reais. Jest completo com `--maxWorkers=2` e nada mais a correr: **173 suites, 4209 testes, 4209 passaram, 0 falharam, 0 ignorados** (242 s; as falhas de *timeout* de 5 s vistas com concorrência total não se repetiram e não foi alterado nenhum limite de tempo nem asserção); TypeScript e ESLint sem erros; `prettier --check` sem problemas nos ficheiros tocados (28 ficheiros anteriores ao trabalho já falham, tal como o `PLAN.md`). Falha de um pull-to-refresh: cada secção e My Trips já tinham o seu aviso «Showing saved …» (reutilizado; teste novo na página da viagem). **Dispositivos físicos: continua por verificar.**
- **Tarefas da Fase 13 ainda em aberto:** repetir a QA em produção com o gesto e o campo de confirmação depois de uma implementação aprovada; validar em produção capas, pesquisa de locais e rotas; dispositivos físicos; 13.3 a 13.8 como definidas (cópias e restauro testado, CD do backend, controlo de custos persistente, CSP, limite de pedidos, SMTP, política de privacidade e eliminação de conta, monitorização); aprovação do 13.2 e deste subfase.
- **Pendente, subfase independente: notificações de convite por email.** Não implementada nesta subfase. Exige escolha do fornecedor, arquitetura de backend (fila/outbox, repetição, idempotência, expiração do convite), prevenção de abuso (limites por convidante e por destinatário, anti-enumeração, SPF/DKIM/DMARC), fiabilidade de entrega (falhas, *bounces*, reenvio) e viabilidade a custo zero (quotas gratuitas, domínio de envio); até lá o convite continua visível apenas dentro da aplicação.

**13.x — Emails transacionais e emails de autenticação com a marca (2026-12-17; implementada e verificada localmente, à espera de revisão e aprovação; **não implementada em produção e não verificada em produção — a fase não está fechada**; detalhes em `docs/EMAIL.md`)**

- **Backend.** Pacote `com.tripsync.email`: `EmailSender` com implementação Brevo (`POST /v3/smtp/email`, tempos limite explícitos, sem redirecionamentos, resposta limitada, chave só no cabeçalho `api-key`), `EmailProperties` (desativado por omissão; validação no arranque quando ativo), `InvitationEmail`/`EmailLayout` (HTML com tabelas e CSS inline, versão de texto simples, escape de todo o conteúdo dinâmico, limpeza de quebras de linha e controlos bidirecionais, ligações verificadas), `EmailOutbox` (SQL explícito) e `EmailOutboxWorker` (uma *thread*, `SKIP LOCKED`, sem transação aberta durante o pedido HTTP). Variáveis: `TRIPSYNC_EMAIL_ENABLED`, `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `BREVO_SENDER_NAME`, `TRIPSYNC_PUBLIC_WEB_URL`, `TRIPSYNC_EMAIL_DAILY_LIMIT` (50).
- **Fiabilidade.** Migração V20 (`email_outbox`, `email_daily_budget`); a intenção de notificação é escrita na **mesma transação** do convite (`InvitationEmailQueue.enqueue`, `UNIQUE(send_id)`); a falha do fornecedor nunca falha o convite. Repetições limitadas com *backoff* apenas para falhas que provadamente não enviaram nada (sem ligação, 429); resultados ambíguos (tempo limite de resposta, 5xx, trabalhador morto durante o pedido) ficam `UNCERTAIN` e **não** são repetidos: **a documentação oficial da Brevo não documenta chave de idempotência** (verificado em 2026-12-17), pelo que não se afirma entrega exatamente uma vez. `ACCEPTED` = aceite pelo fornecedor, não entregue (sem *webhook*). O convite é relido no momento do envio: revogado, aceite, recusado, expirado ou anulado por saída não é enviado. Orçamento diário persistente (reserva atómica, reembolsado só quando provadamente não enviado, repõe-se às 00:00 UTC, **não** é um limite da conta Brevo, partilhada com os emails de autenticação do Supabase); limites por destinatário (3/dia) e por convidante (20/dia) sob *advisory locks*.
- **Convites.** Por nome de utilizador (endereço lido de `users.email`, nunca exposto nem registado; sem chave *service-role*) e por email (registado ou não); **reenvio passa a ser possível também para convites por utilizador** (o código `invitation_not_resendable` deixou de ser produzido). Abrir a ligação (`/invitations/<id>`) nunca aceita o convite.
- **Frontend.** `EMAIL_DELIVERY_AVAILABLE = true`; Reenviar disponível para os dois tipos; textos «we try to email», nunca «sent/delivered» (o teste de guarda de afirmações falsas mantém-se e foi ajustado).
- **Modelos do Supabase.** `supabase/email-templates/` (10 modelos: confirmar registo, convidar, *magic link*/OTP, alterar email, recuperar palavra-passe, reautenticação e 4 notificações de segurança aplicáveis), gerados por `scripts/build-email-templates.mjs`; todos usam `{{ .ConfirmationURL }}` (nenhuma rota nova); guia manual em `supabase/email-templates/README.md`. **Nada foi aplicado ao projeto Supabase real.**
- **Verificação local.** Testes novos: `EmailOutboxDatabaseTest` (21, PostgreSQL real, fornecedor simulado), `BrevoEmailSenderTest` (9, servidor local), `InvitationEmailTest` (8), `EmailPropertiesTest` (6); testes de convites atualizados (reenvio de convites por utilizador); Jest do módulo de membros (236) e `tsc`/ESLint limpos. Pré-visualizações em headless Chrome a 640 px e numa moldura de 375 px (não em Gmail, Outlook, Apple Mail nem modo escuro).
- **Atualização (2026-12-17, sessão autónoma):** paleta dos emails alinhada com os modelos publicados pelo dono (#107b85, #f1f6f7, #14272e, #52656c); retenção do *outbox* (30 dias, orçamento 14, em lotes; testada); documentadas a limitação da *allowlist* de IP da Brevo (Northflank sem IP fixo garantido; decisão do dono: desativar o bloqueio de IPs não autorizados afeta TODAS as chaves API da conta Brevo, não só a chave restrita do TripSync) e o orçamento de ligações (no máximo 1 da *pool*, só em instruções curtas). **Verificado em produção pelo dono (reportado, não verificado por esta sessão):** remetente Brevo, SMTP personalizado do Supabase, email de confirmação de registo e fluxo, email e fluxo de recuperação de palavra-passe, chave API Brevo restrita, notificação «Password changed» ativada e modelos Confirm sign up, Reset password e Password changed personalizados à mão; **por verificar:** o fluxo completo de entrega da notificação «Password changed», os emails de convite e tudo o resto desta fase. **Nova funcionalidade:** *Change password* no Perfil (diálogo; só Supabase; verificação da palavra-passe atual no Supabase, código por email se o projeto exigir reautenticação, contas só Google sem formulário, saída das outras sessões com `signOut({scope:'others'})`; JWT já emitidos valem até expirar) — testada só com Supabase simulado.
- **QA final antes do deploy (2026-12-18):** fixtures de teste com *hash* congelado passam a ter LF garantido (`.gitattributes`; a causa dos 15 falhas no Windows era só CRLF, nenhum *hash* nem asserção alterados); `Buffer` declarado nos *scripts* Node do ESLint; revisão de *Change password* face à documentação do Supabase (códigos `reauthentication_*` confirmados; códigos de palavra-passe atual errada **não** documentados; compatibilidade da opção «Require current password» com a recuperação de palavra-passe **por verificar** num projeto de teste); foco do diálogo corrigido (regressa ao botão que o abriu; Enter com erro mantém o foco; o campo do código recebe o foco); revisão do *outbox* com uma correção real (renovação da concessão por linha, evita envio duplo entre instâncias); correção da documentação Brevo (o bloqueio de IPs não autorizados é da conta inteira, afeta todas as chaves API); comandos para construir/validar a imagem `linux/amd64` no portátil Pop!_OS. Relatório: `D:\tmp\tripsync-final-qa-report.md`. **Fase 13 NÃO está concluída.**
- **Por fazer:** aprovação, *deploy* com o interruptor desligado, ativação, lista de verificação manual de ponta a ponta (`docs/EMAIL.md` §6), aplicação manual dos modelos no painel do Supabase, e só depois marcar esta subfase como concluída. Limitação conhecida: remetente `gmail.com` pode cair em spam (sem domínio próprio).

### Fase UX — Refinamento de UX, design system e movimento (UX.1 aprovada em 2026-12-06; UX.2 fechada (aprovação visual do utilizador; verificação final concluída); UX.3 fechada (aprovação visual e técnica do utilizador); UX.4 fechada (aprovação visual e técnica do utilizador, incluindo os refinamentos finais dos cartões no telemóvel); UX.5 fechada em 2026-12-07 (navegação, layouts centrados e atalhos da Visão geral aprovados; correção final dos separadores verificada na UX.6); UX.6 e UX.6.1 fechadas para desenvolvimento em 2026-12-07 (relatório técnico e revisão visual aprovados); UX.7, UX.8 e UX.8.1 implementadas numa fila autónoma em 2026-12-07 e na QA em Android físico de 2026-12-09, e aprovadas para desenvolvimento em 2026-12-09 (não estão prontas para produção); a Fase UX fica fechada para desenvolvimento e a Fase 12.3C continua em pausa)

Esta secção **não altera nenhum marco nem bloqueio de lançamento** existente (secção 15 e fases anteriores). Regista só a ordem de trabalho acordada. A 12.3C não foi cancelada nem alterada: apenas está em pausa por decisão do utilizador.

**UX.1 — Auditoria do frontend e do design system** (2026-12-06; só exploração; sem código da aplicação, dependências, backend, migrações, chamadas a APIs externas, alterações à base de dados, staging nem commits). Relatório fora do repositório: `D:\tmp\tripsync-ux-audit-report.md` (parte 1: auditoria; parte 2: decisões finais, sistema de movimento, âmbito da UX.2). Capturas: `D:\tmp\tripsync-ux-audit-screenshots\` (138 imagens, 320 a 1920 px, com dados sintéticos e uma API simulada; mapas em branco e fotos substituídas). Protótipos de navegação (HTML, fora da aplicação): `D:\tmp\tripsync-nav-prototypes\`.

**Decisões aprovadas:**

- **Navegação (opção A, modificada):** no telemóvel, nos ecrãs de topo, barra flutuante com «As minhas viagens» e «Perfil» (ícone e texto sempre visíveis, indicador deslizante animado; sem Perfil só com avatar). Dentro de uma viagem, a barra global dá lugar a navegação contextual: Visão geral, Itinerário, Reservas, Despesas e «Mais» (Checklists e Membros, sujeito a revisão de descobribilidade); sem separadores horizontais; regresso evidente às viagens; o título completo mantém-se nos nomes acessíveis e na Visão geral. No computador e no tablet, barra de topo compacta em vez da barra lateral de 248 px, com «Perfil» sempre com texto e avatar e as secções da viagem totalmente visíveis. **Protótipos antes de implementar a UX.5.**
- **Visual:** manter o teal `#0E7C86`; marcadores de capa de baixa saturação (teal, cinzento-azulado e verde-sálvia) com um glifo discreto de rota/local em vez da inicial; nunca obter fotos automaticamente; secções «Ativas agora», «Próximas» e «Passadas», sem grupos vazios nem emblemas redundantes; marca unificada no logótipo da bússola; âmbar reservado a avisos reais; menos bordas, sombras e cartões aninhados.
- **Atribuições de fornecedores (mapas, localizações, rotas, Unsplash):** sem alterações ao texto, à visibilidade nem à posição neste ciclo, sem nova aprovação.
- **Movimento:** requisito de produto. Tokens partilhados de duração e curva (150–300 ms), indicadores deslizantes, transições direcionais entre ecrãs e secções, folhas e diálogos animados, expansão suave de Insights e divulgações, resposta ao toque dos botões, transições de checklists, reordenação animada e deslizar entre dias (opcional, nunca a única via). Respeitar «reduzir movimento» na web e no nativo; sem animação na hidratação; sem atrasar feedback; preservar histórico do browser, ligações diretas, teclado, foco, alvos reais de 44 px e conflitos de gestos com mapas e scroll. Sem novas dependências previstas (`Animated` do React Native, transições CSS e opções do Expo Router; Reanimated e Gesture Handler **não** são dependências).
- **Regras de segurança do produto:** o modo simplificado das despesas de uma só pessoa nunca esconde saldos, liquidações nem obrigações históricas (só se aplica com um único participante, sem liquidações e sem partilhas de ex-membros); controlos compactos mantêm uma área interativa real de pelo menos 44 × 44 px (não só `hitSlop`); as ações das checklists continuam visíveis e acessíveis; mudar o estado de uma atividade nunca fica mais difícil do que hoje; o texto dos convites só muda depois de verificado (verificado: os convites por email e por nome de utilizador aparecem no cartão de convites pendentes do convidado; **não é enviado nenhum email**; «Reenviar» só regista um envio e não prolonga a validade).

**Roadmap (cada subfase é revista e aprovada em separado; nenhuma foi iniciada):**

| Subfase | Âmbito (UX e movimento) |
| --- | --- |
| UX.2 | Fundações: tokens semânticos de estado, `Badge`, emblemas só para estados não predefinidos, tokens de movimento e «reduzir movimento», resposta ao toque, variante compacta de controlos, `BrandMark`, estado da API só quando offline, migração do âmbar. Sem alterações de navegação ou de layout. |
| UX.3 | Conteúdo adaptável: despesas (viagem individual, com as salvaguardas acima), checklist única, ações das checklists, estados vazios e convites, Perfil, dia só com atividades canceladas; transições de checklists e primeira divulgação animada. |
| UX.4 | As minhas viagens e Visão geral: secções por estado, marcadores de capa, títulos, resumo compacto; preparação das transições entre ecrãs. **Fechada (aprovação visual e técnica); ver abaixo.** |
| UX.5 | Navegação (opção A): barras flutuante e contextual, barra de topo, cabeçalho de uma linha; indicadores deslizantes, transições de secção e direcionais; começa por um estudo técnico e pela revisão dos protótipos. **Fechada em 2026-12-07** (com os refinamentos finais de acessibilidade, as correções da UX.5.1 e a correção final dos separadores; ver abaixo). |
| UX.6 | Itinerário e mapa: cartões mais leves com alternância de conclusão, barra de rotas (pedido explícito preservado), mapa móvel em altura total, Insights animados, reordenação animada e deslizar entre dias (opcionais). **Critério obrigatório: CLS do Itinerário ≤ 0,1 (ver UX.5).** **Fechada para desenvolvimento em 2026-12-07 (com a UX.6.1); ver abaixo.** |
| UX.7 | Reservas: filtros numa linha, cartões horizontais, detalhe progressivo, transições de filtros e divulgação. **Reserva registada na UX.6 (ver abaixo).** **Implementada e verificada tecnicamente em 2026-12-07; aprovada para desenvolvimento em 2026-12-09 (não para produção; ver «UX.7 e UX.8» e «UX.8.1» abaixo).** |
| UX.8 | Polimento e QA: consistência e desempenho do movimento em dispositivos, acessibilidade (teclado, leitores de ecrã, movimento reduzido, 320 px, texto a 200 %), escala de pontos de rutura, script de regressão visual. **Inclui a reserva adiada da UX.3 e da UX.4, e a reserva registada na UX.6 (ver abaixo).** **Implementada e verificada tecnicamente em 2026-12-07; aprovada para desenvolvimento em 2026-12-09 (não para produção; ver «UX.7 e UX.8» e «UX.8.1» abaixo).** |

**Âmbito detalhado e critérios de aceitação mensuráveis da UX.2** (AC-1 a AC-14): relatório, secção 17. Nenhum bloqueio de lançamento foi alterado.

**UX.2 — Fundações do design system (implementada e fechada em 2026-12-06: aprovação visual do utilizador, alteração do `AlertDialog` para 120 ms aceite; sem commits):** tokens semânticos (`warning*`, pares `status*`; `accentSoft/accentStrong` removidos), tokens de movimento (`theme/motion.ts`, `useMotion`, `prefers-reduced-motion` na web e no nativo; sem animação na hidratação), `Badge` com tons neutral/brand/success/warning e `StatusChip` (sem emblema para o estado predefinido), resposta ao toque (escala 0,97; alvo exterior fixo de 44 px), variantes compactas de `Button` e `IconButton` (32 px desenhados dentro de 44 px reais), `BrandMark` da bússola unificado, estado da API só quando offline («Ligação reposta» ao recuperar) e migração do âmbar (só avisos reais). Desvio documentado: duração do `AlertDialog` 150/140 → 120 ms. Sem alterações de backend, migrações, dependências, navegação ou layout. **Adiado:** texto dos convites e ocultar «Reenviar» (UX.3); capas e paleta (UX.4). Relatório: `D:\tmp\tripsync-ux-2-report.md`; capturas: `D:\tmp\tripsync-ux-2-screenshots\`. Verificação final da UX.2 no relatório (secção 9): exportação nova, estado da API, 89/89 verificações da 12.2C, ligação de salto, aviso do Jest. Limitações mantidas: nada verificado em Android/iOS nem com leitor de ecrã.

**UX.3 — Conteúdo adaptável (implementada em 2026-12-06 e fechada em 2026-12-06 com a aprovação visual e técnica do utilizador; só frontend; sem commits):** Despesas: vista de uma só pessoa (`features/expenses/solo.ts`) apenas quando há um participante, nenhum pagamento, nenhum ex-membro e todas as despesas pagas e partilhadas pelo próprio; mostra o total uma vez, sem saldo, «Pagou», «A sua parte» nem separador Saldos; qualquer outro caso, e o endereço `?tab=balances`, mostra a vista completa (que se mantém durante a visita); resumo em 2×2 no telemóvel. Listas de verificação: uma só lista numa coluna legível (720 px) com progresso uma vez; barra de progresso animada (200 ms, sem animar a primeira apresentação, e sem animação com «reduzir movimento»). Membros e convites: sem textos vazios redundantes; «Reenviar» oculto enquanto não houver entrega de email (`features/members/delivery.ts`; código, mensagens e rota mantidos); texto dos convites ajustado ao que é verdade (aparecem na caixa do convidado, que, no caso do email, precisa de iniciar sessão com esse email verificado; nada é enviado por email). Perfil: preenchimento uniforme e «Guardar alterações» no fim do cartão. Itinerário: dias só com atividades canceladas («0 atividades · 1 cancelada», «Tudo o que estava planeado para este dia foi cancelado»), sem ferramentas de rotas. Relatório: `D:\tmp\tripsync-ux-3-report.md`; capturas: `D:\tmp\tripsync-ux-3-screenshots\`. Limitações de QA da UX.3 mantidas (nada verificado em Android/iOS, com leitor de ecrã nem a 200 % de texto; percursos de teclado dos novos ecrãs só cobertos por testes; ver reserva da UX.8). A Fase 12.3C continua em pausa. Nenhum marco nem bloqueio de lançamento foi alterado.

**UX.4 — As minhas viagens e Visão geral (implementada em 2026-12-06; só frontend; **fechada em 2026-12-07 com a aprovação visual e técnica do utilizador, incluindo os refinamentos finais dos cartões no telemóvel**; sem commits, sem alterações de backend, migrações, dependências, chamadas a fornecedores reais nem à base de dados de desenvolvimento):**

- **As minhas viagens:** grupos «Ativas agora» (ordenadas pelo dia em que terminam), «Próximas» (início mais próximo primeiro) e «Passadas» (mais recente primeiro) com o título «Past trips» na interface; grupos vazios não são desenhados e os emblemas de estado redundantes desapareceram (o estado continua no nome acessível do cartão: «Active now», «Past»). O estado e a contagem de dias são derivados só das datas, em dias de calendário (`getTripStatus`, `formatTripTiming`: «Day 3 of 8», «Starts tomorrow», «Starts in N days»); nada depende do fuso horário nem da hora do dia. Os convites pendentes continuam acima de todos os grupos, também sem viagens.
- **Cartão:** capa 2:1 (a fotografia escolhida, com a atribuição do Unsplash visível e fora da ligação do cartão, inalterada), ou um tom suave determinístico (seis tons: verde-azulado, cinzento-azulado e verde-sálvia em duas intensidades, `features/trips/coverTones.ts`) com um desenho discreto de rota ou local feito de ícones existentes e tracejados (`CoverPlaceholder`); sem inicial, sem gradientes e sem pedidos de imagem. A escolha continua a depender só do id da viagem. Título até duas linhas (nome completo no nome acessível), destino, datas com duração, e uma linha discreta com a fase e o número de viajantes (só quando a lista o traz e é superior a 1; nunca inventado). Cada linha da grelha tem a altura do cartão mais alto; resposta ao toque com os tokens da UX.2 (escala 0,97 numa vista interior, alvo inalterado; sem escala com «reduzir movimento»). Uma fotografia que falha mostra o tom da viagem na mesma caixa.
- **Visão geral:** um só cartão. Capa mais baixa (5:2 até 180 px no telemóvel; 4:1 até 240 px em ecrãs largos; antes 16:9 até 280 px e 21:9 até 360 px), com a ação «Change cover»/«Add cover» dentro da capa (só para o proprietário; alvo real de 44 px à volta de uma pílula de 32 px; desativada, sem ligação, enquanto a viagem está ocupada); sem destino repetido (já é o subtítulo da página), sem cartões de atalho (os separadores já existem), datas com duração numa linha e «N travellers» só quando o servidor o diz e é superior a 1; descrição sem cartão nem título próprios, com «Edit» (proprietário) ou «Add a description»; um membro sem descrição não vê nada. **Não foram adicionados contadores nem «a seguir»:** a Visão geral não pede atividades, reservas nem despesas, a cache do itinerário só existe depois de abrir o Itinerário (o número apareceria de repente) e um valor desconhecido nunca pode ser mostrado como zero; `useCachedActivityCount` ficou sem utilizadores, mantido para uma eventual reutilização.
- **Movimento e qualidade visual:** tokens da UX.2; sem animação de entrada decorativa; sem deslocamentos de layout por imagens (caixas com proporção fixa) nem por títulos. A grelha e o seu cabeçalho ficam ocultos (`visibility`) até medir a largura: o deslocamento de layout de As minhas viagens passou de 0,32 (já existia antes da UX.4) para 0,006 a 1366 px.
- **Verificação:** Jest completo (152 suites, 3783 testes, ver relatório), `tsc`, `expo lint` e `prettier` limpos; exportação estática nova; 89/89 verificações da 12.2C; regressões de navegador da UX.2 e UX.3 sem diferenças; revisão independente sem problemas críticos ou graves (dois pontos menores corrigidos). Relatório: `D:\tmp\tripsync-ux-4-report.md`; capturas (antes/depois, 320, 390, 768, 1366 e 1920 px): `D:\tmp\tripsync-ux-4-screenshots\`. Limitações mantidas: nada verificado em Android/iOS, com leitor de ecrã nem a 200 % de texto; a atribuição do Unsplash a 18 px de altura e os controlos de mapa continuam como antes (herdados).

**Reserva adiada para a UX.8 (registada; nada disto foi implementado):**

- Retirar a informação redundante de quem pagou e da partilha das linhas de despesa individuais, com o predicado conservador de viagem individual já existente (`features/expenses/solo.ts`).
- Alinhar o cabeçalho e a barra de progresso da lista de verificação única com a largura do conteúdo da lista.
- Investigar o deslocamento de layout de Membros e o deslocamento de layout do Itinerário que já existia (0,41 a 1366 px com mapa; 0,14 a 390/768 px).
- Limpar os identificadores abertos (open handles) do Jest assinalados («A worker process has failed to exit gracefully…»).
- Concluir a verificação por teclado, a ligação «saltar para o conteúdo» na web móvel, leitores de ecrã, zoom a 200 % e dispositivos nativos (Android/iOS).
- Observado na UX.4 e também adiado: o cartão de convites pendentes carrega depois da lista e empurra as viagens para baixo (0,12 a 0,20 em As minhas viagens sem viagens; já existia antes).

A Fase 12.3C continua em pausa; a UX.5 não foi iniciada. Nenhum marco nem bloqueio de lançamento foi alterado.

**UX.4 — refinamentos finais (2026-12-06; direção visual da UX.4 aprovada; só frontend):** (1) no telemóvel (janela < 768 px) a capa de um cartão sem fotografia passa a 104 px de altura fixa (decidida por existir fotografia escolhida, não por ter carregado, para que uma falha de carregamento nunca mude a altura); as fotografias mantêm 2:1 e o computador não muda; preenchimento e espaçamentos dos metadados ligeiramente menores só no telemóvel; cartões sem fotografia a 390 px: 312 → 226 px. (2) As linhas dos convites pendentes (já são botões que abrem o convite) ganharam uma seta decorativa à direita; nome, indicação e fluxo inalterados. (3) Na Visão geral, «Edit» passou a «Edit description». (4) Relatório atualizado (secção 9).

**Reserva adicional para a UX.8:** `features/itinerary/useCachedActivityCount.ts` ficou sem utilizadores desde a UX.4; avaliar a sua remoção (ou reutilização) na UX.8.

A Fase 12.3C continua em pausa; a UX.5 não foi iniciada. Nenhum marco nem bloqueio de lançamento foi alterado.

**UX.5 — Navegação e transições animadas (implementada em 2026-12-07; só frontend; direção técnica aceite; refinamentos finais de acessibilidade feitos; à espera de aprovação final, visual e de movimento; sem commits, sem alterações de backend, migrações, dependências, chamadas a fornecedores reais nem à base de dados de desenvolvimento):**

- **Estudo técnico:** transições direcionais com o `sceneStyleInterpolator`/`transitionSpec` do próprio navegador de separadores do Expo Router (My Trips → Perfil → viagem, da esquerda para a direita; 250 ms, 32 px e opacidade), sempre configuradas, só com duração 0 antes do primeiro frame e com «reduzir movimento» (desligar com `animation: 'none'` remontava todos os ecrãs no nativo; teste de regressão). Arquitetura de rotas inalterada.
- **Telemóvel:** barra flutuante (As minhas viagens, Perfil; texto sempre visível; um indicador deslizante; sem linha superior; alvos de 52 px; área segura). Dentro de uma viagem, barra contextual (Visão geral, Itinerário, Reservas, Despesas, Mais) em vez da barra global e dos separadores; cabe a 320 px sem cortes; com texto grande ou zoom, Despesas (depois Reservas) passa para «Mais». «Mais» abre uma folha (título, Fechar de 44 px, Checklists e Membros com ícone, secção atual marcada; foco preso, Escape, fundo e Voltar do Android fecham; sem pega, porque não há arrastar para fechar) e fica selecionado, como «Mais, Checklists», quando a secção está nele. Cabeçalho compacto de uma linha com a seta de regresso; o título completo continua no nome acessível e ao tocar.
- **Computador e tablet:** barra de topo de 56 px (marca, As minhas viagens, Perfil com avatar e texto) em vez da barra lateral de 248 px; os seis separadores da viagem visíveis desde 768 px, com sublinhado animado; larguras de conteúdo mantidas.
- **Medições (navegador):** cromo do telemóvel numa viagem de 241–273 px para 140 px (320, 360, 390 px; também 640×360); computador perde 57 px de altura e ganha 248 px de largura. Nenhum alvo de navegação abaixo de 44 px; sem transbordo horizontal nem erros de consola.
- **Verificação:** Jest completo (154 suites, ver relatório), `tsc`, ESLint e Prettier limpos; exportação estática nova; 89/89 verificações da 12.2C; 27 verificações de rotas, estado, teclado e sobreposições; regressões da UX.2, UX.3 e UX.4 comparadas com os resultados aprovados (só diferenças esperadas); evidência de movimento (APNG a partir do screencast do navegador e página de reprodução). Revisão independente: sem problemas críticos; o grave (aviso offline remontado ao entrar/sair de uma viagem) e quatro menores corrigidos. Durante o QA também se corrigiram o deslocamento de layout das checklists a 768 px e os toasts do computador por cima do Perfil. Relatório: `D:\tmp\tripsync-ux-5-report.md`; capturas e movimento: `D:\tmp\tripsync-ux-5-screenshots\`.
- **Limitações:** nada verificado em Android/iOS nem com leitor de ecrã (o nativo só por testes jest-expo); a deteção de teclado na web não pôde ser simulada; o telemóvel em paisagem com 768 px ou mais usa o layout largo; no nativo, um toast vindo de fora fica sob a folha «Mais»; o deslocamento de layout do Itinerário (já existente) é maior em ecrãs largos por o conteúdo ser mais largo (passa a critério obrigatório da UX.6, ver abaixo).
- **Refinamentos finais de acessibilidade (2026-12-07):**
  - **Título compacto:** na web, quando o título (ou o subtítulo) está cortado, o cabeçalho passa a conter um botão de divulgação: uma só paragem de tabulação, Enter e Espaço, `aria-expanded`, nome acessível com o título completo, o subtítulo como descrição, anel de foco visível e alvo de 44 px; toque e rato como antes. Quando o título cabe não há botão (nenhuma paragem que não faça nada). No nativo continua só por toque: um botão dentro do cabeçalho apagaria o papel de cabeçalho, e o leitor de ecrã já lê o título completo.
  - **Ecrã de saída:** cada ecrã dos separadores fica dentro de um `SceneShield` (`screenLayout` do navegador) que segue o estado de navegação, não a animação: o ecrã deixado fica `inert` na web (sem foco, cliques nem tecnologia de apoio) e oculto do leitor de ecrã no nativo (`importantForAccessibility`/`accessibilityElementsHidden`) desde o instante da navegação, enquanto ainda se desvanece. Nada é remontado (muda um atributo), por isso posição de scroll, formulários e pedidos em curso ficam. Navegações interrompidas ou rápidas deixam exatamente o ecrã atual acessível. Se o foco estava no ecrã deixado, ou ficar preso (no `body` ou num ecrã inerte), passa para o conteúdo principal do ecrã atual, assim que este é desenhado (até 1 s, para um ecrã aberto pela primeira vez); nunca num carregamento de página (hidratação e ligações diretas mantêm o ponto de partida do navegador); foco já colocado por um ecrã ou diálogo é respeitado. Limitações: `inert` exige Chrome/Edge 102+, Safari 15.5+ ou Firefox 112+; o nativo só verificado por testes jest-expo.
  - **Verificação:** Jest completo (155 suites, 3836 testes; 6 testes DOM novos e 1 nativo), `tsc`, ESLint e Prettier limpos; exportação estática nova (`web-ux5f`); QA de navegação no navegador 36/36 (9 novas: título por teclado, toque e sem botão quando cabe; abrir/sair por teclado e navegação rápida, animado e com «reduzir movimento», sem remontagens); 89/89 verificações da 12.2C. Relatório atualizado (secção 9).

**Reserva adicional para a UX.8 (da UX.5):** layout para paisagem baixa; camadas de toast e folha no nativo; um só verificador de saúde nas builds de desenvolvimento; validar a deteção de teclado em navegadores móveis reais; validar o `SceneShield` com TalkBack/VoiceOver em dispositivos reais. Da UX.5.1: o aviso obsoleto `unstable_settings.initialRouteName` (`app/(auth)/_layout.tsx`) e o campo de palavra-passe fora de um formulário no início de sessão. (O título acessível por teclado e o ecrã de saída `inert` foram resolvidos nos refinamentos finais da UX.5; o deslocamento de layout do Itinerário passou a critério obrigatório da UX.6.)

**UX.5.1 — Correções a partir do uso real (2026-12-07; só frontend; a nova navegação foi aprovada visualmente; à espera de aprovação final; sem commits, dependências, backend, migrações, validação com fornecedores reais nem alterações à base de dados):**

- **Larguras coerentes no computador:**
  - **Causa:** a página da viagem usava sempre a coluna de trabalho de 1600 px, e cada secção que não o Itinerário era uma caixa de 1120 px presa à esquerda (a 1920 px, Reservas ficava entre 153 e 1273 px).
  - **Correção:** a coluna da página passa a seguir a secção mostrada, em `Screen`, com o cabeçalho, os separadores e a secção na mesma coluna centrada: 1120 px (como As minhas viagens) e 1600 px só para o Itinerário ao lado do mapa. O Perfil mantém-se em 600 px. Não há margens por ecrã.
  - **As minhas viagens:** mantém-se em 1120 px (e não 1200 px), para o cabeçalho de uma viagem ficar alinhado com o da lista.
  - **Consequência visível:** em ecrãs com mais de cerca de 1185 px, o cabeçalho e os separadores deslocam-se lateralmente ao passar do Itinerário para outra secção (a coluna muda de largura).
- **Atalhos da Visão geral:** abaixo do cartão de resumo, uma secção compacta «Sections» com Itinerário, Reservas, Despesas, Checklists e Membros, cada um com ícone e seta (`features/trips/TripSectionLinks.tsx`).
  - **Telemóvel:** um cartão com uma linha por secção.
  - **Ecrãs largos:** mosaicos iguais, com cinco numa linha desde 1100 px e três mais dois abaixo disso.
  - **Navegação:** abrem a secção como os separadores e a barra (o endereço muda no lugar, sem nova entrada de histórico, e Voltar sai da viagem).
  - **Sem dados extra:** sem contadores e sem pedidos. A capa, as permissões do dono e a edição da descrição ficam iguais.
- **Avisos de consola (build de desenvolvimento, Metro e API falsa local; três ciclos de navegação, secções, Voltar/Avançar e interação com o mapa a 1366 e 390 px; incluindo as mensagens do próprio navegador):**
  - **Regressão confirmada, corrigida:** «navigation.isFocused() was called during render», do `SceneShield` dos refinamentos da UX.5. Passou a usar `useIsFocused()` através de `ScreenShield`.
  - **Já existente, só em desenvolvimento:** `unstable_settings.initialRouteName` está obsoleto (`app/(auth)/_layout.tsx`, fase de autenticação). Uma vez por carregamento de página; a mudança para `anchor` altera a semântica das rotas. Para a UX.8.
  - **Já existente:** a recomendação do Chrome «Password field is not contained in a form», no início de sessão. Para a UX.8.
  - **Artefactos do ambiente:** os 404 de `/trips/{id}/events` (a API falsa não tem o fluxo em tempo real) e os avisos de WebGL do Chrome sem interface.
  - **Limitação:** o backend real, o fluxo em tempo real e os mosaicos reais do mapa não foram usados (credenciais e fornecedores reais fora do âmbito). Se os avisos que se acumulam ainda aparecerem, falta o texto exato para os reproduzir.
- **Verificação:**
  - Jest completo: 155 suites, 3840 testes.
  - `tsc`, ESLint e Prettier limpos.
  - Exportação estática nova (`web-ux51`).
  - QA de navegação 36/36 e 89/89 verificações da 12.2C.
  - Geometria e capturas de As minhas viagens, Perfil e das seis secções a 390, 768, 1366 e 1920 px, antes e depois; sem transbordo da página.
  - CLS antes/depois igual, dentro do ruído entre execuções.
  - Atalhos e histórico verificados no navegador.
  - Relatório: secção 10.

**Critério de aceitação obrigatório da UX.6 (registado nos refinamentos finais da UX.5; não implementado agora):** resolver o deslocamento de layout (CLS) do Itinerário. Medido na UX.5 com Chrome sem interface e a API falsa: 1366 px de 0,41 para 0,59; 768 px de 0,14 para 0,38 (o reajuste da barra de ferramentas, já existente, medido numa área mais larga). A UX.6 deve investigar e resolver a causa de medição de layout subjacente e atingir CLS ≤ 0,1 em condições de navegador reprodutíveis (mesmo script, larguras e dados), sem esconder conteúdo indefinidamente. Não é um item da UX.8.

**Requisitos adicionais do âmbito da UX.6 (registados na UX.5.1; não implementados agora):**

- **Itinerário em vista dividida (computador):**
  - Retirar dos cartões de atividades com localização o texto/botão repetido «Show on map».
  - Selecionar a área do cartão que não é um controlo seleciona e centra o seu marcador.
  - Manter visíveis os números dos marcadores e o estilo do cartão selecionado, e manter a sincronização marcador → cartão.
  - Seleção por teclado com foco visível.
  - Menus de estado, menus de ações, ligações e pegas de arrasto continuam independentes: ativar uma ação filha não seleciona nem move o mapa.
  - Sem elementos HTML interativos aninhados.
  - Atividades sem coordenadas não sugerem que a seleção no mapa está disponível.
  - Manter o comportamento das atividades canceladas.
  - A seleção não dispara novos pedidos de rotas nem de geocodificação.
- **Telemóvel:** manter uma forma explícita e fácil de encontrar de mostrar uma atividade no mapa; avaliar na UX.6 uma ação de mapa mais compacta.
- **Também obrigatório na UX.6:** o deslocamento de layout do Itinerário (critério acima) e o excesso de controlos verticais.

**Fecho da UX.5 (2026-12-07):** a revisão visual da UX.5.1 foi aprovada (layouts centrados, atalhos da Visão geral e desenho da navegação). Correção final, feita no início da UX.6 e verificada:

- **Cabeçalho e separadores estáveis:** o cabeçalho da viagem, os avisos e os seis separadores ficam sempre numa coluna centrada de 1120 px (`Screen` com `narrowHeader`), qualquer que seja a secção; a página usa sempre a coluna de trabalho de 1600 px; as secções que não o Itinerário ficam centradas em 1120 px; só o Itinerário (com mapa) cresce até 1600 px. Isto substitui a «consequência visível» da UX.5.1 (deslocamento lateral do cabeçalho).
- **Verificado no navegador** (`ux6tabs.mjs`, 1366 e 1920 px, separadores premidos no lugar: Itinerário, Reservas, Despesas, Itinerário, Checklists, Membros, Visão geral): o título e os separadores mantêm x, y e largura em todas as mudanças; o indicador animado, o endereço (`?section=`) e o Voltar mantêm-se. A 1366 px o título fica em x 156 e os separadores em x 116 (1120 px); a 1920 px em 433 e 393.
- **Nota:** o aviso «Live updates are paused» (só aparece com a API falsa, sem fluxo em tempo real) chega uns segundos depois e empurra os separadores 74 px, em qualquer secção; não depende da mudança de secção.
- **Limitações de QA mantidas:** as da UX.5 e da UX.5.1 (nada verificado em Android/iOS nem com leitor de ecrã; deteção de teclado na web não simulada; backend real, tempo real e mosaicos reais não usados). A reserva da UX.5 para a UX.8 mantém-se.

**UX.6 — Itinerário e mapas (implementada em 2026-12-07; só frontend; à espera de aprovação visual e técnica; sem commits, dependências, backend, migrações, chamadas a Gemini, Geoapify ou Unsplash, nem alterações à base de dados de desenvolvimento):**

- **Cartão de atividade (`ActivityCard`):**
  - Caixa de conclusão à esquerda (44 × 44 px, `role="checkbox"`, «Mark X as completed»): Planeada ↔ Concluída com um toque. Uma atividade cancelada não tem caixa (ícone não interativo).
  - O seletor de estado passou para o menu «⋯», num grupo «Status» (Planeada, Concluída, Cancelada) antes de Eliminar: cancelar ou repor fica a dois toques. O menu abre com o foco na primeira ação.
  - Planeada não mostra nada; Concluída e Cancelada têm um chip; a cancelada continua riscada e esbatida.
  - Hierarquia: hora (linha própria, a cor de destaque) → título → categoria (ícone pequeno) · local. O local não repete o título e perde o prefixo «Título, » (`distinctLocation`). Títulos longos fazem quebra de linha.
  - Altura típica: 58 px (eram 102 px a 390 px e 146–164 px a 320 px).
- **Mapa e lista lado a lado (≥ 900 px):** o texto do cartão com localização é o próprio botão de seleção («Show X on map, marker n», `aria-pressed`, descrição ligada por `aria-describedby`), ao lado da caixa e do menu (nunca dentro). Ponteiro e fundo ao passar o rato, anel de foco, Enter e Espaço; o número do marcador fica visível; o cartão selecionado tem contorno e fundo teal suaves. Clicar num marcador destaca o cartão. Atividades sem coordenadas e canceladas não oferecem seleção. A seleção não faz pedidos de rotas nem de geocodificação.
- **Telemóvel e janelas estreitas:** um botão de mapa compacto (44 px, ícone com o número do marcador) em vez de «Show on map»; abre o mapa com esse marcador selecionado. Na vista de mapa a barra da viagem é ocultada (`TripNav concealed`; mantém-se montada) e o mapa deixa de estar dentro de um cartão: 356 × 542 px a 390 px (eram 330 × 472) e nada flutua sobre ele nem sobre a atribuição (texto e posição da atribuição inalterados). «List» no topo é o caminho de volta, sem gestos; o dia, a seleção e a posição da lista mantêm-se ao voltar (web).
- **Controlos compactos:**
  - A linha do mês foi retirada: uma só linha com a faixa de dias, as setas nas pontas (ecrãs largos) e o calendário. Cada dia tem duas linhas e a contagem num canto (48 px de altura, ≥ 44 px). O dia selecionado mostra o ano no título só quando a viagem atravessa dois anos.
  - A barra de ferramentas (List/Map, contagem e recarregar) fica no topo da coluna da lista, em todos os layouts (deixou de ser posta ao lado dos separadores). Em 320 px a contagem quebra dentro da sua área em vez de ocupar uma linha.
  - Rotas: Walking/Driving e «Show routes» numa linha; o rótulo visível «Default travel mode» saiu (o grupo mantém o nome acessível). O pedido de rotas continua explícito; modos por troço, reposição, avisos, quota e rotas desatualizadas inalterados.
  - O Dia e Por agendar deixaram de ser cartões dentro de cartões: títulos com uma linha divisória.
  - Insights passa para depois das atividades do dia (chega mais tarde e já não empurra a lista).
- **Primeira atividade (Y, antes → depois):** 320 px 709 → 452; 360 px 709 → 348; 390 px 557 → 348 (meta da auditoria ≤ 420 cumprida); 768 px 692 → 483; 1366 px 628 → 475; 1920 px 628 → 475 (viagem de Lisboa, dia 1). Viagem de Edimburgo: 390 px 437 → 304; 1366 px 508 → 431.
- **Estabilidade do layout (critério obrigatório):**
  - **Causa:** o Itinerário desenhava-se primeiro com largura 0 (o estado de carregamento ficava fora da área medida) e só depois da medição trocava de layout. Nos ecrãs largos a barra de ferramentas passava da sua linha para o lado dos separadores (−56 px para tudo abaixo); a 768 px e em paisagem ganhava o seletor List/Map.
  - **Correção:** a largura inicial é estimada a partir da janela (`useLayout().windowWidth` menos as margens, até 1600 px); a medição continua a mandar; a área é medida também durante o carregamento e nos erros; a barra de ferramentas já não muda de sítio; Insights deixou de ser inserido acima da lista.
  - **CLS (`ux6measure.mjs`, mesmos dados e larguras, 3 s após carregar):** 1366 px 0,621 / 0,724 → 0,006 / 0,006; 1920 px 0,509 / 0,537 → 0,005 / 0,004; 768 px 0,379 / 0,409 → 0,020 / 0,012; 844 × 390 0,309 / 0,349 → 0,021 / 0,032; telemóveis 0 → ≤ 0,003. O resto vem da faixa de dias, que mede a sua largura antes de dimensionar os dias (≤ 0,03).
- **Movimento:** sem animações novas. As transições direcionais entre dias e o deslizar foram avaliados e deixados de fora (os controlos explícitos ficam; um gesto fiável pediria mais lógica de toque e competiria com o deslocamento da faixa).
- **Preservado (testes e navegador):** criar, editar, eliminar, mover de dia, por agendar, mover para cima/baixo (a reordenação é por menu; não existe arrastar e largar), todos os estados, atividades com hora, sem hora e por agendar, dias vazios e só com canceladas, Insights e navegação pelos avisos, «Optimize day» (pré-visualização e aplicação), conflitos e propostas desatualizadas, rotas e modos por troço, agrupamento e sincronização dos marcadores, isolamento por conta, atualizações de colaboração, offline e erros. Sem novos pedidos à API.
- **Verificação:** Jest completo (155 suites, 3850 testes); `tsc`, ESLint e Prettier limpos; exportação estática nova (`web-ux6d`); QA de navegação 36/36; 89/89 verificações da 12.2C; regressões da UX.2 (60 capturas), UX.3 (44, interações incluídas) e UX.4 (75); 14/14 verificações de interação da UX.6 (`ux6shots.mjs`); geometria e CLS a 320, 360, 390, 768, 1366 e 1920 px e em paisagem (`ux6measure.mjs`); revisão de código independente (1 problema maior, a barra da viagem oculta durante o carregamento ou um erro na vista de mapa, e 3 menores; todos corrigidos e com teste). Relatório: `D:\tmp\tripsync-ux-6-report.md`; capturas: `D:\tmp\tripsync-ux-6-screenshots\`.
- **Limitações:** nada verificado em Android/iOS nem com leitor de ecrã; os mosaicos e a atribuição do mapa não carregam com a API falsa (sem estilo de mapa), por isso a não sobreposição da atribuição foi verificada pela geometria (a barra está oculta na vista de mapa); a posição da lista ao voltar do mapa só é reposta na web; o deslocamento de 0,155 / 0,112 em «As minhas viagens» vazia com convites (768 e 1366 px) já existia e não é da UX.6.

**UX.6.1 — Refinamentos visuais finais (implementada e fechada para desenvolvimento em 2026-12-07; só frontend; sem commits, dependências, backend, migrações, chamadas reais a APIs nem alterações à base de dados):**

- **Espaço de trabalho único:**
  - `WORKSPACE_MAX_WIDTH` passa de 1600 px para 1440 px. O cabeçalho, os separadores e o Itinerário partilham as margens dessa coluna centrada em todas as secções, e `Screen.narrowHeader` foi retirado.
  - As outras secções mantêm o conteúdo de 1120 px, centrado dentro do espaço de trabalho; As minhas viagens e o Perfil ficam iguais.
  - Verificado a 768, 1024, 1366, 1440 e 1920 px (`ux61.mjs`): as coordenadas do cabeçalho e dos separadores são idênticas nas seis secções. A 1920 px os separadores e o Itinerário ficam entre 233 e 1673 px.
  - Consequência: o mapa a 1920 px tem 820 px de largura (eram 956 px).
- **Insights:**
  - Uma linha de resumo compacta acima dos dias, na mesma linha que List/Map, a contagem da viagem e recarregar. Mostra «Insights · n warnings · n suggestions · Showing x of y», com os avisos na cor de aviso.
  - Expande no lugar (`aria-expanded`), com os mesmos grupos, a navegação para outros dias e o texto de truncagem.
  - O espaço da linha está sempre reservado: «Checking for insights…», «No warnings or suggestions» ou «Unavailable» com Retry.
- **Concluídas:**
  - Sem o chip Completed; a caixa marcada mantém a semântica de checkbox e o desfazer.
  - Mesma altura e fundo do que uma planeada (58 px).
  - O número do marcador no cartão fica cinzento, como o marcador concluído no mapa.
  - A cancelada mantém o chip e a reposição pelo menu.
- **Barra de ferramentas:**
  - Contagem da viagem «13 in trip · 1 cancelled» (nome acessível «… in this trip») e recarregar na linha dos Insights, distintas do título e da contagem do dia.
  - Abaixo de 600 px há duas linhas, sem linha de controlos extra.
- **Mapa no telemóvel (web):**
  - A linha List/Map fica fixa (sticky) no topo na vista de mapa; List continua visível com o resumo da seleção à vista.
  - O dia, a seleção e a posição da lista mantêm-se ao voltar.
  - Mapa de 356 × 542 px a 390 × 844 (64 % da altura).
  - A barra da viagem mantém-se nos estados de carregamento, erro e indisponível.
- **Inconsistências das capturas:**
  - «The answer could not be read» nas rotas era só da API falsa, que responde `{items: []}` a `POST /routes`; a app rejeita bem essa forma.
  - O `ux61.mjs` simula agora uma resposta com sucesso (troços, tempos, créditos) e um erro 503 (explicado, lista intacta).
  - Um dia só com canceladas passa a dizer «Everything planned for this day was cancelled. Cancelled activities are not shown on the map.», e um dia sem nada «Nothing is planned for this day yet.» (`features/itinerary/mapEmpty.ts`).
- **Verificação:**
  - Jest completo (156 suites, 3854 testes); `tsc`, ESLint e Prettier limpos; exportação estática nova (`web-ux61c`).
  - Navegador: `ux61` 17/17, `ux6shots` 14/14, QA de navegação 36/36 (movimento reduzido e sem transbordo horizontal incluídos), 89/89 da 12.2C.
  - CLS ≤ 0,032 em todos os cenários medidos.
  - Primeira atividade a 396 px a 390 px (meta ≤ 420).
  - Alvos ≥ 44 px, sem erros de consola, sem novos pedidos automáticos a fornecedores.
  - Relatório: secção 9 de `D:\tmp\tripsync-ux-6-report.md`; capturas: `D:\tmp\tripsync-ux-6-screenshots\ux6.1\`.

**Reserva registada na UX.6 (não implementada):**

- **UX.7 (Reservas):** simplificar os filtros; melhorar o layout quando há uma só reserva; reduzir datas e textos de fuso horário repetidos sem perder exatidão de fuso horário.
- **UX.8:** um resumo de despesas colaborativo (quatro métricas numa linha em ecrãs largos, 2 × 2 em telemóveis, com precisão monetária exata); avaliar um esbatimento subtil no fundo, por trás da barra flutuante; o deslocamento já existente de «As minhas viagens» vazia com convites; o atraso do aviso «Live updates are paused», que empurra os separadores quando chega.
- **UX.8 (acrescentado no fecho da UX.6):** a quebra de linha da contagem de atividades da viagem no telemóvel; possível sobreposição de elementos de atribuição observada com mosaicos reais do mapa; tempos esgotados intermitentes do Jest em execução paralela; QA pendente em nativo, com leitor de ecrã e com texto aumentado.

**Fecho da UX.6 (2026-12-07):** a UX.6 e a UX.6.1 ficam fechadas para desenvolvimento, com base no relatório técnico e na revisão visual. As limitações acima e todos os bloqueios de lançamento mantêm-se.

A Fase 12.3C continua em pausa. Nenhum marco nem bloqueio de lançamento foi alterado.

**UX.7 e UX.8 (fila autónoma, 2026-12-07; só frontend; sem dependências, backend, migrações, fornecedores reais, alterações à `tripsync_dev`, staging nem commits; implementadas e verificadas tecnicamente, à espera da aprovação visual do utilizador; não estão prontas para produção):**

- **UX.7 — Reservas:**
  - Filtros em dois botões compactos de 44 px («Category» e «Status»), com contagens que seguem o outro filtro. As categorias sem reservas não são oferecidas.
  - «Clear» repõe ambos e passa o foco; o cabeçalho diz «2 of 10 bookings». Sem filtros com uma só reserva; os filtros repõem-se quando a lista fica vazia. Nada desliza na horizontal.
  - Cartão: primeiro o quê (título, estado, categoria · fornecedor); depois o quando, sem repetir a data do título do dia («22:30 → 17:45 +1 day», «Check-in 15:00 · Check-out Thu 14 Jan, 11:00»).
  - Fusos ditos uma vez pela cidade; as horas locais guardadas nunca são convertidas (mudança de hora e linha de data cobertas). Datas completas e fusos IANA para leitores de ecrã.
  - Referência com «Copy», ligação, registos ligados e «Details».
  - Uma coluna, com o cartão em linha a partir de 640 px.
  - CLS das Reservas: 0,159 → 0,008 a 768 px.
  - Relatório: `D:	mp	ripsync-ux-7-report.md`.
- **UX.8 — Polimento e QA:**
  - Resumo de despesas com quatro métricas numa linha em ecrãs largos (2 × 2 no telemóvel); nas viagens individuais, as linhas deixam de repetir «Paid by» e «Your share».
  - A partir de 1024 px, o aviso de atualizações em tempo real é um estado compacto na linha do cabeçalho, que não move nada; abaixo disso mantém-se a faixa.
  - As minhas viagens sem viagens espera até 1,5 s pelos convites (as viagens nunca esperam).
  - Esbatimento no fundo, atrás da barra flutuante (reduzido a uma faixa de 14 px na UX.8.1).
  - Toasts por cima da folha «More» no nativo.
  - Cabeçalho da checklist única na coluna de 720 px; contagem de atividades em duas linhas no telemóvel.
  - Botões de zoom do mapa com 44 px; `useCachedActivityCount` removido.
  - Temporizadores do TanStack Query sem prender os workers do Jest.
  - CLS das páginas de viagem a 1366 px: 0,037–0,049 → 0,008. Todas as páginas medidas ficam ≤ 0,1.
  - Relatório: `D:	mp	ripsync-ux-8-report.md`.
- **Verificação final:**
  - Jest com 158 suites e 3880 testes; `tsc`, lint e Prettier limpos; exportação estática nova.
  - Navegador: 89/89 da 12.2C, QA de navegação 36/36, `ux6shots` 14/14, `ux7shots` 10/10.
  - `ux8final` 9/10: a falha restante são só as exceções WCAG 2.5.8 (ligações de crédito em linha e marcadores do mapa com equivalente na lista).
  - `ux61` 13/17: quatro falhas de medição da caixa do título com o aviso em linha; o texto e os separadores não se movem.
  - Revisões independentes sem críticos; os majores foram corrigidos.
  - Relatório consolidado: `D:	mp	ripsync-ux-final-report.md`.
- **Pendente:**
  - Aprovação visual do utilizador.
  - Nada verificado em Android/iOS, com leitor de ecrã nem com texto aumentado do sistema.
  - Mosaicos reais do mapa (atribuição) não verificados.
  - A faixa tardia de tempo real ainda desloca o conteúdo no telemóvel e no tablet (CLS ≤ 0,093).
  - O prazo de 15 s da recuperação de palavra-passe atrasa a saída de um teste (código de autenticação, não alterado).
  - Os avisos de desenvolvimento `initialRouteName` e «password field not in a form» mantêm-se.
  - Nota: a remoção de `useCachedActivityCount.ts` ficou por instantes em staging (`git rm --cached`) e foi retirada de imediato; nada está em staging.

A Fase 12.3C continua em pausa.

**UX.8.1 — Correções da QA em Android físico (2026-12-09; só frontend; sem dependências, backend, migrações, chamadas à API real, staging nem commits):** o teste manual num Android físico (Expo Go) revelou dois problemas que o navegador e o Jest não detetavam.
- **Barra flutuante:** o esbatimento cobria toda a coluna da barra (24 px acima dela e o fundo a 88 % de opacidade até à base), tapando conteúdo ao deslocar. Passou a ser só uma faixa fixa de 14 px (`FLOATING_NAV_FADE_HEIGHT`, 7 passos de 2 px) no extremo inferior da janela, sob a barra (no intervalo de 12 px e na área segura); nunca sobe acima da barra e não cresce com a área segura. Barra, forma, sombra, indicador animado e o espaço reservado no fim das páginas (`useNavInset`) ficam iguais. O mesmo `FloatingNav` serve a navegação global e a da viagem, por isso o ajuste é igual nas duas; na web e no nativo é o mesmo código (vistas desenhadas, sem `position: fixed` nem CSS), validado separadamente por testes de estilo.
- **Perfil, «Guardar alterações» enorme (causa raiz):** na UX.4 o `Button` passou a ter um alvo (`Pressable`, coluna, `minHeight: 44`) a envolver a forma desenhada, e a forma ficou com `flexGrow: 1`. Numa coluna, `flexGrow` cresce em ALTURA. O Yoga (nativo) mede uma coluna sem altura definida com o espaço restante como limite superior e entrega-o todo ao filho que cresce; o flexbox da web não o faz, por isso só o telemóvel mostrava o retângulo cinzento (o estado inativo é só o mais visível: fundo cinzento). Correção: sem `flexGrow` (o `compact` já não precisa de `flexGrow: 0`); a largura continua a ser o `stretch` por omissão, a altura é `minHeight` (44; 32 no `compact`) mais o que o texto precisa. Nenhuma altura fixa nem limite arbitrário ao ecrã. Os 44 px de alvo e o teclado (foco, `inactive`, `loading`) não mudaram. Os outros ecrãs com o mesmo botão (todos os variantes, `FormActions`, linhas de cartões) usam o mesmo componente e ficam corrigidos; não há outro `flexGrow` em colunas de botões nem de alvos no código.
- **Pressupostos de layout nativo revistos** (o navegador não os valida): `flexGrow` em colunas de conteúdo; `flexShrink` por omissão a 0 no nativo e a 1 na web; `position: absolute` das camadas desenhadas; `alignSelf` num contentor com altura indefinida. Os restantes `flexGrow` do código estão em linhas com `flexBasis` ou em contentores de ecrã inteiro.
- **Testes novos** (`components/nativeLayout.test.tsx`, 15): para os 3 variantes × 4 estados (ativo, desativado, inativo, a carregar), nem o alvo nem a forma têm `flexGrow`, `flex`, `height` nem `maxHeight`, e ambos mantêm `minHeight` ≥ 44; `compact` fica a 32 px sem crescer; o esbatimento tem 12–16 px, está colado ao fundo, sem `top` e não existe com a barra reservada ou escondida.
- **Verificação:** Jest (159 suites, 3895 testes), `tsc`, lint e Prettier limpos; exportação estática nova. **Verificação em Android físico: reportada pelo utilizador em 2026-12-09 como melhoria significativa (ver o fecho abaixo); sem registo cenário a cenário.** Antes estava pendente até o utilizador testar a build corrigida (Perfil nos estados normal, inativo e a guardar; deslocamento com a barra global e a da viagem; último elemento acessível).

**Fecho da fase UX para desenvolvimento (2026-12-09):** o utilizador testou a build corrigida num Android físico (Expo Go) e reportou uma melhoria significativa: o botão «Guardar alterações» do Perfil deixou de esticar e o esbatimento da barra flutuante ficou reduzido. Isto é feedback geral do utilizador; **não** se afirma que cada cenário do checklist manual tenha sido verificado (estados do Perfil um a um, as duas barras, teclado/TalkBack, etc. não foram registados individualmente). **UX.7, UX.8 e UX.8.1 estão aprovadas para desenvolvimento e a fase UX está fechada para desenvolvimento, não para produção.** Continuam obrigatórios antes de produção: QA nativa mais ampla em Android (outros dispositivos e versões, teclado, rotação, texto aumentado); iOS (nada verificado); leitores de ecrã (TalkBack, VoiceOver); mosaicos reais do mapa (atribuição sem tapar controlos); verificação de produção (build real, não Expo Go; backend, fornecedores e e-mail reais); e os itens pendentes da UX.8 (faixa tardia de tempo real, avisos de desenvolvimento, exceções WCAG 2.5.8). Sem alterações de código neste fecho.

A Fase 12.3C continua em pausa; arranca só com aprovação explícita.

**Cloudflare Turnstile e endurecimento da autenticação (2026-12-18, local, por *commit*):** integração web do Turnstile em *sign-in*, *sign-up*, recuperação de palavra-passe e na verificação da palavra-passe atual de *Change password* (`captchaToken` documentado do Supabase; verificação no servidor pelo Supabase; sem *endpoint* no Spring). **Desligada por omissão** (`EXPO_PUBLIC_TURNSTILE_ENABLED`; a chave do site sozinha não ativa nada; configuração em falta falha de forma explícita); nada foi ativado no Supabase, Vercel ou Cloudflare. **Nativo (Android/iOS) não suportado:** falha de forma explícita (sem contorno) e é um **bloqueio para ativar o CAPTCHA em todo o projeto**. Cor primária dos emails passou a #0E7C86 (gerador, `EmailLayout.java`, 10 modelos regenerados; modelos ao vivo do Supabase **não** alterados) e o assunto de *Reauthentication* deixou de conter o código. «Require current password» continua **desativado** até ser verificado num projeto Supabase não produtivo. Guia: `docs/TURNSTILE.md`. Bloqueios anteriores mantêm-se (IP da Brevo, configuração de email no Northflank, V20 no Aiven, imagem amd64, entrega real de email, *Change password* em dispositivo real, aceitação da Fase 13 e da relevância humana).

**Fase 13, CI/CD e segurança do repositório (2026-12-18, local, por *commit*, ainda nunca executado no GitHub):** `ci.yml` (testes do *backend* com PostgreSQL 18 e Flyway, verificações do *frontend*, exportações com o desafio ligado/desligado, higiene do repositório), `backend-image.yml` (imagem linux/amd64, teste de fumo `deploy/scripts/smoke-image.sh`, Trivy, SBOM, publicação **manual** só a partir de `main` depois do CI, *tags* imutáveis, atestado de proveniência), `dependabot.yml` e `docs/CI-CD.md`. Ações fixadas por SHA. Sem implantação automática (Northflank continua manual). **Configuração do dono desde o último relatório:** Turnstile ativo em produção (web), CAPTCHA no Supabase, modelos de email sincronizados, Brevo com bloqueio de IP desativado de propósito e *tracking* completo não desativável, variáveis de email no Northflank com `TRIPSYNC_EMAIL_ENABLED=false`. **Por fazer / não verificado:** primeira execução no GitHub, construção e teste da imagem (Docker não existe localmente), acesso do pacote GHCR ao repositório, regras do repositório, implantação da V20, entrega real de emails, CAPTCHA nativo, verificação da rejeição de *token* inválido, «Require current password» (desativado), aceitação manual e relevância humana. A Fase 13 **continua aberta**.

**Fase 13, primeira execução remota do CI (PR #1, 2026-12-18) e correções (locais, por verificar na próxima execução):** o CI descobriu defeitos que a verificação local em Windows escondia: `BearerFilterChainTest` dependia do `.env` do repositório (URL do Supabase), o conjunto de testes esgotava as 100 ligações do PostgreSQL (contextos Spring em cache mantêm cada um a sua *pool*; pico de 91 num clone limpo, 31 depois de limitar as *pools* de teste e a cache a 8 contextos), `WikidataFeasibilityTest` era ignorado por depender de uma pasta local (agora usa centros sintéticos), a cache do pnpm usava a versão errada (12.x em vez da fixada 10.12.1) e o teste de fumo da imagem tratava certificados públicos da imagem base como credenciais (agora análise por camada com exceção exata por caminho e conteúdo, com testes). Também há verificação do conteúdo real das exportações (Turnstile desligado/ligado). Em PR, os trabalhos `ci` e `publish` da imagem ficam ignorados por desenho. **Por verificar:** próxima execução no GitHub, imagem corrigida, Trivy, SBOM, publicação, e tudo o que já estava aberto. A Fase 13 **continua aberta**.

**Fase 13, revisão de segurança (2026-12-19, local, ramo `security/phase-13-final-review`, à espera do dono):** as proteções do repositório estão ativas e o CI passou no GitHub (PR #1 integrado). O CodeQL (*default setup*) reportou dois alertas High: TLS desligado no teste local de *browser* (corrigido) e CSRF desativado no Spring (mantido, com justificação e testes de regressão; decisão do dono). Dependabot: dos dez avisos, `cross-spawn`, `node-forge` e `minimatch` 11 corrigidos só no *lockfile*; cinco Moderate de `glob`/`minimatch` em ferramentas de desenvolvimento ficam adiados. Publicação da imagem em pausa. Detalhe em `docs/SECURITY-REVIEW.md`. A Fase 13 continua aberta.

**Fase 13, ensaio da migração V20 e do *rollback* (2026-12-19, ramo local `docs/phase-13-rehearsal`):** ensaio completo em PostgreSQL 18.7 isolado com dados **sintéticos**: a V20 aplica-se pela própria aplicação, o *jar* exato da imagem anterior arranca e serve pedidos sobre o esquema V20, e não é preciso *down migration*. Cópia de segurança e reposição confirmadas pelo dono (18.1 falhou, 18.7 funcionou). Sequência de publicação e *rollback* em `docs/DEPLOYMENT.md` secção 13. Nada publicado nem implementado. A Fase 13 continua aberta.

**Fase 13, ensaio da V20 sobre a cópia restaurada real (2026-12-21, executado pelo dono, 56 verificações passadas, 0 falhadas):** PostgreSQL 18.7 isolado; SHA-256 da cópia de segurança verificado; reposição com *ownership* e ACLs; V19 para V20 pela configuração Flyway real da aplicação; linhas e histórico preservados; as 11 restrições e os 8 índices novos presentes; permissões do papel de execução verificadas antes e depois da V20; DDL e acesso ao histórico do Flyway recusados; nada na fila de emails nem orçamento consumido; *rollback* com os ficheiros da aplicação extraídos da imagem anterior do GHCR; *roll forward* seguinte bem-sucedido; base restaurada original inalterada. **Distinções:** é diferente do ensaio sintético (2026-12-19) e dos 5476 testes da revisão antiga (regressão de código, sem dados de produção). **Limites:** a cópia de produção tem **três utilizadores e nenhuma viagem**; o *digest* exato em execução no Northflank **continua por verificar**; o contentor anterior completo **não foi executado**; só arranque e *health* foram exercitados nesta cópia. **Aviso:** se o email tiver sido ativado antes de um *rollback*, as mensagens `PENDING` do *outbox* podem ser enviadas muito mais tarde após o *roll forward*. **Recomendação:** publicar a imagem continua GO; o *deploy* só depois das verificações só possíveis em produção (fixar o *digest*, cópia nova, `verify-privileges.sql` no Aiven, email desligado). Os cinco avisos Moderate do Dependabot continuam abertos, justificados e não dispensados. Nada publicado, implantado, enviado ou integrado. A Fase 13 continua aberta.

**Fase 13, fecho para a versão de portefólio (2026-12-21, ramo `docs/phase-14.1-portfolio-readme`; só documentação):** a Fase 13 fica **fechada para a versão de portefólio**, não para um lançamento público. Evidência confirmada pelo dono, separada por tipo (detalhe em `docs/PHASE-13-CLOSURE.md`): imagem do *backend* publicada a partir do *commit* `e2300fa` e produção fixada no *digest* `sha256:b02e82f9…c567c4`; V20 aplicada com sucesso no Flyway de produção; ensaio sobre a cópia restaurada com 56 verificações passadas e 0 falhadas; verificação de permissões do PostgreSQL 10/10 antes e depois; *health* HTTP 200; convite por email de ponta a ponta com a Brevo (*outbox* `ACCEPTED`, orçamento diário 1, entregue, aceite pelo destinatário, que entrou na viagem); testes automáticos: 5528 no *backend* e 4298 no *frontend*; observações de recursos de curta duração (Northflank 0,2 vCPU e 512 MB, uma réplica sem reinícios inesperados, cerca de 360 MiB, Aiven Free-1-1gb com seis ligações em 20). **Não** se afirma alta disponibilidade, ausência de paragem, escalabilidade, entrega de email exatamente uma vez, estabilidade a longo prazo nem ausência de vulnerabilidades. **Riscos residuais mantidos e não dispensados:** cinco avisos Moderate de `glob`/`minimatch` em ferramentas de desenvolvimento; decisão do dono sobre o alerta CodeQL do CSRF por registar (e estado do alerta do TLS de teste); sem limitação por IP, sem CSP, gastos de fornecedores só em contadores em memória, instância única, sem monitorização nem cópias de segurança automáticas, rejeição de *token* Turnstile inválido por verificar, «Require current password» desativado, sem licença. Cenários de aceitação não verificados e tarefas de manutenção: `docs/PHASE-13-CLOSURE.md`, secções 3 a 5.

### Fase 14 — Portefólio e apresentação do projeto (14.1 concluída e integrada (PR #7); 14.2 concluída e integrada (PR #8); 14.3 é a próxima fase; 14.4 e 14.5 por fazer)

O projeto está em **congelamento de funcionalidades**: a Fase 14 não acrescenta funcionalidades, dependências, migrações, configuração de produção, serviços pagos, publicações de imagem nem implantações. O público-alvo são recrutadores técnicos, gestores de engenharia e entrevistadores para funções de *Backend* e *Full-Stack*. Só se afirma o que a implementação sustenta.

- **14.1 — README profissional e fecho do projeto (concluída; PR #7 integrado em `main`):**
  - `README.md` redesenhado em inglês: proposta de valor, demonstração ao vivo, secção de capturas de ecrã reservada (preenchida na continuação abaixo), funcionalidades, tecnologias, arquitetura (diagrama Mermaid existente), destaques de engenharia com o porquê das decisões, testes, segurança, CI/CD, desenvolvimento local e limitações conhecidas.
  - `docs/PHASE-13-CLOSURE.md` (evidência por tipo, riscos residuais, cenários não verificados, manutenção); estado desatualizado corrigido em `docs/EMAIL.md`, `docs/ARCHITECTURE.md`, `docs/CI-CD.md` e `docs/DEPLOYMENT.md`.
  - Sem alterações de código. Os testes de CI do PR passaram depois de repetir o trabalho do *frontend* (ver o teste intermitente abaixo).
  - **Continuação, capturas de ecrã (2026-12-21; concluída localmente, confirmação do dono pendente, ainda não integrada; ramo `docs/phase-14.1-screenshots`, criado a partir de `main` depois de o PR #8 ter sido integrado; só documentação e imagens):** 12 das 13 capturas do dono (1920×1080, sem compressão nem redimensionamento) foram renomeadas em minúsculas e organizadas em `docs/screenshots/`. O README mostra *My Trips*, itinerário com rotas de condução, sugestões com resultados, despesas e estatísticas, reservas e listas de verificação; `docs/SCREENSHOTS.md` reúne as restantes (início de sessão, itinerário sem rotas, formulário de sugestões, lista e saldos de despesas, membros) e os créditos das fotografias. Legendas explicitam que os dados são de teste, que as reservas são sintéticas e que as sugestões são determinísticas e não usam um modelo de linguagem. A captura da visão geral da viagem foi **excluída** porque mostra a descrição «Local QA seed». O dono decidiu manter o seu nome visível; o nome do segundo participante aguarda confirmação antes de publicar. Termos da Unsplash: a licença não exige atribuição, as diretrizes da API exigem-na na aplicação e as atribuições visíveis foram preservadas (a página da licença não pôde ser lida diretamente; não é aconselhamento jurídico). A 14.3 continua por fazer para GIFs e vídeo.
- **14.2 — Diagramas de arquitetura (concluída, aprovada pelo dono em 2026-12-21 e integrada em `main` pelo PR #8; só documentação e ativos aprovados):**
  - Quatro diagramas aprovados visualmente pelo dono, cada um com fonte editável do Draw.io e exportação SVG em `docs/assets/architecture/`: arquitetura do sistema, arquitetura do *backend*, *outbox* de email transacional e *pipeline* de CI/CD.
  - Integrados no `README.md`, cada um junto da explicação respetiva (o Mermaid do sistema foi substituído); índice dos diagramas em `docs/ARCHITECTURE.md`, cujos diagramas Mermaid se mantêm por terem detalhe adicional.
  - Os desenhos aprovados não foram alterados. As etiquetas pequenas à largura do README são uma limitação aceite; o leitor pode abrir os SVG em tamanho completo. Verificação técnica contra o repositório: sem imprecisões materiais (ver o relatório `D:\tmp\tripsync-phase-14.2-report.md`).
  - **Opcionais, não planeados:** autenticação e autorização; edição concorrente e SSE; idempotência e cancelamento; diagrama entidade-relação; papéis da base de dados; migração e *rollback*.
- **14.3 — GIFs e vídeo de demonstração (próxima fase; as capturas estáticas ficaram feitas na continuação da 14.1):** GIFs curtos dos fluxos principais (edição concorrente, atualização em tempo real, despesas) e um vídeo de demonstração; inseridos no README.
- **14.4 — CV e LinkedIn:** descrição do projeto e pontos de impacto verificáveis, alinhados com o inventário de afirmações do relatório da 14.1.
- **14.5 — Preparação para entrevistas técnicas:** perguntas prováveis e respostas sobre concorrência, idempotência, *outbox*, segurança e decisões de arquitetura, incluindo limitações e o que faria de diferente.
- **Fiabilidade de testes (diferida, registada na 14.2):** `passwordRecoveryClient.test.ts` falhou de forma intermitente no CI do PR #7 e passou ao repetir o trabalho do *frontend*. Tem um histórico de corrida entre tempo real e tempo simulado (`docs/CI-CD.md`, secção 12). Não foi alterado nesta fase; por investigar mais tarde, sem alterar código da aplicação.
