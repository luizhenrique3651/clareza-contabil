# Mourão Clareza Contábil e Financeira

> **Plataforma empresarial multiempresa e multiunidade de Gestão Financeira, Conciliação Bancária e Contabilidade por Partidas Dobradas**, projetada sob **Spec-Driven Development (SDD)** com foco em segurança *Zero-Trust*, precisão monetária exata e rastreabilidade auditável.

---

## 1. O que é o Mourão Clareza Contábil e Financeira?

O **Mourão Clareza Contábil e Financeira** é um sistema corporativo (ERP Financeiro e Contábil) construído para grupos empresariais, escritórios contábeis e operações multiunidades que exigem clareza decisória, isolamento rigoroso entre empresas e conformidade contábil.

Diferente de sistemas financeiros convencionais onde saldos são editados manualmente sem lastro, no **Clareza** toda posição financeira e contábil é consequência determinística de **eventos imutáveis e auditáveis**:

- **Governança Multiempresa e Multiunidade (*Multi-Tenant / Multi-Company / Multi-Branch*):** Um único operador autenticado (ex.: Sócio, CFO, Contador ou Analista) pode alternar com segurança entre múltiplas empresas (CNPJs) e filiais/unidades autorizadas, com isolamento garantido até a camada física do banco de dados via **PostgreSQL Row-Level Security (RLS)**.
- **Núcleo Operacional Financeiro (Contas a Pagar e a Receber):** Gestão completa de participantes (clientes/fornecedores com validação de CPF/CNPJ), categorias financeiras (receitas/despesas), centros de custo, emissão de títulos, baixas parciais e integrais, cálculo automático de vencimento (`OVERDUE`) no fuso horário operacional (`America/Manaus`), cancelamentos controlados e sumário executivo de caixa.
- **Importação de Extratos e Conciliação Bancária Determinística:** Processamento idempotente de extratos **OFX (1.x/2.x)** e **CSV** com deduplicação criptográfica (`SHA-256`) por arquivo e por linha, motor de sugestões determinísticas de pareamento (pontuação auditável de 0 a 100) e conciliação atômica `1:1` com suporte a reversão rastreável.
- **Motor Contábil de Partidas Dobradas (Fase 4):** Escrituração contábil estruturada em Plano de Contas hierárquico, Livro Diário, Livro Razão, Balancete de Verificação e Demonstração do Resultado do Exercício (DRE), garantindo a invariante fundamental $\sum \text{Débitos} = \sum \text{Créditos}$.

---

## 2. Pilares de Engenharia e Segurança

| Pilar | Implementação Técnica no Clareza |
|---|---|
| **Isolamento Multi-Tenant Físico (`ADR-002`)** | Nenhuma consulta depende apenas de filtros `WHERE` na aplicação. Toda transação executa `SET LOCAL ROLE clarity_app` e injeta o contexto autenticado via `SELECT set_config('app.*', ..., true)`, acionando políticas **Row-Level Security (RLS)** nativas no PostgreSQL. |
| **Precisão Monetária Exata (`ADR-005`)** | Uso estritamente proibido de `float` ou `double`. Todo valor monetário utiliza o Value Object imutável `Money` (`BigDecimal` com escala fixa `4`, `RoundingMode.UNNECESSARY`, mapeado para `NUMERIC(19,4)` no banco). |
| **Idempotência Transacional (`ADR-006`)** | Todas as mutações financeiras e bancárias exigem cabeçalho `Idempotency-Key`, adquirem lock transacional `pg_advisory_xact_lock(hashtextextended(?, 0))` e validam o hash SHA-256 do payload contra replays divergentes (`409 IDEMPOTENCY_CONFLICT`). |
| **Auditoria e Eventos Append-Only (`ADR-006`)** | Tabelas `audit_logs`, `financial_events` e `bank_reconciliation_events` possuem triggers no PostgreSQL que bloqueiam `UPDATE` e `DELETE`, registrando `before_state`, `after_state` e `integrity_hash` (SHA-256). |
| **Paginação por Cursores Vinculados (`ADR-006`)** | Cursores `base64url` assinados com o hash SHA-256 do escopo `(resource, tenantId, companyId, branchId, order, filters)`, impedindo reutilização ou adulteração de cursores entre empresas (`422 INVALID_CURSOR`). |
| **Segurança no Cliente (`ADR-007`)** | O frontend nunca é fonte de autorização. `localStorage` armazena exclusivamente preferências de navegação (`tenantId`, `companyId`, `branchId`), e trocas de contexto são protegidas contra *race conditions* via `AbortController`. |

---

## 3. Arquitetura e Estrutura do Monorepo (SDD)

O repositório segue **Spec-Driven Development (SDD)**, estruturado como um **Monólito Modular com Arquitetura Hexagonal** no backend e SPA reativa no frontend:

```text
clareza-contabil/
├── specs/                        # Fonte de verdade das especificações (Spec-Driven Development)
│   ├── openapi/                  # Contrato formal OpenAPI 3.1 (clareza-api-v1.yaml)
│   ├── adr/                      # Architecture Decision Records individuais (ADR-001 a ADR-009)
│   └── features/                 # Especificações comportamentais BDD / Gherkin (pt-BR)
├── backend/                      # Backend Java 21 LTS + Spring Boot 3.3 + Maven + Dockerfile
│   ├── src/main/java/br/com/mouraoclareza/
│   │   ├── shared/               # Shared Kernel (Money, DomainIds, RLS, Idempotência, Auditoria, Cursores, Observabilidade, RFC 9457)
│   │   ├── iam/                  # Identidade, Login/Logout, Administração IAM (Empresas, Filiais, Usuários, Papéis, Memberships, Sessões) e /api/v1/me
│   │   ├── financial/            # Catálogos, Contas a Pagar/Receber, Baixas, Cancelamentos e Eventos
│   │   ├── reconciliation/       # Contas Bancárias, Importação OFX/CSV e Conciliação
│   │   └── accounting/           # Motor Contábil de Partidas Dobradas (Plano de Contas, Diário, Regras, Razão, Balancete, DRE)
│   └── src/main/resources/
│       └── db/migration/         # Migrações SQL Flyway (V1__init.sql até V13__iam_administration_controls.sql)
├── frontend/                     # Frontend React 19 + Vite 6 + TypeScript 5 + TanStack Query + Dockerfile/Nginx
│   └── src/
│       ├── features/             # Módulos de negócio (auth, context-selector, financial, reconciliation, accounting, iam)
│       ├── shared/               # Cliente HTTP (RFC 9457, Retry-After), ThemeContext (Light/Dark Zero-Trust) e componentes visuais
│       └── styles/               # Design System Semântico Mourão Clareza (Private Banking + Swiss Grid, Claro/Escuro, WCAG AA)
├── scripts/                      # Scripts operacionais de teste/seed local (bloqueados em produção)
├── docker-compose.yml            # Stack de produção (fail-fast ADR-008, STRICT_PRODUCTION_MODE=true)
├── docker-compose.dev.yml        # Override de desenvolvimento local (inclui --profile demo)
├── docker-compose.demo.yml       # Stack de teste local autocontida (zero .env, banco isolado + usuário demo automático)
├── docs/                         # Documentação viva do projeto (Estado Atual, Roadmap Master, ADRs, Runbook Cutover)
└── legacy/                       # Código legado congelado (Node.js/Vinext/Prisma) preservado como oráculo
```

---

## 4. Documentação de Engenharia e ADRs

- **[`docs/ESTADO_ATUAL.md`](./docs/ESTADO_ATUAL.md):** Estado consolidado do repositório e evidências dos gates aprovados.
- **[`docs/PLANO_REFATORACAO_JAVA_REACT_SDD.md`](./docs/PLANO_REFATORACAO_JAVA_REACT_SDD.md):** Plano mestre de engenharia contendo as 4 Iniciativas, 8 Épicos (`EPIC-01` a `EPIC-08`), 12 Sprints e 25 Tasks (`CLZ-001` a `CLZ-025`).
- **[`docs/ROADMAP_MASTER.md`](./docs/ROADMAP_MASTER.md):** Quadro de acompanhamento do progresso por Épico/Sprint e Task ativa.
- **[`docs/CHECKLIST_CUTOVER_CLZ025.md`](./docs/CHECKLIST_CUTOVER_CLZ025.md):** Runbook de Go/No-Go, janela de cutover e rollback seguro.
- **[`docs/DECISOES_ARQUITETURAIS.md`](./docs/DECISOES_ARQUITETURAIS.md):** Índice Roteador apontando para os 9 ADRs em [`specs/adr/`](./specs/adr):
  - [`ADR-001`](./specs/adr/ADR-001-java21-spring-modulith-hexagonal.md) — Java 21, Spring Boot e Arquitetura Hexagonal Modular
  - [`ADR-002`](./specs/adr/ADR-002-postgresql-rls-transaction-propagation.md) — PostgreSQL RLS e Propagação Transacional de Contexto
  - [`ADR-003`](./specs/adr/ADR-003-oauth2-jwt-and-persisted-sessions.md) — OAuth2/JWT e Sessões Persistidas (`user_sessions`)
  - [`ADR-004`](./specs/adr/ADR-004-accounting-engine-double-entry.md) — Motor Contábil de Partidas Dobradas, Integração Automática e Relatórios
  - [`ADR-005`](./specs/adr/ADR-005-monetary-precision-and-manaus-timezone.md) — Precisão Monetária `NUMERIC(19,4)` e Fuso `America/Manaus`
  - [`ADR-006`](./specs/adr/ADR-006-idempotency-audit-and-bound-cursors.md) — Idempotência, Auditoria Imutável, Cursores e RFC 9457
  - [`ADR-007`](./specs/adr/ADR-007-react19-frontend-and-context-safety.md) — Frontend React 19, Prevenção de Corrida, *Zero-Trust* e Design System Semântico Claro/Escuro (`--clz-*`, Sidebar + Topbar)
  - [`ADR-008`](./specs/adr/ADR-008-observability-hardening-and-cutover.md) — Observabilidade JSON Zero-PII, Hardening HTTP/Rate Limit e Cutover
  - [`ADR-009`](./specs/adr/ADR-009-iam-administration-and-session-lifecycle.md) — Gestão IAM, Multiempresa, Usuários, Papéis, Memberships, Senhas e Ciclo de Sessões (`V13`)

---

## 5. Como Executar Localmente

### Pré-requisitos
- **Docker** e **Docker Compose v2** (suficientes para rodar o ambiente completo em containers).
- Para desenvolvimento/testes diretos na máquina host: **Java 21 LTS (JDK)**, **Maven 3.9+**, **Node.js 22+** e **npm 10+**.

### Opção A — Teste Local Rápido (1 Comando, Zero `.env`, Usuário Demo Automático)

Ideal para qualquer pessoa testar a aplicação completa localmente com **banco de dados de teste isolado** (`clarity_demo`, volume `clareza_pgdata_demo`), migrations Flyway `V1`–`V13` aplicadas automaticamente e **usuário demo pré-provisionado** (sem precisar criar `.env` nem rodar seed manual):

```bash
docker compose -f docker-compose.demo.yml up --build -d
```

- **URL:** `http://localhost:8088` (ou `http://127.0.0.1:8088`)
- **Login Demo (uso estritamente local):**
  - **E-mail:** `demo@clareza.local`
  - **Senha:** `Clareza@Demo2026`
  - **Contexto:** `Usuário Demo` (escopo `TENANT` / `company_admin` em **Grupo Horizonte (Fictício)** / **Horizonte Demo** / **Matriz Manaus**, com acesso completo a Financeiro, Conciliação Bancária, Contabilidade, Administração IAM e Minha Conta).
- **Customizar portas (opcional):**
  ```bash
  CLAREZA_DEMO_HTTP_PORT=8090 CLAREZA_DEMO_DB_PORT=5434 docker compose -f docker-compose.demo.yml up --build -d
  ```
- **Encerrar e zerar o banco de teste local:**
  ```bash
  docker compose -f docker-compose.demo.yml down -v
  ```

> **Segurança:** O serviço `demo-seed` só existe em `docker-compose.demo.yml` e no profile `demo` de `docker-compose.dev.yml`, com trava *fail-fast* que aborta a execução caso `SPRING_PROFILES_ACTIVE` contenha `prod`/`production`/`staging` ou `STRICT_PRODUCTION_MODE=true`.

### Opção B — Desenvolvimento Local com `.env` e Flag `--profile demo`

Para usar o override de desenvolvimento sobre o Compose base (`docker-compose.yml` + `docker-compose.dev.yml`):

```bash
# 1. Configure seu .env local a partir do exemplo
cp .env.example .env

# 2. Suba já populando o usuário demo automaticamente com --profile demo
docker compose -f docker-compose.yml -f docker-compose.dev.yml --profile demo up --build -d

# (Opcional) Suba sem seed automático omitindo --profile demo; se quiser popular depois:
./scripts/seed-local.sh
```

### Opção C — Produção (`ADR-008`, Fail-Fast)

O arquivo [`docker-compose.yml`](./docker-compose.yml) exige obrigatoriamente `POSTGRES_PASSWORD` forte e `CORS_ALLOWED_ORIGINS` explícito no `.env` (nunca aceita defaults silenciosos nem inclui serviço de seed), executa com `STRICT_PRODUCTION_MODE=true`, containers não-root, `cap_drop: [ALL]`, `read_only: true` e bloqueio de `/actuator/metrics` e `/actuator/prometheus` na borda Nginx:

```bash
cp .env.example .env
# Edite .env definindo POSTGRES_PASSWORD forte e CORS_ALLOWED_ORIGINS real
docker compose up --build -d
```

### Opção D — Executar Testes Automatizados (Host)

```bash
# Backend: JUnit 5 + Testcontainers PostgreSQL 16 + Flyway V1–V13 + HexagonalArchitectureTest
mvn -f backend/pom.xml test

# Frontend: TypeScript, Vitest + Testing Library e build de produção
npm --prefix frontend run typecheck && npm --prefix frontend run test && npm --prefix frontend run build
```
