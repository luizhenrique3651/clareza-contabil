import React from "react";

interface ApplicationErrorBoundaryProps {
  children: React.ReactNode;
  onReload?: () => void;
}

interface ApplicationErrorBoundaryState {
  hasError: boolean;
}

/**
 * ErrorBoundary global seguro (ADR-007 / ADR-008):
 * captura falhas inesperadas de renderização sem expor stacktraces ou dados sensíveis.
 */
export class ApplicationErrorBoundary extends React.Component<
  ApplicationErrorBoundaryProps,
  ApplicationErrorBoundaryState
> {
  constructor(props: ApplicationErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): ApplicationErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: React.ErrorInfo): void {
    // Intencionalmente não grava dados sensíveis ou permissões em storage.
  }

  private handleReload = () => {
    if (this.props.onReload) {
      this.props.onReload();
      return;
    }
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <main style={{ padding: "3rem", maxWidth: "720px", margin: "0 auto" }}>
          <section role="alert" className="clz-card">
            <h1 className="serif-heading" style={{ marginTop: 0 }}>
              Ocorreu uma falha inesperada na interface
            </h1>
            <p className="clz-muted">
              Por segurança, os detalhes técnicos não são exibidos. Recarregue a página para
              restaurar o ambiente operacional.
            </p>
            <button type="button" className="clz-btn clz-btn-primary" onClick={this.handleReload}>
              Recarregar aplicação
            </button>
          </section>
        </main>
      );
    }

    return this.props.children;
  }
}
