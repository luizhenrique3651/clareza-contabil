# ADR-008: Observabilidade Estruturada sem PII, Hardening HTTP/Segurança e Cutover Definitivo (`EPIC-08`)

- **Status:** ACCEPTED (Especificação SDD fechada e endurecida após revisão adversarial para `EPIC-08` — `CLZ-023`, `CLZ-024`, `CLZ-025`, alinhada ao stack real Spring Boot `3.3.0` / Java 21 / PostgreSQL 16 / React 19)
- **Data:** 2026-12-06
- **Aplica-se a:** `shared`, `iam`, `financial`, `reconciliation`, `accounting`, `frontend`, operação e CI/CD
- **Tasks Relacionadas:** `CLZ-023`, `CLZ-024`, `CLZ-025`

---

## 1. Contexto

Concluídas as entregas funcionais de IAM (`EPIC-03`), Núcleo Financeiro AP/AR (`EPIC-04`), Conciliação Bancária (`EPIC-05`), Workspaces React 19 (`EPIC-06`) e Motor Contábil de Partidas Dobradas + Relatórios Derivados (`EPIC-07`), restam os requisitos não funcionais e operacionais indispensáveis para homologação e produção corporativa:

1. **Observabilidade auditável e segura (`CLZ-023`):** atualmente `backend/pom.xml` inclui apenas `spring-boot-starter-actuator` (sem `micrometer-registry-prometheus`), `application.yml` expõe `health,info,metrics` na porta principal `8080`, não existe `logback-spring.xml` com formato JSON estruturado nem propagação sistemática de `MDC` (`requestId`, `tenantId`, `companyId`, `branchId`, `userId`), e `/actuator/health/liveness` / `/readiness` não estão diferenciados na cadeia `ClarezaSecurityConfig`.
2. **Hardening HTTP e defesa em profundidade (`CLZ-024`):** `ClarezaSecurityConfig` ainda não configura cabeçalhos de segurança (`CSP`, `HSTS`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`), política CORS estrita parametrizável, rate limiting em 2 estágios (pré-auth IP e pós-auth tenant/usuário) nem trava *fail-fast* de inicialização contra configurações inseguras em produção/staging.
3. **Cutover controlado e descomissionamento do legado (`CLZ-025`):** o diretório `legacy/` permanece congelado como oráculo somente leitura e precisa de critérios objetivos de corte, rollback e arquivamento definitivo.

---

## 2. Decisões para `CLZ-023` — Observabilidade Estruturada sem PII, Métricas e Health Checks Profundos

### 2.1. Logging JSON Estruturado, Sanitização de Correlação e Política Zero-PII (`logback-spring.xml` + `RequestCorrelationFilter`)
- **Formato:** Toda saída de log em perfis não-locais (e no perfil padrão via `clareza.logging.format=json|plain`, default `json`) deve ser emitida como JSON de linha única (`NDJSON`) contendo obrigatoriamente:
  - `timestamp` (ISO-8601 UTC), `level`, `logger`, `thread`, `message`, `service` (`clareza-backend`),
  - chaves `MDC`: `requestId`, `tenantId`, `companyId`, `branchId`, `userId`, `httpMethod`, `httpPath`.
- **Implementação sem dependência obrigatória extra (Spring Boot 3.3.0):** utilizar um `LayoutBase<ILoggingEvent>` / encoder leve em `br.com.mouraoclareza.shared.observability` (com escape JSON estrito via Jackson `JsonMapper` já presente no classpath) configurado em `backend/src/main/resources/logback-spring.xml` — evitando instalar bibliotecas externas sem aprovação explícita.
- **Sanitização centralizada de `X-Request-Id` e `httpPath` (`RequestCorrelationFilter`):**
  - Executa na posição mais externa do `SecurityFilterChain` (antes de `RateLimitFilter` pré-auth e de `ClarezaAuthenticationFilter`).
  - **Prevenção de dupla execução Servlet + Spring Security:** tanto `RequestCorrelationFilter` quanto `RateLimitFilter` (e qualquer filtro adicionado explicitamente ao `SecurityFilterChain`) **NÃO** devem ser registrados duplamente no container servlet — devem ser instanciados fora de `@Component` (via `@Bean` factory ou `new`) **ou** ter `FilterRegistrationBean<...>.setEnabled(false)` explícito.
  - Valida `X-Request-Id` contra `^[A-Za-z0-9._-]{8,64}$`; se ausente ou inválido (prevenção de log/CRLF/header injection), gera `UUID.randomUUID().toString()`.
  - Grava o `requestId` sanitizado no atributo de request **`RequestCorrelationFilter.REQUEST_ID_ATTR`** (`"clareza.requestId"`) e devolve o header `X-Request-Id` em **toda** resposta HTTP (2xx, 4xx, 5xx).
  - **Consumidores obrigatórios do atributo sanitizado:** `ClarezaSecurityConfig` (`authenticationEntryPoint` e `accessDeniedHandler`), `ClarezaAuthenticationFilter` e `GlobalExceptionHandler` DEVEM ler `request.getAttribute(RequestCorrelationFilter.REQUEST_ID_ATTR)` — **é proibido** ler o header HTTP bruto `request.getHeader("X-Request-Id")` diretamente nessas classes (se o atributo estiver ausente em testes unitários isolados, gerar novo UUID em vez de confiar no header bruto).
  - **`httpPath` no MDC:** sanitizar removendo caracteres de controle (`[\r\n\t\p{Cntrl}]`), truncar ao máximo de `160` caracteres e **proibir explicitamente** a inclusão de `request.getQueryString()` no MDC ou em mensagens de log.
  - Após autenticação bem-sucedida em `ClarezaAuthenticationFilter`, injeta no `MDC` apenas UUIDs (`tenantId`, `companyId`, `branchId` se presente, `userId`), com limpeza absoluta `MDC.clear()` em bloco `finally` do `RequestCorrelationFilter`.
- **Regra Inegociável Zero-PII nos Logs:**
  - É **estritamente proibido** logar `email`, `cpf`/`cnpj`/`taxId`/`documentNumber`, nomes de contrapartes (`counterpartyName`/`legalName`), `Authorization`, cookie `clareza_session`, tokens de sessão, `password_hash`, ou corpos JSON brutos de requisições/respostas financeiras ou extratos OFX/CSV.
  - Em `logback-spring.xml`, manter níveis de bind parameters JDBC (`org.springframework.jdbc.core.StatementCreatorUtils` e `org.postgresql.jdbc`) no mínimo em `WARN` (proibido `TRACE`/`DEBUG` de bind parameters em runtime) e nunca logar `FieldError.getRejectedValue()` ou mensagens SQL cruas contendo valores de colunas sensíveis em handlers de exceção.
  - Todo teste de observabilidade em `CLZ-023` deve incluir asserção negativa garantindo que um fluxo autenticado de criação de participante/título (e falha de validação) não emita e-mail, CPF/CNPJ, `rejectedValue` ou token no appender de log capturado.

### 2.2. Métricas Micrometer / Prometheus (Blindagem contra Explosão de Cardinalidade)
- **Dependência opcional (requer confirmação do maestro antes de editar `pom.xml`):** adicionar `io.micrometer:micrometer-registry-prometheus` (gerenciado pelo parent Spring Boot `3.3.0`) para habilitar `/actuator/prometheus`. Enquanto não instalada, as mesmas métricas ficam registradas no `MeterRegistry` do `micrometer-core` já presente no `spring-boot-starter-actuator` e expostas via `/actuator/metrics`.
- **Proibição absoluta de alta cardinalidade em tags:** é **proibido** usar `tenantId`, `companyId`, `userId`, `recordId`, `entryId` ou qualquer UUID/identificador dinâmico como valor de tag Prometheus/Micrometer.
- **Normalização obrigatória da tag `operation` em `IdempotencyExecutor`:**
  - Como serviços de domínio passam chaves de operação com IDs embutidos para o escopo do lock transacional (ex.: `"financial.record.cancel:" + recordId`, `"financial.record.settle:" + recordId`, `"accounting.entry.post:" + entryId`), a métrica `clareza.idempotency.requests.total` **NUNCA** deve emitir a string `operation` bruta como tag!
  - Antes de registrar no `MeterRegistry`, `IdempotencyExecutor` DEVE normalizar a tag `operation` removendo qualquer sufixo a partir de `:` (ex.: `accounting.entry.post:<uuid>` $\rightarrow$ `accounting.entry.post`) **e** validar contra uma *allowlist* fechada de nomes canônicos conhecidos (caindo em `"other"` caso um valor inesperado ou contendo UUID apareça).
- **Métricas de negócio e infraestrutura obrigatórias:**
  - HTTP: `http.server.requests` (latência com histograma/percentis `p50`, `p95`, `p99`, tags `method`, `uri`, `status`, `outcome`).
  - Banco / Pool: métricas nativas `hikaricp.connections.*` e `jdbc.connections.*`.
  - Contadores de domínio (`clareza.*`):
    - `clareza.idempotency.requests.total{operation="<allowlisted_base_op|other>", outcome="executed|replayed|conflict"}`
    - `clareza.financial.settlements.total{record_type="PAYABLE|RECEIVABLE", action="settled|reversed"}`
    - `clareza.reconciliation.matches.total{action="matched|undone"}`
    - `clareza.accounting.entries.total{status="DRAFT|POSTED|REVERSED", source="manual|auto"}`
    - `clareza.security.rate_limit.rejected.total{scope="pre_auth_ip|mutation|read"}`
    - `clareza.security.auth.failures.total{reason="unauthenticated|forbidden|invalid_context"}`

### 2.3. Health Checks Profundos e Política Segura do Actuator
- **Probes separadas Kubernetes/Container (`application.yml`):**
  ```yaml
  management:
    endpoint:
      health:
        probes:
          enabled: true
        show-details: never
        show-components: never
        group:
          liveness:
            include: livenessState
          readiness:
            include: readinessState,db,postgresqlRls
  ```
  - `GET /actuator/health/liveness`: apenas `livenessState` (nunca consulta banco — evita restart loop por indisponibilidade temporária do PostgreSQL).
  - `GET /actuator/health/readiness`: inclui `readinessState`, `db` e o indicador customizado `postgresqlRls` (`PostgreSqlRlsReadinessHealthIndicator`), que executa com **timeout curto** (ex.: `2s` via `SET LOCAL statement_timeout = '2000ms'`):
    1. Em transação `readOnly`, executa `SET LOCAL ROLE clarity_app` e verifica em uma única query leve: `SELECT 1`, `current_user = 'clarity_app'` e `(SELECT rolbypassrls FROM pg_roles WHERE rolname = 'clarity_app') = false`;
    2. **Proibido chamar `Flyway.info()` a cada probe de 5s e proibido executá-lo após `SET LOCAL ROLE clarity_app`:** a integridade das migrations é validada no startup (`flyway.validate-on-migrate=true`, falha *fail-fast* no boot) e, no probe de readiness, verificada por cache leve com TTL (ex.: `60s`) ou contagem rápida de falhas em `flyway_schema_history` (sob conexão do schema owner antes do `SET LOCAL ROLE`, nunca via `Flyway.info()` em cada requisição HTTP).
- **Exposição segura do Actuator (`application.yml` + `ClarezaSecurityConfig` + `ClarezaAuthenticationFilter`):**
  - Na porta pública (`server.port`), `show-details: never` e `show-components: never` são obrigatórios (retorna apenas `{"status":"UP"}` ou `{"status":"DOWN"}`, sem vazar detalhes de banco, versão ou componentes). Detalhes completos (`when_authorized` ou `always`) são permitidos **exclusivamente** quando o Actuator estiver segregado em porta interna de gerência (`management.server.port=${MANAGEMENT_PORT:8081}` ligada em `127.0.0.1` / rede privada).
  - Match exato em `ClarezaAuthenticationFilter.shouldNotFilter` e `ClarezaSecurityConfig`: liberar anonimamente **apenas** os 4 paths exatos:
    - `/actuator/health`, `/actuator/health/liveness`, `/actuator/health/readiness`, `/actuator/info` (nunca usar prefixo aberto `startsWith("/actuator/health")` sem restringir aos subpaths esperados).
  - Endpoints `/actuator/metrics/**` e `/actuator/prometheus` **NUNCA** são `permitAll()` na porta pública:
    - Na porta principal, exigem `.hasAuthority("audit.read")` (nunca `hasRole(...)`, pois `ClarezaAuthenticationFilter` popula `SimpleGrantedAuthority` com códigos de permissão como `"audit.read"`, sem prefixo `ROLE_`);
    - Em produção, preferir segregação completa em `management.server.port` interna.
  - Nunca expor `/actuator/env`, `/actuator/beans`, `/actuator/heapdump`, `/actuator/mappings` ou `/actuator/configprops`.

---

## 3. Decisões para `CLZ-024` — Hardening HTTP, CORS Estrito, Rate Limiting em 2 Estágios e Suíte Final de Segurança

### 3.1. Cabeçalhos de Segurança HTTP (`ClarezaSecurityConfig`)
Toda resposta HTTP da API deve emitir os seguintes cabeçalhos de hardening (configuráveis via `clareza.security.headers.*`):
- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()`
- `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'` (API JSON pura; o frontend SPA serve sua própria CSP estrita no reverse proxy/Nginx com `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; object-src 'none'`).
- `Strict-Transport-Security: max-age=31536000; includeSubDomains`:
  - Quando `clareza.security.headers.hsts-enabled=true`, configurar no Spring Security com **`.requestMatcher(AnyRequestMatcher.INSTANCE)`** (além de respeitar `X-Forwarded-Proto` via `server.forward-headers-strategy=native`), garantindo emissão consistente tanto atrás de reverse proxy TLS (terminação SSL no Nginx/ALB) quanto em testes `MockMvc`.
  - Em desenvolvimento local HTTP puro, manter `clareza.security.headers.hsts-enabled=false`.
- `Cache-Control: no-store` em todos os endpoints `/api/v1/**` (impede cache intermediário de dados contábeis/financeiros multi-tenant).

### 3.2. CORS Estrito Parametrizável
- Habilitar explicitamente **`.cors(Customizer.withDefaults())`** em `ClarezaSecurityConfig` com `CorsConfigurationSource` dirigido por `clareza.security.cors.*`:
  - `allowed-origins`: lista explícita por ambiente (ex.: `${CORS_ALLOWED_ORIGINS:http://localhost:5173}` em dev; domínio HTTPS exato em prod). **Proibido `*`** quando `allow-credentials = true` (bloqueado em startup pelo `SecurityConfigurationGuard`).
  - `allowed-methods`: `GET, POST, PUT, PATCH, DELETE, OPTIONS`.
  - `allowed-headers`: `Authorization, Content-Type, Accept, X-Request-Id, X-Clareza-Tenant-Id, X-Clareza-Company-Id, X-Clareza-Branch-Id, Idempotency-Key`.
  - `exposed-headers`: `X-Request-Id, Idempotency-Replayed, Retry-After`.
  - `allow-credentials`: `true` (suporte ao cookie HttpOnly `clareza_session`).
  - `max-age`: `3600`.
- Origem não autorizada em preflight/requisição não recebe `Access-Control-Allow-Origin` (rejeição *fail-closed*).

### 3.3. Trava *Fail-Fast* de Inicialização (`SecurityConfigurationGuard`)
- Um validador de startup (`SecurityConfigurationGuard`) deve abortar a inicialização da aplicação (`IllegalStateException`) sempre que:
  1. Qualquer perfil ativo (case-insensitive) for `prod`, `production` ou `staging` **OU** `clareza.security.strict-production-mode=true`, e estiver ativo `allow-header-identity-fallback=true` ou `allow-test-email-header=true`;
  2. Em qualquer ambiente, `clareza.security.cors.allow-credentials=true` e `clareza.security.cors.allowed-origins` contiver `"*"` (ou lista vazia/em branco em modo estrito).

### 3.4. Rate Limiting em 2 Estágios (Pré-Auth IP + Pós-Auth Tenant/Usuário) e Proxy Confiável
- **Resolução segura de IP do cliente (anti-spoofing de `X-Forwarded-For`):**
  - Configurar `server.forward-headers-strategy: native` e `server.tomcat.remoteip.internal-proxies` restrito explicitamente às faixas privadas/proxies confiáveis (ex.: `127\.0\.0\.1|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+|192\.168\.\d+\.\d+`), com `server.tomcat.remoteip.remote-ip-header: X-Forwarded-For` e `protocol-header: X-Forwarded-Proto`.
  - Os filtros de rate limit devem ler **exclusivamente `request.getRemoteAddr()`** (nunca fazer parsing manual de `X-Forwarded-For` no Java).
- **Ordem obrigatória dos filtros no `SecurityFilterChain`** (todos sem registro duplicado no container servlet):
  1. `RequestCorrelationFilter` (gera/sanitiza `X-Request-Id` -> `REQUEST_ID_ATTR` + `MDC`)
  2. Spring `CorsFilter` (`.cors(Customizer.withDefaults())`)
  3. **Estágio 1 — `PreAuthIpRateLimitFilter`** (antes de `ClarezaAuthenticationFilter`):
     - Ignora apenas os 4 probes exatos (`/actuator/health`, `/actuator/health/liveness`, `/actuator/health/readiness`, `/actuator/info`) e preflight CORS `OPTIONS`.
     - Protege `app.resolve_session_token` e o pool HikariCP contra DoS pré-autenticação por flood de tokens inválidos ou requisições anônimas.
     - Chave: `pre_auth_ip:<remoteAddr>`, padrão configurável `120 req/min` (burst `40`).
  4. `ClarezaAuthenticationFilter` (resolve sessão, popula `SecurityContextHolder`, `TenantContextHolder` e UUIDs no `MDC`)
  5. **Estágio 2 — `AuthenticatedTenantRateLimitFilter`** (após `ClarezaAuthenticationFilter`):
     - Escritas/mutações (`POST`/`PUT`/`PATCH`/`DELETE` em `/api/v1/**`): chave `mutation:<tenantId>:<userId>`, padrão `60 req/min` (burst `20`); uploads `/api/v1/bank-statement-imports`: `15 req/min`.
     - Leituras (`GET` em `/api/v1/**`): chave `read:<tenantId>:<userId>`, padrão `300 req/min` (burst `60`).
- **Comportamento determinístico quando `maxEntries` (`10_000`) lota (anti-OOM e anti-bypass):**
  - Armazenamento *thread-safe* com capacidade limitada (`maxEntries = 10_000`, janela expirada purgada periodicamente).
  - Se `store.size() >= maxEntries` para uma chave inédita mesmo após purga de entradas expiradas:
    - Aplicar política **evicção LRU** (removendo a entrada menos recentemente acessada) **OU** redirecionar a requisição para um **bucket global *fail-closed*** (`global_overflow`, com capacidade restrita $\rightarrow$ HTTP `429`) — **nunca** abrir *fail-open* nem crescer o mapa sem limite.
- **Contrato de resposta ao exceder limite (RFC 9457):**
  - HTTP **`429 Too Many Requests`**, `Content-Type: application/problem+json`, header `Retry-After: <segundos>`, `type: "https://clareza.example/problems/rate-limit-exceeded"`, `code: "RATE_LIMIT_EXCEEDED"`, `requestId` (lido de `REQUEST_ID_ATTR`).
  - Desabilitável em testes não relacionados via `clareza.security.rate-limit.enabled=false` (default `true` em runtime).

### 3.5. Bateria Final de Testes de Segurança, Isolamento Multi-Tenant e Concorrência (`CLZ-024`)
Suíte dedicada (`SecurityAndMultiTenantHardeningIntegrationTest` com Testcontainers PostgreSQL 16) cobrindo obrigatoriamente:
1. **Isolamento Cross-Tenant / Cross-Company / Cross-Branch:** tentativas de leitura e escrita cruzadas em todos os módulos (`financial`, `reconciliation`, `accounting` — contas, lançamentos, períodos, posting settings e relatórios Balancete/Razão/DRE), comprovando `403`/`404` e zero vazamento sob pool HikariCP restrito (`maximumPoolSize = 2`).
2. **Escalonamento RBAC Negado (*Fail-Closed*):** usuário `VIEWER`/`AUDITOR`/`no_permissions` bloqueado em todas as mutações; usuário `payables.*` bloqueado em `RECEIVABLE` e vice-versa; usuário `BRANCH` bloqueado com `403 FORBIDDEN` (nunca `500`) em mutações de `accounts`, `accounting_periods` e `accounting_posting_settings`.
3. **Concorrência Real (`ExecutorService` + `CountDownLatch`):**
   - `N` threads simultâneas com mesma `Idempotency-Key` (apenas 1 efeito colateral + 1 `audit_log`, `N-1` replays `Idempotency-Replayed: true`);
   - Corrida entre `POST /accounting/periods/{y}/{m}/close` e `POST /accounting/entries` no mesmo mês (serialização determinística pelo `pg_advisory_xact_lock`, nunca permitindo fechar período com `DRAFT` ou postar em período fechado);
   - Corrida de duplo estorno simultâneo no mesmo lançamento contábil `POSTED` (apenas 1 estorno bem-sucedido, segundo falha com `409`).
4. **Hardening HTTP, Rate Limit & Observabilidade:** verificação automatizada de `CSP`, `HSTS` (via `AnyRequestMatcher.INSTANCE`), `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `Cache-Control: no-store`, sanitização de `X-Request-Id` malicioso (CRLF/caracteres inválidos substituídos por UUID inclusive em 401/403/422), rejeição CORS de origem não permitida, `429 RATE_LIMIT_EXCEEDED` (pré-auth IP e pós-auth tenant/user) com `Retry-After` e comportamento sob saturação de `maxEntries`, `/actuator/health/liveness` + `/readiness` sem vazar detalhes (`show-details: never`), `/actuator/metrics` bloqueado sem `audit.read` (`hasAuthority`), tag `operation` sem UUIDs em `clareza.idempotency.requests.total`, e ausência total de PII/bind parameters/`rejectedValue` nos logs JSON capturados.

---

## 4. Decisões para `CLZ-025` — Checklist Objetivo de Cutover e Descomissionamento do Legado

O cutover para produção e o descomissionamento definitivo de `legacy/` só podem ser declarados `APROVADA` quando **100% dos itens abaixo** estiverem verificados e evidenciados:

### 4.1. Gates Técnicos Pré-Cutover (Obrigatórios)
- [ ] **Schema & Migrations (`V1`–`V11`):** `flyway validate` e `mvn -f backend/pom.xml test` 100% verdes contra PostgreSQL 16 limpo (Testcontainers) e contra dump sanitizado de homologação, com zero warnings de compilação (`-Xlint:deprecation`) e `HexagonalArchitectureTest` verde.
- [ ] **Frontend React 19:** `npm --prefix frontend run typecheck`, `npm --prefix frontend run test` e `npm --prefix frontend run build` 100% verdes, sem nenhum dado demonstrativo/mock hardcoded nos módulos financeiros, bancários ou contábeis (`dataSource` honesto).
- [ ] **Contratos SDD:** `specs/openapi/clareza-api-v1.yaml` validado (YAML 3.1.0, 0 `$ref` quebradas, 0 `operationId` duplicados) e 100% aderente aos controllers em produção.
- [ ] **Segurança de Produção:** `ALLOW_HEADER_IDENTITY_FALLBACK=false`, `ALLOW_TEST_EMAIL_HEADER=false`, `CORS_ALLOWED_ORIGINS` restrito ao domínio HTTPS oficial (sem `*`), `HSTS` ativo, `rate-limit` em 2 estágios ativo, `/actuator/health` com `show-details: never` na porta pública, `/actuator/prometheus` e `/actuator/metrics` inacessíveis publicamente, role `clarity_app` confirmada `NOBYPASSRLS` e sem `DELETE` em `audit_logs`, `user_sessions`, `payments`, `receipts`, `accounts`, `accounting_periods` e `accounting_posting_settings`.
- [ ] **Paridade Operacional com Legado:** fluxos ponta a ponta validados em homologação — `/me` + troca de empresa/filial, CRUD de catálogos, AP/AR + baixa parcial/total + estorno + cancelamento, importação OFX/CSV + conciliação 1:1 + reversão, plano de contas + partidas dobradas + fechamento/reabertura de período + contabilização automática + Balancete/Razão/DRE com drill-down.

### 4.2. Janela de Cutover & Plano de Rollback
1. **Backup pré-corte:** snapshot lógico (`pg_dump --format=custom`) + verificação de restauração antes de aplicar migrations incrementais (`V8`–`V11`) no banco alvo.
2. **Aplicação de migrations (`V8`–`V11`):** todas são puramente aditivas/não-destrutivas em relação a `V1`–`V7` (nenhuma tabela ou coluna do legado é removida na janela de corte).
3. **Smoke test pós-deploy:**
   - `GET /actuator/health/liveness` e `/readiness` retornam `200 {"status":"UP"}` sem vazamento de detalhes;
   - `GET /api/v1/me` com sessão real retorna `200` com `X-Request-Id` e headers de hardening;
   - Escrita de verificação em empresa sandbox + estorno limpo confirmam RLS, idempotência e trilha `audit_logs` com `integrity_hash` íntegro.
4. **Critério e Ressalva de Rollback:**
   - Caso erro `5xx > 1%` em 5 minutos, falha de autenticação em massa ou inconsistência contábil, reverter roteamento HTTP (reverse proxy) / binário para a versão anterior sem perda de dados (migrations `V8`–`V11` são retrocompatíveis com as leituras e escritas financeiras/bancárias de `V1`–`V7`).
   - **Ressalva operacional explícita:** durante um rollback apenas de binário/proxy (sem restore de snapshot), as restrições de privilégio de `V9` (`REVOKE UPDATE, DELETE ON user_sessions`) e as triggers/constraints aditivas de `V10`/`V11` (em `accounts`, `accounting_periods`, `accounting_posting_settings`, `journal_entries` e `journal_entry_lines`) **permanecem ativas no PostgreSQL** — compatíveis com `V1`–`V7` (já que o legado não escreve em `user_sessions` nem nas tabelas contábeis), mas qualquer reversão de DDL exigiria restauração do snapshot pré-corte.

### 4.3. Descomissionamento Definitivo de `legacy/`
- [ ] Período de estabilização em produção concluído sem incidentes críticos de paridade.
- [ ] Tag Git imutável criada preservando o histórico completo do protótipo (ex.: `archive/legacy-pre-decommission-v1`) — exigindo aprovação explícita do maestro/usuário antes de qualquer `git tag`/`git commit`/`git push`.
- [ ] Remoção do diretório `legacy/` do branch principal (ou consolidação em documentação histórica), atualização final de `docs/ESTADO_ATUAL.md` e `docs/ROADMAP_MASTER.md` marcando `EPIC-08` (`CLZ-023` a `CLZ-025`) como `APROVADA`.

---

## 5. Consequências

- **Positivas:**
  - Elimina explosão de cardinalidade Prometheus, injeção de `X-Request-Id`, dupla execução de filtros, DoS pré-auth sobre o PostgreSQL, spoofing de `X-Forwarded-For`, vazamento de PII/bind parameters em logs e exposição indevida do Actuator — tudo sem introduzir dependências não aprovadas.
  - Garante paridade verificável de segurança multi-tenant e concorrência real sob PostgreSQL 16 antes do cutover.
  - Define critérios objetivos de Go/No-Go e rollback consciente das triggers/privilégios de `V9`–`V11` para aposentadoria definitiva de `legacy/`.
- **Negativas / Trade-offs:**
  - Rate limiting em memória por instância (com cap `maxEntries` + LRU/bucket global *fail-closed*) é determinístico e sem dependências extras para monólito de instância única, exigindo migração futura para backend distribuído (Redis) caso o backend escale horizontalmente para múltiplas réplicas.
