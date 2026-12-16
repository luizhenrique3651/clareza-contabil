import { useEffect, useMemo, useState } from "react";
import { QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { ApplicationProvider, useApplicationContext } from "@/features/context-selector/ApplicationContext";
import { AccountingWorkspace } from "@/features/accounting/AccountingWorkspace";
import { LoginPage } from "@/features/auth/LoginPage";
import { canManageIam } from "@/features/auth/permissions";
import { FinancialWorkspace } from "@/features/financial/FinancialWorkspace";
import { MyAccountModal } from "@/features/iam/components/MyAccountModal";
import { IamWorkspace } from "@/features/iam/IamWorkspace";
import { ReconciliationWorkspace } from "@/features/reconciliation/ReconciliationWorkspace";
import { createClarezaQueryClient } from "@/shared/api/query-client";
import { ApplicationErrorBoundary } from "@/shared/components/ApplicationErrorBoundary";

type WorkspaceTab = "financial" | "reconciliation" | "accounting" | "iam";

function CommandCenterShell() {
  const { viewState, identity, errorMessage, selectContext, logout } = useApplicationContext();
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("financial");
  const [loggingOut, setLoggingOut] = useState(false);
  const [myAccountOpen, setMyAccountOpen] = useState(false);
  const queryClient = useQueryClient();

  const showIamTab = identity
    ? canManageIam(identity.activeContext.permissions, identity.activeContext)
    : false;

  useEffect(() => {
    if (viewState === "unauthenticated" || viewState === "forbidden") {
      queryClient.clear();
      setActiveTab("financial");
      setMyAccountOpen(false);
    }
  }, [viewState, queryClient]);

  useEffect(() => {
    if (viewState === "authenticated" && !showIamTab && activeTab === "iam") {
      setActiveTab("financial");
    }
  }, [viewState, showIamTab, activeTab]);

  if (viewState === "loading") {
    return (
      <main style={{ padding: "3rem", maxWidth: "960px", margin: "0 auto" }}>
        <h1 className="serif-heading">Mourão Clareza Contábil e Financeira</h1>
        <p>Carregando seu acesso — consultando sua identidade, empresas, unidades e permissões...</p>
      </main>
    );
  }

  if (viewState === "unauthenticated") {
    return <LoginPage />;
  }

  if (viewState !== "authenticated" || !identity) {
    return (
      <main style={{ padding: "3rem", maxWidth: "960px", margin: "0 auto" }}>
        <h1 className="serif-heading">Mourão Clareza Contábil e Financeira</h1>
        <section role="alert" className="clz-card">
          <h2>Acesso restrito ({viewState})</h2>
          <p>{errorMessage ?? "Autentique-se para acessar o ambiente operacional multiempresa."}</p>
          <button
            type="button"
            className="clz-btn clz-btn-ghost"
            disabled={loggingOut}
            onClick={() => {
              setLoggingOut(true);
              void logout().finally(() => {
                queryClient.clear();
                setLoggingOut(false);
              });
            }}
          >
            {loggingOut ? "Saindo..." : "Sair"}
          </button>
        </section>
      </main>
    );
  }

  const { activeContext, companies, branches, user } = identity;
  const companyBranches = branches.filter((b) => b.companyId === activeContext.companyId);
  const isBranchScopedOnly =
    !activeContext.tenantWideAccess && activeContext.allowedCompanyIds.length === 0;
  const requiresBranchSelection = isBranchScopedOnly && !activeContext.branchId;
  const contextKey = `${activeContext.tenantId}:${activeContext.companyId}:${activeContext.branchId ?? ""}`;

  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>
      <header
        style={{
          background: "var(--color-navy-900)",
          color: "var(--color-ivory-50)",
          padding: "1rem 2rem",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          borderBottom: "2px solid var(--color-gold-500)",
          flexWrap: "wrap",
          gap: "1rem",
        }}
      >
        <div>
          <strong style={{ fontSize: "1.125rem", fontFamily: "var(--font-serif)" }}>
            Mourão Clareza Contábil e Financeira
          </strong>
          <span style={{ marginLeft: "1rem", fontSize: "0.85rem", opacity: 0.85 }}>
            {activeContext.tenantName} • Papel: {activeContext.roleCode} • {user.name}
          </span>
        </div>

        <nav aria-label="Seletor de contexto operacional" style={{ display: "flex", gap: "0.75rem" }}>
          <label>
            <span style={{ fontSize: "0.75rem", display: "block" }}>Empresa ativa</span>
            <select
              aria-label="Empresa ativa"
              value={activeContext.companyId}
              onChange={(e) =>
                void selectContext({
                  tenantId: activeContext.tenantId,
                  companyId: e.target.value,
                  branchId: null,
                })
              }
            >
              {companies.map((company) => (
                <option key={company.id} value={company.id}>
                  {company.tradeName} ({company.taxId})
                </option>
              ))}
            </select>
          </label>

          <label>
            <span style={{ fontSize: "0.75rem", display: "block" }}>Unidade</span>
            <select
              aria-label="Unidade"
              value={activeContext.branchId ?? ""}
              onChange={(e) => {
                const nextBranchId = e.target.value || null;
                if (isBranchScopedOnly && !nextBranchId) {
                  return;
                }
                void selectContext({
                  tenantId: activeContext.tenantId,
                  companyId: activeContext.companyId,
                  branchId: nextBranchId,
                });
              }}
            >
              {isBranchScopedOnly ? (
                activeContext.branchId === null ? (
                  <option value="" disabled>
                    Selecione uma unidade autorizada
                  </option>
                ) : null
              ) : (
                <option value="">Todas as unidades autorizadas</option>
              )}
              {companyBranches.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.code} — {branch.name}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            className="clz-btn clz-btn-ghost"
            style={{ alignSelf: "flex-end" }}
            onClick={() => setMyAccountOpen(true)}
          >
            Minha Conta
          </button>

          <button
            type="button"
            className="clz-btn clz-btn-ghost"
            style={{ alignSelf: "flex-end" }}
            disabled={loggingOut}
            onClick={() => {
              setLoggingOut(true);
              void logout().finally(() => {
                queryClient.clear();
                setLoggingOut(false);
              });
            }}
          >
            {loggingOut ? "Saindo..." : "Sair"}
          </button>
        </nav>
      </header>

      <main style={{ padding: "1.5rem 2rem", maxWidth: "1280px", margin: "0 auto", width: "100%" }}>
        <div className="clz-tabs" role="tablist" aria-label="Módulos operacionais" style={{ marginBottom: "1.25rem" }}>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "financial"}
            className={`clz-tab ${activeTab === "financial" ? "is-active" : ""}`}
            onClick={() => setActiveTab("financial")}
          >
            Workspace Financeiro
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "reconciliation"}
            className={`clz-tab ${activeTab === "reconciliation" ? "is-active" : ""}`}
            onClick={() => setActiveTab("reconciliation")}
          >
            Conciliação Bancária
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "accounting"}
            className={`clz-tab ${activeTab === "accounting" ? "is-active" : ""}`}
            onClick={() => setActiveTab("accounting")}
          >
            Contabilidade
          </button>
          {showIamTab ? (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "iam"}
              className={`clz-tab ${activeTab === "iam" ? "is-active" : ""}`}
              onClick={() => setActiveTab("iam")}
            >
              Administração IAM
            </button>
          ) : null}
        </div>

        {requiresBranchSelection ? (
          <section role="alert" className="clz-card">
            <h2 className="serif-heading" style={{ marginTop: 0 }}>
              Selecione uma unidade autorizada
            </h2>
            <p>
              Seu vínculo atual possui escopo restrito por unidade. Selecione uma das unidades
              autorizadas no cabeçalho para continuar.
            </p>
          </section>
        ) : activeTab === "financial" ? (
          <FinancialWorkspace />
        ) : activeTab === "reconciliation" ? (
          <ReconciliationWorkspace />
        ) : activeTab === "accounting" ? (
          <AccountingWorkspace />
        ) : showIamTab ? (
          <IamWorkspace
            key={contextKey}
            onCurrentSessionRevoked={() => {
              void logout().finally(() => {
                queryClient.clear();
              });
            }}
          />
        ) : (
          <FinancialWorkspace />
        )}
      </main>

      {myAccountOpen ? (
        <MyAccountModal
          key={contextKey}
          context={{
            tenantId: activeContext.tenantId,
            companyId: activeContext.companyId,
            branchId: activeContext.branchId,
          }}
          userName={user.name}
          userEmail={user.email}
          onClose={() => setMyAccountOpen(false)}
          onCurrentSessionRevoked={() => {
            setMyAccountOpen(false);
            void logout().finally(() => {
              queryClient.clear();
            });
          }}
        />
      ) : null}
    </div>
  );
}

export function App() {
  const queryClient = useMemo(() => createClarezaQueryClient(), []);

  return (
    <ApplicationErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <ApplicationProvider>
          <CommandCenterShell />
        </ApplicationProvider>
      </QueryClientProvider>
    </ApplicationErrorBoundary>
  );
}

export default App;
