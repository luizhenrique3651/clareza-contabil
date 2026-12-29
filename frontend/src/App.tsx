import { useEffect, useMemo, useRef, useState } from "react";
import { QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeftRight,
  BookOpen,
  LogOut,
  Menu,
  ShieldCheck,
  UserCog,
  Wallet,
  X,
} from "lucide-react";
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
import { BrandMark } from "@/shared/components/BrandMark";
import { SkeletonBlock } from "@/shared/components/SkeletonBlock";
import { ThemeToggleButton } from "@/shared/components/ThemeToggleButton";
import { ThemeProvider } from "@/shared/theme/ThemeContext";

type WorkspaceTab = "financial" | "reconciliation" | "accounting" | "iam";

const TAB_LABELS: Record<WorkspaceTab, string> = {
  financial: "Workspace Financeiro",
  reconciliation: "Conciliação Bancária",
  accounting: "Contabilidade",
  iam: "Administração IAM",
};

function isMobileViewportNow(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(max-width: 960px)").matches;
}

function CommandCenterShell() {
  const { viewState, identity, errorMessage, selectContext, logout } = useApplicationContext();
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("financial");
  const [loggingOut, setLoggingOut] = useState(false);
  const [myAccountOpen, setMyAccountOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() => isMobileViewportNow());
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const queryClient = useQueryClient();

  const showIamTab = identity
    ? canManageIam(identity.activeContext.permissions, identity.activeContext)
    : false;

  useEffect(() => {
    if (viewState === "unauthenticated" || viewState === "forbidden") {
      queryClient.clear();
      setActiveTab("financial");
      setMyAccountOpen(false);
      setMobileMenuOpen(false);
      setSidebarCollapsed(false);
    }
  }, [viewState, queryClient]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(max-width: 960px)");
    const syncViewport = () => {
      const mobile = media.matches;
      setIsMobileViewport(mobile);
      if (!mobile) {
        setMobileMenuOpen(false);
      }
    };
    syncViewport();
    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", syncViewport);
      return () => media.removeEventListener("change", syncViewport);
    }
    window.addEventListener("resize", syncViewport);
    return () => window.removeEventListener("resize", syncViewport);
  }, []);

  useEffect(() => {
    if (viewState === "authenticated" && !showIamTab && activeTab === "iam") {
      setActiveTab("financial");
    }
  }, [viewState, showIamTab, activeTab]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMobileMenuOpen(false);
        menuButtonRef.current?.focus();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [mobileMenuOpen]);

  function selectTab(tab: WorkspaceTab) {
    setActiveTab(tab);
    setMobileMenuOpen(false);
  }

  function handleLogout() {
    setLoggingOut(true);
    void logout().finally(() => {
      queryClient.clear();
      setLoggingOut(false);
    });
  }

  if (viewState === "loading") {
    return (
      <main className="clz-main" aria-busy="true" style={{ paddingTop: "3rem", maxWidth: "780px" }}>
        <div className="clz-card" style={{ padding: "2rem" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "1rem", marginBottom: "1.25rem" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "0.85rem" }}>
              <BrandMark size={48} variant="framed" />
              <div>
                <h1 className="serif-heading" style={{ margin: 0, fontSize: "1.35rem" }}>
                  Mourão Clareza Contábil e Financeira
                </h1>
                <p style={{ margin: "0.2rem 0 0", color: "var(--text-muted)", fontSize: "0.9rem" }}>
                  Carregando seu acesso — consultando sua identidade, empresas, unidades e permissões...
                </p>
              </div>
            </div>
            <ThemeToggleButton />
          </div>
          <SkeletonBlock lines={4} />
        </div>
      </main>
    );
  }

  if (viewState === "unauthenticated") {
    return <LoginPage />;
  }

  if (viewState !== "authenticated" || !identity) {
    return (
      <main className="clz-main" style={{ paddingTop: "3rem", maxWidth: "780px" }}>
        <section role="alert" className="clz-card" style={{ padding: "2rem" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "1rem", marginBottom: "1rem" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "0.85rem" }}>
              <BrandMark size={48} variant="framed" />
              <h1 className="serif-heading" style={{ margin: 0, fontSize: "1.35rem" }}>
                Mourão Clareza Contábil e Financeira
              </h1>
            </div>
            <ThemeToggleButton />
          </div>
          <h2 style={{ marginTop: "0.5rem" }}>Acesso restrito ({viewState})</h2>
          <p style={{ color: "var(--text-muted)" }}>
            {errorMessage ?? "Autentique-se para acessar o ambiente operacional multiempresa."}
          </p>
          <button
            type="button"
            className="clz-btn clz-btn-outline"
            disabled={loggingOut}
            onClick={handleLogout}
          >
            <LogOut size={16} aria-hidden="true" />
            <span>{loggingOut ? "Saindo..." : "Sair"}</span>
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
  const visibleTab: WorkspaceTab = !showIamTab && activeTab === "iam" ? "financial" : activeTab;
  const isSidebarExpanded = isMobileViewport ? mobileMenuOpen : !sidebarCollapsed;

  return (
    <div className={`clz-shell ${sidebarCollapsed ? "is-sidebar-collapsed" : ""}`}>
      {mobileMenuOpen ? (
        <div
          className="clz-sidebar-backdrop is-open"
          onClick={() => {
            setMobileMenuOpen(false);
            menuButtonRef.current?.focus();
          }}
          aria-hidden="true"
        />
      ) : null}

      <aside
        id="clz-main-sidebar"
        className={`clz-sidebar ${mobileMenuOpen ? "is-open" : ""}`}
        aria-label="Navegação principal"
      >
        <div>
          <div className="clz-sidebar-brand">
            <BrandMark size={50} variant="transparent" />
            <div>
              <div className="clz-sidebar-brand-title">Mourão</div>
              <div className="clz-sidebar-brand-sub">Clareza Contábil & Financeiro</div>
            </div>
          </div>

          <nav className="clz-sidebar-nav" role="tablist" aria-label="Módulos operacionais">
            <button
              type="button"
              role="tab"
              aria-selected={visibleTab === "financial"}
              aria-current={visibleTab === "financial" ? "page" : undefined}
              className={`clz-nav-item ${visibleTab === "financial" ? "is-active" : ""}`}
              onClick={() => selectTab("financial")}
            >
              <Wallet size={18} aria-hidden="true" />
              <span>Workspace Financeiro</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={visibleTab === "reconciliation"}
              aria-current={visibleTab === "reconciliation" ? "page" : undefined}
              className={`clz-nav-item ${visibleTab === "reconciliation" ? "is-active" : ""}`}
              onClick={() => selectTab("reconciliation")}
            >
              <ArrowLeftRight size={18} aria-hidden="true" />
              <span>Conciliação Bancária</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={visibleTab === "accounting"}
              aria-current={visibleTab === "accounting" ? "page" : undefined}
              className={`clz-nav-item ${visibleTab === "accounting" ? "is-active" : ""}`}
              onClick={() => selectTab("accounting")}
            >
              <BookOpen size={18} aria-hidden="true" />
              <span>Contabilidade</span>
            </button>

            {showIamTab ? (
              <button
                type="button"
                role="tab"
                aria-selected={visibleTab === "iam"}
                aria-current={visibleTab === "iam" ? "page" : undefined}
                className={`clz-nav-item ${visibleTab === "iam" ? "is-active" : ""}`}
                onClick={() => selectTab("iam")}
              >
                <ShieldCheck size={18} aria-hidden="true" />
                <span>Administração IAM</span>
              </button>
            ) : null}
          </nav>
        </div>

        <div className="clz-sidebar-footer">
          <div style={{ fontWeight: 600, color: "var(--text-on-navy)" }}>{user.name}</div>
          <div style={{ fontSize: "0.76rem", marginTop: "0.2rem" }}>
            Papel: {activeContext.roleCode}
          </div>
          <div style={{ fontSize: "0.74rem", opacity: 0.85, marginTop: "0.15rem" }}>
            {activeContext.tenantName}
          </div>
        </div>
      </aside>

      <div className="clz-shell-content">
        <header className="clz-topbar">
          <div className="clz-topbar-left">
            <button
              ref={menuButtonRef}
              type="button"
              className="clz-btn clz-btn-outline"
              aria-controls="clz-main-sidebar"
              aria-expanded={isSidebarExpanded}
              aria-label={
                isMobileViewport
                  ? mobileMenuOpen
                    ? "Fechar menu"
                    : "Abrir menu"
                  : sidebarCollapsed
                    ? "Expandir menu"
                    : "Recolher menu"
              }
              title={isSidebarExpanded ? "Recolher menu lateral" : "Abrir menu lateral"}
              onClick={() => {
                if (isMobileViewportNow()) {
                  setMobileMenuOpen((prev) => !prev);
                } else {
                  setSidebarCollapsed((prev) => !prev);
                }
              }}
            >
              {isSidebarExpanded && isMobileViewport ? (
                <X size={18} aria-hidden="true" />
              ) : (
                <Menu size={18} aria-hidden="true" />
              )}
            </button>
            <div>
              <div className="serif-heading" style={{ fontSize: "1.12rem", fontWeight: 700 }}>
                {TAB_LABELS[visibleTab]}
              </div>
              <div style={{ fontSize: "0.76rem", color: "var(--text-muted)" }}>
                Mourão Clareza Contábil e Financeira • {activeContext.tenantName}
              </div>
            </div>
          </div>

          <nav className="clz-topbar-controls" aria-label="Seletor de contexto operacional">
            <label className="clz-topbar-select">
              <span>Empresa ativa</span>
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

            <label className="clz-topbar-select">
              <span>Unidade</span>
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

            <ThemeToggleButton />

            <button
              type="button"
              className="clz-btn clz-btn-outline"
              onClick={() => setMyAccountOpen(true)}
            >
              <UserCog size={16} aria-hidden="true" />
              <span>Minha Conta</span>
            </button>

            <button
              type="button"
              className="clz-btn clz-btn-outline"
              disabled={loggingOut}
              onClick={handleLogout}
            >
              <LogOut size={16} aria-hidden="true" />
              <span>{loggingOut ? "Saindo..." : "Sair"}</span>
            </button>
          </nav>
        </header>

        <main className="clz-main">
          {requiresBranchSelection ? (
            <section role="alert" className="clz-card">
              <h2 className="serif-heading" style={{ marginTop: 0 }}>
                Selecione uma unidade autorizada
              </h2>
              <p style={{ color: "var(--text-muted)", marginBottom: 0 }}>
                Seu vínculo atual possui escopo restrito por unidade. Selecione uma das unidades
                autorizadas no cabeçalho para continuar.
              </p>
            </section>
          ) : visibleTab === "financial" ? (
            <FinancialWorkspace />
          ) : visibleTab === "reconciliation" ? (
            <ReconciliationWorkspace />
          ) : visibleTab === "accounting" ? (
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
      </div>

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
    <ThemeProvider>
      <ApplicationErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <ApplicationProvider>
            <CommandCenterShell />
          </ApplicationProvider>
        </QueryClientProvider>
      </ApplicationErrorBoundary>
    </ThemeProvider>
  );
}

export default App;
