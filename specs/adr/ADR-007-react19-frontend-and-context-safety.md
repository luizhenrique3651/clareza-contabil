# ADR-007: Arquitetura Frontend React 19, Design System Semântico, Prevenção de Condições de Corrida e Zero-Trust no Cliente

- **Status:** ACCEPTED (Atualizado em 2026-12-17 para Rebranding UI — Design System Semântico Mourão Clareza, Modo Claro/Escuro e Shell Sidebar + Topbar)
- **Data:** 2026-11-08 (revisão UI: 2026-12-17)
- **Aplica-se a:** `frontend`
- **Tasks Relacionadas:** `CLZ-009`, `CLZ-010`, `CLZ-018`, `CLZ-019`, `CLZ-022`, `CLZ-024`, `CLZ-028`, Rebranding UI (`refact/rebrading-ui`)

---

## Contexto

Em um sistema contábil e financeiro multiempresa e multiunidade, o operador pode alternar rapidamente entre empresas ou unidades no seletor de contexto. Se uma resposta HTTP mais antiga sobrescrever uma mais recente, a interface exibirá dados de uma empresa rotulados com o nome de outra. Além disso, o armazenamento local do navegador (`localStorage` / `sessionStorage`) não é confiável para decisões de autorização, e a política CSP estrita definida em [`ADR-008`](./ADR-008-observability-hardening-and-cutover.md) proíbe scripts inline e CDNs externos.

Com a consolidação dos módulos Financeiro, Conciliação Bancária, Contabilidade/Relatórios e Administração IAM (`CLZ-018` a `CLZ-028`), o Rebranding UI unifica a interface sob um **Design System Semântico** da marca **Mourão Clareza** (Marinho, Dourado e Marfim) com suporte nativo a **Modo Claro e Modo Escuro**, **Sidebar fixa colapsável + Topbar enxuta** e estados visuais consistentes em todo o aplicativo.

---

## Decisão

### 1. Zero-Trust no Navegador (`safeNavigationStorage` e `safeThemeStorage`) e Conformidade CSP (`ADR-008`)
- **Escopo estrito de `localStorage`:** O `localStorage` do navegador pode armazenar **exclusivamente** duas preferências não sensíveis:
  1. `safeNavigationStorage` (`clareza.navigation.context.v1`): `{ tenantId, companyId, branchId }` para restauração de contexto de navegação;
  2. `safeThemeStorage` (`clareza.ui.theme.v1`): preferência visual de tema estritamente validada por **allowlist fechada** `"light" | "dark"`. Qualquer valor fora da allowlist, ausente ou erro de acesso (`SecurityError` / storage indisponível) deve ser descartado de forma segura com fallback determinístico (`prefers-color-scheme` ou `"light"`).
- **Proibição absoluta de dados sensíveis ou autorização no cliente:** É terminantemente proibido armazenar papéis (`roleCode`), permissões (`permissions[]`), tokens de sessão (`clareza_session`), senhas, `password_hash`, `token_hash`, `ip_hash` ou dados financeiros em `localStorage` ou `sessionStorage` (`ADR-009`).
- **Autoridade exclusiva do servidor:** Toda autorização visual (visibilidade de módulos na sidebar, abas e ações) deriva exclusivamente da resposta fresca de `GET /api/v1/me` e é revalidada pelo backend em cada requisição.
- **Preservação integral da CSP estrita (`ADR-008 §3.1` / `frontend/nginx.conf`):**
  - É **proibido** inserir qualquer `<script>` inline em `frontend/index.html` (inclusive scripts de bootstrap de tema).
  - É **proibido** importar fontes, ícones ou folhas de estilo de CDNs externos (ex.: Google Fonts, jsDelivr, unpkg), mantendo `default-src 'self'; script-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; object-src 'none'`.
  - A aplicação inicial de `document.documentElement.dataset.theme` (`"light" | "dark"`) e `colorScheme` ocorre de forma síncrona no entrypoint modular `/src/main.tsx` (servido exclusivamente de `'self'`) antes de `createRoot(...).render(...)`.

### 2. Prevenção de Condição de Corrida (`ApplicationContext.tsx`)
- Toda troca de contexto cancela imediatamente a requisição anterior via `AbortController` e incrementa um contador monotônico (`requestSeqRef`).
- Respostas cujo número de sequência seja anterior ao `requestSeqRef.current` são descartadas silenciosamente.
- Ao trocar empresa, filial ou filtros de listagem, cursores keyset (`BoundCursorCodec`) e queries dependentes do escopo devem ser resetados/invalidados de forma determinística.
- Caso o servidor retorne `400 INVALID_CONTEXT_SELECTION` (ex.: vínculo revogado), o cliente limpa `safeNavigationStorage` e recarrega automaticamente o contexto padrão autorizado.

### 3. Design System Semântico Mourão Clareza & Modo Claro/Escuro
- **Identidade de marca preservada:** Manter a paleta institucional executiva **Mourão Clareza** — Marinho (`#112239`), Dourado (`#c5a059`) e Marfim (`#f7f4ec`) — com tipografia `Manrope` / `Newsreader` (exclusivamente via assets locais `'self'` ou fallback do sistema, sem CDNs externos).
- **Camada obrigatória de Tokens Semânticos CSS:** Todos os componentes e páginas devem consumir exclusivamente variáveis semânticas `--clz-*` definidas para `[data-theme="light"]` (`:root`, `color-scheme: light`) e `[data-theme="dark"]` (`color-scheme: dark`), eliminando cores hardcoded em componentes:

| Token CSS | Papel Semântico | Diretriz Claro (`data-theme="light"`) | Diretriz Escuro (`data-theme="dark"`) |
|---|---|---|---|
| `--clz-bg` | Fundo principal da aplicação | Marfim suave (`#f7f4ec` / derivação neutra quente) | Marinho profundo (`#0b1524` / derivação escura sóbria) |
| `--clz-surface` | Superfície primária (cards, tabelas, sidebar) | Branco / marfim claro elevado | Marinho intermediário (`#112239` / derivação de painel) |
| `--clz-surface-raised` | Superfície elevada (modais, popovers, cabeçalhos sticky, hover) | Superfície elevada com separação nítida | Superfície elevada mais clara que `--clz-surface` |
| `--clz-text` | Texto primário | Marinho escuro de alto contraste | Marfim claro de alto contraste |
| `--clz-text-muted` | Texto secundário, rótulos e metadados | Neutro frio/marinho médio ($\ge 4.5:1$) | Neutro marfim suave ($\ge 4.5:1$) |
| `--clz-border` | Divisores, contornos de tabela e inputs | Borda sutil compatível com fundo claro | Borda translúcida/marinho claro com separação legível |
| `--clz-brand` | Ação primária e destaque institucional | Marinho executivo (`#112239`) | Variante luminosa/contrastada sobre fundo escuro ($\ge 4.5:1$) |
| `--clz-accent` | Acento institucional e estado ativo | Dourado Mourão (`#c5a059` ajustado p/ contraste) | Dourado luminoso legível sobre marinho escuro |
| `--clz-positive` | Receitas, baixas liquidadas, conciliado, balanceado | Verde semântico ($\ge 4.5:1$ sobre superfície) | Verde claro acessível sobre superfície escura |
| `--clz-attention` | Pendências, parcial, rascunho, avisos | Âmbar/ocre semântico ($\ge 4.5:1$) | Âmbar luminoso acessível sobre superfície escura |
| `--clz-critical` | Vencidos (`OVERDUE`), erros RFC 9457, bloqueios | Vermelho semântico ($\ge 4.5:1$) | Vermelho claro acessível sobre superfície escura |

- **Acessibilidade e Contraste (WCAG AA):**
  - Todo par texto/fundo nos modos `light` e `dark` DEVE atingir contraste mínimo **WCAG AA $\ge 4.5:1$** (e $\ge 3:1$ para texto grande, ícones funcionais e indicadores de foco `:focus-visible`).
- **Precisão e Alinhamento Numérico (`ADR-005`):**
  - `font-variant-numeric: tabular-nums` é **obrigatório** em todos os valores `Money`, cartões de KPI, tabelas financeiras/bancárias, Balancete, Razão Analítico, DRE, datas e percentuais.
- **Honestidade Operacional:**
  - Qualquer seção demonstrativa deve exibir badge explícito `Demo` / `Dados demonstrativos`, nunca afirmando que dados simulados estão "conciliados" ou "auditados"; relatórios contábeis vazios exibem estado explícito (`EMPTY_NO_POSTINGS`) sem números fictícios.

### 4. Anatomia do Shell e Estados Visuais Completos
- **Sidebar Lateral Fixa (colapsável em mobile/tablet):**
  - Fixa em desktop com identidade **Mourão Clareza** e alternância para drawer/off-canvas acessível em mobile (fechamento por `Escape`, backdrop e retorno de foco ao gatilho).
  - Lista exclusivamente os módulos autorizados pelas permissões efetivas de `GET /api/v1/me` (ex.: Financeiro AP/AR, Conciliação Bancária, Contabilidade & Relatórios, Administração IAM), sinalizando a rota ativa com `aria-current="page"`.
- **Topbar Enxuta:**
  - Mantém apenas controles globais de alto valor: botão de colapso/menu da sidebar, identificação da visão ativa, **seletor de empresa/filial** (`ApplicationContext`), **toggle de tema Claro/Escuro** (`safeThemeStorage`, com rótulo acessível), acesso a **Minha Conta** (troca de senha e gestão de sessões de `CLZ-028`) e botão **Sair** (`POST /api/v1/auth/logout`).
- **Estados Visuais Obrigatórios em Todo o Sistema:**
  1. **`loading` / skeleton:** placeholders estruturais estáveis (sem salto de layout) com `aria-busy="true"`;
  2. **`empty`:** mensagem clara de ausência de registros no filtro/escopo atual e ação sugerida quando permitida;
  3. **`error` (RFC 9457):** exibição amigável e auditável de `ProblemDetail` (`detail`, `code`, `requestId` para rastreio em logs `ADR-008` e aviso de espera via `Retry-After` em `429 RATE_LIMIT_EXCEEDED`);
  4. **`disabled`:** botões, filtros e formulários desabilitados por falta de permissão, período contábil fechado ou envio em curso (idempotência), com aparência inequívoca e sem disparar mutações duplicadas;
  5. **`prefers-reduced-motion`:** respeitar `@media (prefers-reduced-motion: reduce)` desativando/reduzindo animações de skeleton, transições de tema e abertura de drawer/modais.

---

## Consequências

- **Positivas:**
  - Consistência visual executiva em modo claro e escuro sob uma única camada de tokens semânticos (`--clz-*`), com leitura numérica tabular precisa e contraste WCAG AA garantido.
  - Zero regressão de segurança: `localStorage` continua estritamente *Zero-Trust* (`safeNavigationStorage` + allowlist fechada em `safeThemeStorage`) e a CSP de `ADR-008` permanece intacta (sem scripts inline nem CDNs externos).
  - Navegação mais escalável para todos os módulos do sistema (Financeiro, Conciliação, Contabilidade e IAM) via Sidebar fixa + Topbar enxuta.
- **Trade-offs:**
  - Como scripts inline em `index.html` são proibidos pela CSP, o tema salvo é aplicado no primeiro tick síncrono do bundle `/src/main.tsx` (evitando relaxar `script-src 'self'`).
