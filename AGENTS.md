# AGENTS.md — Mourão Clareza Contábil e Financeira (SDD Edition)

## Missão

Você trabalha na refatoração e evolução do **Mourão Clareza Contábil e Financeira**, um sistema financeiro, contábil e empresarial multiempresa, migrado da base prototipada (`.mjs`/Next.js/Vinext congelada em `legacy/`) para **Java 21 (Spring Boot 3.3, Monólito Modular Hexagonal, Flyway, PostgreSQL 16/17 RLS)** e **React 19 (Vite 6, TypeScript, TanStack Query)**.

---

## Documentos Obrigatórios (Ordem de Leitura com *Progressive Disclosure*)

Para otimizar a janela de contexto, leia nesta ordem:

1. [`docs/ESTADO_ATUAL.md`](./docs/ESTADO_ATUAL.md) — estado atual do repositório e o que já está implementado.
2. [`docs/ROADMAP_MASTER.md`](./docs/ROADMAP_MASTER.md) — identifica qual Épico/Sprint e quais Tasks (`CLZ-XXX`) estão `ATIVA`.
3. [`docs/DECISOES_ARQUITETURAIS.md`](./docs/DECISOES_ARQUITETURAIS.md) — **Índice Roteador de ADRs**: consulte a tabela e abra **apenas** os arquivos [`specs/adr/ADR-00X-*.md`](./specs/adr) exigidos pela Task ativa (`ADR-001` a `ADR-009`).
4. [`docs/PROTOCOLO_DE_FASES.md`](./docs/PROTOCOLO_DE_FASES.md) — protocolo de testes e gates.
5. [`docs/PLANO_REFATORACAO_JAVA_REACT_SDD.md`](./docs/PLANO_REFATORACAO_JAVA_REACT_SDD.md) — especificação detalhada dos épicos fundacionais (`CLZ-001` a `CLZ-025`); evoluções subsequentes (`CLZ-026+`) são regidas diretamente pelos respectivos ADRs (`ADR-009+`) e pelo contrato OpenAPI.

---

## Fluxo Obrigatório Spec-Driven Development (SDD)

Para cada Task `CLZ-XXX` ativa:

1. **Spec First (`specs/`):** Verifique o contrato em [`specs/openapi/clareza-api-v1.yaml`](./specs/openapi/clareza-api-v1.yaml), os ADRs aplicáveis em [`specs/adr/`](./specs/adr) e as features BDD em [`specs/features/`](./specs/features).
2. **Consultar Oráculo Legado (`legacy/`):** Sempre confira as regras de negócio, mensagens de erro, códigos de validação e invariantes SQL equivalentes em `legacy/server/*.mjs` e `legacy/tests/*.test.mjs`. Nunca reduza uma garantia existente e nunca edite nada em `legacy/`.
3. **Implementação Limpa (`backend/` e `frontend/`):**
   - **Padrões de Engenharia (Segurança, Manutenibilidade, Legibilidade e Coesão):** Código limpo, coeso e legível por humanos — responsabilidade única por módulo/componente, nomes claros, sem duplicação desnecessária, sem gambiarras ou estilos inline mágicos, e segurança *by design* (fail-closed, Zero-Trust, Zero-PII).
   - **Domínio Java (`*.domain.*`):** Puro, sem dependência de controllers; valores monetários exclusivamente via [`Money`](./backend/src/main/java/br/com/mouraoclareza/shared/domain/Money.java) (`BigDecimal` escala `4`, `ADR-005`).
   - **Schema Real (`V1`–`V13`):** Reutilize exclusivamente tabelas do schema Flyway aplicado; nunca altere migrations já aplicadas (`V1`–`V13`) nem invente tabelas paralelas.
   - **Transação e RLS (`RlsTransactionExecutor`):** Toda query ou comando de negócio deve rodar sob `SET LOCAL ROLE clarity_app` e `set_config('app.*', ..., true)` (`ADR-002`, `ADR-009`).
   - **Idempotência, Auditoria e Cursores (`ADR-006`, `ADR-008`, `ADR-009`):** Toda escrita financeira, bancária, contábil ou administrativa IAM deve usar `IdempotencyExecutor` (`pg_advisory_xact_lock`, allowlist `ClarezaMetrics`) e `AuditTrailService` (`audit_logs` com `integrity_hash` e Zero-PII). Listagens paginadas usam `BoundCursorCodec`.
4. **Revisão Adversarial e Testes:**
   - Crie testes positivos e negativos (acesso cross-tenant, cross-company, cross-branch, anti-escalonamento IAM, anti-lockout, replay com payload divergente, valores negativos/zero/overflow, Zero-PII).
   - **Backend (Linux SDKMAN Java 21):** `JAVA_HOME="$HOME/.sdkman/candidates/java/current" PATH="$HOME/.sdkman/candidates/java/current/bin:$PATH" mvn -f backend/pom.xml test`
   - **Frontend (React 19 + Vitest):** `npm --prefix frontend run typecheck && npm --prefix frontend run test && npm --prefix frontend run build`
5. **Atualização Contínua de Documentação & Estado:**
   - Ao concluir cada Task/Épico, mantenha sincronizados: [`specs/adr/`](./specs/adr) (`ADR-00X`), [`specs/openapi/clareza-api-v1.yaml`](./specs/openapi/clareza-api-v1.yaml), [`docs/ESTADO_ATUAL.md`](./docs/ESTADO_ATUAL.md), [`docs/ROADMAP_MASTER.md`](./docs/ROADMAP_MASTER.md), [`docs/DECISOES_ARQUITETURAIS.md`](./docs/DECISOES_ARQUITETURAIS.md), [`docs/CHECKLIST_CUTOVER_CLZ025.md`](./docs/CHECKLIST_CUTOVER_CLZ025.md), [`README.md`](./README.md) e [`AGENTS.md`](./AGENTS.md), e faça commit atômico rastreável (sem `git push` sem confirmação).
   - Para topologia multiagente, papéis e política de limpeza de contexto da bancada Egeon Deck, consulte [`docs/BANCADA_EGEON.md`](./docs/BANCADA_EGEON.md).
