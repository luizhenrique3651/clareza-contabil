import { ClarezaApiError } from "@/shared/api/http-client";

interface ProblemAlertProps {
  error: unknown;
  fallbackMessage?: string;
}

export function ProblemAlert({
  error,
  fallbackMessage = "Não foi possível concluir a operação.",
}: ProblemAlertProps) {
  if (!error) return null;

  if (error instanceof ClarezaApiError) {
    const { problem, retryAfterSeconds } = error;
    const isRateLimited = problem.status === 429 || problem.code === "RATE_LIMIT_EXCEEDED";

    return (
      <div role="alert" className="clz-alert clz-alert-error">
        <div>
          <strong>
            {isRateLimited
              ? "Limite de requisições atingido"
              : problem.title || "Erro de validação"}
          </strong>
          {problem.code ? <span className="clz-code-tag">{problem.code}</span> : null}
        </div>
        <p style={{ margin: "0.25rem 0 0" }}>{problem.detail || fallbackMessage}</p>
        {isRateLimited && retryAfterSeconds !== undefined ? (
          <p style={{ margin: "0.25rem 0 0", fontWeight: 600 }}>
            Aguarde {retryAfterSeconds} segundo(s) antes de tentar novamente.
          </p>
        ) : null}
        {problem.errors && problem.errors.length > 0 ? (
          <ul style={{ margin: "0.5rem 0 0", paddingLeft: "1.25rem" }}>
            {problem.errors.map((item, idx) => (
              <li key={`${item.field}-${item.code}-${idx}`}>
                <strong>{item.field}:</strong> {item.message}
              </li>
            ))}
          </ul>
        ) : null}
        {problem.requestId ? (
          <p style={{ margin: "0.35rem 0 0", fontSize: "0.75rem", opacity: 0.8 }}>
            Ref.: {problem.requestId}
          </p>
        ) : null}
      </div>
    );
  }

  const message = error instanceof Error ? error.message : fallbackMessage;
  return (
    <div role="alert" className="clz-alert clz-alert-error">
      <strong>Erro</strong>
      <p style={{ margin: "0.25rem 0 0" }}>{message}</p>
    </div>
  );
}
