# CHECKLIST EXECUTÁVEL DE CUTOVER E DESCOMISSIONAMENTO (`CLZ-025`)

> **Referência normativa:** [`specs/adr/ADR-007-react19-frontend-and-context-safety.md`](../specs/adr/ADR-007-react19-frontend-and-context-safety.md), [`specs/adr/ADR-008-observability-hardening-and-cutover.md`](../specs/adr/ADR-008-observability-hardening-and-cutover.md) (§4) e [`specs/adr/ADR-009-iam-administration-and-session-lifecycle.md`](../specs/adr/ADR-009-iam-administration-and-session-lifecycle.md)  
> **Escopo:** Promoção definitiva do stack **Java 21 (Spring Boot 3.3, Pure JDBC, Flyway `V1`–`V13`, PostgreSQL 16 RLS) + React 19 (Vite 6, TypeScript, TanStack Query, Design System Semântico `--clz-*` Light/Dark)** para produção e arquivamento/descomissionamento do diretório congelado `legacy/` (e symlink `_legacy_reference`).

---

## 1. Gates Técnicos Pré-Cutover (Go / No-Go Obrigatório)

Nenhum cutover deve ser iniciado enquanto qualquer item abaixo falhar:

### 1.1. Backend, Migrations (`V1`–`V13`) e Arquitetura Hexagonal
- [x] **Linux (SDKMAN Java 21):** *(verificado pós-`EPIC-09`: `44/44` PASS, `0` skipped, compilação com `0` warnings em `-Xlint:deprecation`)*
  ```bash
  JAVA_HOME="$HOME/.sdkman/candidates/java/current" mvn -f backend/pom.xml clean test
  ```
- [ ] **macOS (Homebrew OpenJDK 21):**
  ```bash
  JAVA_HOME=/opt/homebrew/opt/openjdk /opt/homebrew/bin/mvn -f backend/pom.xml clean test
  ```
- [x] Todos os testes unitários, `HexagonalArchitectureTest`, `PostgreSqlSchemaAndRlsIntegrationTest`, `SecurityAndMultiTenantHardeningIntegrationTest` (`CLZ-024`), autenticação `V12` e testes IAM `V13` (`CLZ-026`/`CLZ-027`) **100% verdes**, com **zero warnings** em `-Xlint:deprecation`.
- [x] Empacotamento executável validado (`backend/target/clareza-backend-0.1.0-SNAPSHOT.jar`):
  ```bash
  JAVA_HOME="$HOME/.sdkman/candidates/java/current" mvn -f backend/pom.xml -DskipTests package
  ```

### 1.2. Frontend React 19 (Typecheck, Vitest e Build de Produção)
- [x] Executar e confirmar 100% PASS sem erros nem mocks hardcoded nos módulos de autenticação, administração IAM/Minha Conta, financeiro, bancário, contábil e Rebranding UI (`Private Banking` + `Swiss Grid`, 11 tokens `--clz-*` Light/Dark, `safeThemeStorage` Zero-Trust + `applyInitialTheme()` síncrono em `src/main.tsx` sem `<script>` inline, Sidebar com menu hambúrguer colapsável desktop/mobile + Topbar enxuta com `ThemeToggleButton` exibindo estado atual, WCAG AA e `tabular-nums`) *(verificado pós-Rebranding UI: `typecheck` OK, `44/44` Vitest PASS em `12` arquivos, `vite build` OK)*:
  ```bash
  npm --prefix frontend run typecheck && npm --prefix frontend run test && npm --prefix frontend run build
  ```

### 1.3. Integridade do Contrato OpenAPI (`specs/openapi/clareza-api-v1.yaml`)
- [x] Validar sintaxe YAML 3.1.0, zero `$ref` quebradas e zero `operationId` duplicados *(verificado pós-`EPIC-09`: `48` paths, `62` ops, `110` schemas, `0` broken refs)*:
  ```bash
  python3 -c "
  import yaml
  doc = yaml.safe_load(open('specs/openapi/clareza-api-v1.yaml'))
  def check_refs(n):
      if isinstance(n, dict):
          if '\$ref' in n and n['\$ref'].startswith('#/'):
              cur = doc
              for p in n['\$ref'][2:].split('/'):
                  cur = cur[p]
          for v in n.values(): check_refs(v)
      elif isinstance(n, list):
          for v in n: check_refs(v)
  check_refs(doc)
  ops = [o['operationId'] for p in doc['paths'].values() for o in p.values() if isinstance(o, dict) and 'operationId' in o]
  assert len(ops) == len(set(ops))
  print(f'OK: {len(doc[\"paths\"])} paths, {len(ops)} ops, {len(doc[\"components\"][\"schemas\"])} schemas')
  "
  ```

### 1.4. Verificação de Variáveis e Postura de Segurança de Produção (`ADR-008 §2–§3`)
- [ ] `SPRING_PROFILES_ACTIVE=prod` (ou `CLAREZA_SECURITY_STRICT_PRODUCTION_MODE=true`).
- [ ] `ALLOW_HEADER_IDENTITY_FALLBACK=false` e `ALLOW_TEST_EMAIL_HEADER=false` (validado em startup pelo `SecurityConfigurationGuard`).
- [ ] `CORS_ALLOWED_ORIGINS` restrito ao(s) domínio(s) HTTPS oficiais (**proibido `*`** com `allow-credentials=true`).
- [ ] `CLAREZA_SECURITY_HEADERS_HSTS_ENABLED=true` e `CLAREZA_SECURITY_RATE_LIMIT_ENABLED=true`.
- [ ] `SERVER_FORWARD_HEADERS_STRATEGY=native` com `server.tomcat.remoteip.internal-proxies` restrito aos proxies confiáveis.
- [ ] `management.endpoint.health.show-details=never` e `show-components=never` na porta pública; `/actuator/metrics` e `/actuator/prometheus` restritos a `.hasAuthority("audit.read")` ou isolados em `management.server.port` interna.
- [ ] Verificação SQL de privilégios e RLS no banco de homologação/produção:
  ```sql
  SELECT rolname, rolbypassrls FROM pg_roles WHERE rolname = 'clarity_app';
  -- Esperado: rolbypassrls = false

  SELECT table_name, privilege_type
    FROM information_schema.role_table_privileges
   WHERE grantee = 'clarity_app'
     AND table_name IN (
       'audit_logs', 'user_sessions', 'payments', 'receipts',
       'accounts', 'accounting_periods', 'accounting_posting_settings',
       'tenants', 'companies', 'branches', 'users', 'memberships',
       'roles', 'permissions', 'role_permissions'
     )
     AND privilege_type = 'DELETE';
  -- Esperado: 0 linhas
  ```

---

## 2. Janela de Cutover (Execução Passo a Passo)

### Passo 1 — Backup Pré-Corte e Verificação de Restauração
- [ ] Gerar snapshot lógico consistente antes de aplicar qualquer migration incremental (`V8`–`V13`):
  ```bash
  pg_dump --format=custom --no-owner --no-privileges \
    --file="clareza-pre-cutover-$(date -u +%Y%m%dT%H%M%SZ).dump" \
    "$DIRECT_DATABASE_URL"
  ```
- [ ] Validar integridade do arquivo de dump (`pg_restore --list <arquivo.dump> | head -n 40`).

### Passo 2 — Deploy e Aplicação de Migrations Aditivas (`V8`–`V13`)
- [ ] Subir a nova versão Java 21 (Flyway executa `V8`–`V13` automaticamente com `validate-on-migrate=true`) e publicar os assets estáticos de `frontend/dist/`.
- [ ] Confirmar nos logs JSON estruturados zero erros de boot, zero vazamento de PII e `flyway_schema_history` sem falhas (`success = true` em `V1`–`V13`).

### Passo 3 — Smoke Test Pós-Deploy (Obrigatório antes de liberar tráfego 100%)
- [ ] **Probes sem vazamento de detalhes:**
  ```bash
  curl -sfS -D - "https://$CLAREZA_HOST/actuator/health/liveness"
  curl -sfS -D - "https://$CLAREZA_HOST/actuator/health/readiness"
  # Esperado: HTTP 200 {"status":"UP"} sem bloco "components"/"details"
  ```
- [ ] **Bloqueio de Actuator sensível sem autenticação:**
  ```bash
  curl -sS -o /dev/null -w "%{http_code}\n" "https://$CLAREZA_HOST/actuator/metrics"
  # Esperado: 401 (ou 404/connection refused se segregado em porta interna)
  ```
- [ ] **Autenticação real (`POST /api/v1/auth/login` + `GET /api/v1/me` + `POST /api/v1/auth/logout`) & headers de hardening:**
  ```bash
  curl -sfS -c /tmp/clareza.cookies -D - \
    -H "Content-Type: application/json" \
    -d "{\"email\":\"$SANDBOX_EMAIL\",\"password\":\"$SANDBOX_PASSWORD\"}" \
    "https://$CLAREZA_HOST/api/v1/auth/login"
  # Verificar: HTTP 200, Set-Cookie clareza_session (HttpOnly; Secure; SameSite=Lax), sem token/password_hash no JSON

  curl -sS -b /tmp/clareza.cookies -D - -o /dev/null \
    "https://$CLAREZA_HOST/api/v1/me"
  # Verificar: HTTP 200, X-Request-Id, Strict-Transport-Security,
  # Content-Security-Policy, X-Content-Type-Options: nosniff,
  # X-Frame-Options: DENY, Referrer-Policy, Permissions-Policy, Cache-Control: no-store

  curl -sfS -b /tmp/clareza.cookies \
    "https://$CLAREZA_HOST/api/v1/iam/users?limit=10"
  # Verificar: HTTP 200 (para admin com users.manage), sem passwordHash/password_hash no JSON

  curl -sfS -b /tmp/clareza.cookies \
    "https://$CLAREZA_HOST/api/v1/me/sessions?activeOnly=true"
  # Verificar: HTTP 200 com isCurrent=true na sessão atual, sem tokenHash/ipHash no JSON

  curl -sfS -b /tmp/clareza.cookies -D - -X POST \
    "https://$CLAREZA_HOST/api/v1/auth/logout"
  # Verificar: HTTP 204, Set-Cookie clareza_session com Max-Age=0, e reuso subsequente de /api/v1/me retorna 401
  rm -f /tmp/clareza.cookies
  ```
- [ ] **Fluxo completo em empresa sandbox:** criar título AP/AR $\rightarrow$ baixar $\rightarrow$ verificar lançamento contábil/DRE $\rightarrow$ estornar $\rightarrow$ confirmar `audit_logs` com `integrity_hash` íntegro e saldo final `0.0000`.

---

## 3. Critérios e Procedimento de Rollback

### Gatilhos de Rollback Imediato
Acionar rollback imediatamente se, na janela inicial de observação pós-cutover, ocorrer qualquer um dos eventos:
1. Taxa de respostas `5xx > 1%` por 5 minutos consecutivos;
2. Falha generalizada de autenticação (`/api/v1/me` ou `app.resolve_session_token`) ou erro de RLS (`SQLSTATE 42501`) em fluxos autorizados;
3. Divergência matemática em projeções AP/AR (`payables`/`receivables`), conciliação bancária ou Balancete (`isBalanced = false`).

### Procedimento Seguro de Rollback
1. **Rollback de tráfego/binário (sem perda de dados):** redirecionar o reverse proxy/ingress para a release anterior.
2. **Ressalva operacional de banco (`ADR-008 §4.2` / `ADR-009`):**
   - As migrations `V8`–`V13` são aditivas em relação a `V1`–`V7` (não removem tabelas nem colunas usadas pelo legado).
   - Contudo, em rollback apenas de binário/proxy (sem restore de snapshot), **as restrições de privilégio de `V9` (`REVOKE UPDATE, DELETE ON user_sessions`), as triggers/constraints de `V10`/`V11` (em `accounts`, `accounting_periods`, `accounting_posting_settings`, `journal_entries` e `journal_entry_lines`), a função de lookup de `V12` e as triggers/políticas RLS/revogações de `V13` (sincronismo `auth_identities`, anti-lockout IAM e `REVOKE DELETE` em tabelas IAM) permanecem ativas no PostgreSQL**.
   - Caso seja necessária reversão completa de DDL, executar `pg_restore` do snapshot lógico gerado no Passo 1 em janela controlada de manutenção.

---

## 4. Descomissionamento Definitivo de `legacy/`

Executar **somente após** período de estabilização em produção sem incidentes críticos de paridade e **mediante aprovação explícita do maestro/usuário antes de qualquer `git tag`/`git commit`/`git push`**:

- [ ] Criar tag Git imutável preservando o snapshot completo do legado:
  ```bash
  git tag -a archive/legacy-pre-decommission-v1 -m "Snapshot final antes da remocao do diretorio legacy/"
  ```
- [ ] Remover o diretório `legacy/` **e o symlink `_legacy_reference`** do branch principal após confirmação do usuário.
- [ ] Atualizar [`docs/ESTADO_ATUAL.md`](./ESTADO_ATUAL.md) e [`docs/ROADMAP_MASTER.md`](./ROADMAP_MASTER.md) marcando `EPIC-08` (`CLZ-023`, `CLZ-024`, `CLZ-025`) como `APROVADA` e encerrando formalmente a refatoração SDD.
