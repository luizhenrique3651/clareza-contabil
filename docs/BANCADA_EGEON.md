# BANCADA EGEON — Mourão Clareza Contábil e Financeira

Documento operacional dedicado à bancada **`clareza-contabil`** no **Egeon Deck**: papéis, escopos, topologia de arestas, gates SDD e política de gestão de janela de contexto.

---

## 1. Roster e Topologia da Bancada

| Nó (`id`) | Papel | CLI | Modelo | Esforço | `cwd` | Escopo de Escrita Exclusivo |
|---|---|---|---|---|---|---|
| `antigravity` | **Maestro** (orquestração, integração, commits locais, aprovação de permissões) | `antigravity` | padrão do maestro | — | `.` | Coordenação geral, `README.md`, `AGENTS.md`, `docs/BANCADA_EGEON.md`, `git commit` (sem `push`) |
| `techlead` | **Tech Lead & Arquiteto SDD** | `antigravity` | `gemini-4-neon` | `high` | `.` | `specs/` (`openapi/`, `adr/`, `features/`) e `docs/` |
| `dev-front` | **Dev Frontend React 19** | `antigravity` | `gemini-4-hydrogen` | `medium` | `frontend` | `frontend/` |
| `dev-back` | **Dev Backend Java 21 + PostgreSQL** | `antigravity` | `gemini-4-hydrogen` | `medium` | `backend` | `backend/` |
| `revisor` | **Revisor Adversarial (Segurança, Arquitetura e Contratos)** | `antigravity` | `gemini-4-neon` | `high` | `.` | **Somente leitura** (nunca edita arquivos) |
| `qa` | **Engenheiro de QA e Guardião dos Gates SDD** | `antigravity` | `gemini-4-hydrogen` | `medium` | `.` | Apenas testes (`backend/src/test/`, `frontend/src/**/*.test.*`) |
| `infra` | **Engenheiro de Infraestrutura, DevOps e Runtime Local** | `antigravity` | `gemini-4-hydrogen` | `medium` (`accept-edits`) | `.` | `Dockerfile*`, `docker-compose*.yml`, `frontend/nginx.conf`, `scripts/`, `.dockerignore`, `.env.example`, `.github/` |

### Arestas Desenhadas
- `antigravity` (maestro) alcança todos os nós diretamente e recebe respostas de todos sem aresta explícita.
- `techlead ↔ dev-front` (`maxSends: 2`) e `techlead ↔ dev-back` (`maxSends: 2`)
- `dev-front ↔ revisor` (`maxSends: 3`) e `dev-back ↔ revisor` (`maxSends: 3`)
- `dev-front ↔ qa` (`maxSends: 3`) e `dev-back ↔ qa` (`maxSends: 3`)
- `infra ↔ revisor` (`maxSends: 3`), `infra ↔ dev-back` (`maxSends: 2`), `infra ↔ dev-front` (`maxSends: 2`) e `infra ↔ qa` (`maxSends: 2`)

---

## 2. Política de Gestão de Contexto da Bancada

| Agente(s) | Quando Limpar a Sessão / Contexto | Ação Obrigatória Após Limpar |
|---|---|---|
| **`dev-front`**, **`dev-back`**, **`revisor`**, **`qa`** | **Ao final de cada atividade/épico concluído** (sessão limpa antes da próxima demanda). | Nenhuma leitura genérica prévia: cada nova delegação enviada pelo maestro deve ser **100% autocontida**, referenciando apenas os ADRs, paths OpenAPI e arquivos da task ativa. |
| **`infra`** | **NÃO limpa** ao final de cada atividade (exceção permanente). | Preserva memória operacional contínua do ambiente local, containers (`clareza-*` vs projetos externos como `dyno-log-*`), portas, volumes, seeds e builds Docker. |
| **`techlead`** | **NÃO limpa** ao final de cada atividade; limpa **somente quando o consumo da janela de contexto ultrapassar 40%**. | **Recontextualização imediata obrigatória** antes de assumir qualquer nova especificação: reler [`AGENTS.md`](../AGENTS.md), [`docs/ESTADO_ATUAL.md`](./ESTADO_ATUAL.md), [`docs/ROADMAP_MASTER.md`](./ROADMAP_MASTER.md), [`docs/DECISOES_ARQUITETURAIS.md`](./DECISOES_ARQUITETURAIS.md), os ADRs aplicáveis em [`specs/adr/`](../specs/adr) e [`specs/openapi/clareza-api-v1.yaml`](../specs/openapi/clareza-api-v1.yaml). |

> **Nota operacional (Egeon Deck / Antigravity CLI):** o CLI `egeon` não executa `/clear` remotamente nem lê a porcentagem exata de contexto de outros cards. Por isso, ao final de cada atividade o maestro informa explicitamente quais cards devem ser limpos (`dev-front`, `dev-back`, `revisor`, `qa`) e, sempre que o usuário limpar o `techlead` (> 40%) e avisar, o maestro dispara imediatamente o prompt de recontextualização documental.

---

## 3. Fluxo Padrão de Execução (SDD + Gates)

1. **Spec First:** `techlead` audita o schema real (`V1`–`V13+`), fecha ADR em `specs/adr/` + contrato em `specs/openapi/clareza-api-v1.yaml` e registra em `docs/DECISOES_ARQUITETURAIS.md` e `docs/ROADMAP_MASTER.md`.
2. **Gate SDD:** `revisor` faz auditoria adversarial da spec antes de liberar código.
3. **Implementação Paralela:** `dev-back` (Java 21 SDKMAN + Pure JDBC + RLS `clarity_app`) e `dev-front` (React 19 + TanStack Query + Zero-Trust `ADR-007`) implementam contra o contrato aprovado.
4. **Gates Independentes:** `revisor` (veredito `APROVADO` com 0 bloqueantes) + `qa` (execução real de `mvn test` com Testcontainers PostgreSQL 16 e `npm typecheck/test/build`).
5. **Runtime & Empacotamento:** `infra` adapta scripts de seed/Docker quando houver nova migration/config, reconstrói e valida smoke tests E2E preservando containers fora de `clareza-*`.
6. **Fechamento Documental & Higiene:** atualizar `specs/adr/`, `specs/openapi/`, `docs/ESTADO_ATUAL.md`, `docs/ROADMAP_MASTER.md`, `docs/DECISOES_ARQUITETURAIS.md`, `docs/CHECKLIST_CUTOVER_CLZ025.md`, `README.md`, `AGENTS.md` e `docs/BANCADA_EGEON.md`; criar commits atômicos locais (sem `git push` sem confirmação); aplicar a política de limpeza de contexto da Seção 2.
