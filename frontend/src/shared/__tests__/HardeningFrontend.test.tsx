import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProblemAlert } from "@/features/financial/components/ProblemAlert";
import { apiRequest, ClarezaApiError } from "@/shared/api/http-client";
import { createClarezaQueryClient, shouldRetryQuery } from "@/shared/api/query-client";
import { ApplicationErrorBoundary } from "@/shared/components/ApplicationErrorBoundary";

function BrokenComponent(): never {
  throw new Error("SECRET_INTERNAL_STACKTRACE_DO_NOT_LEAK");
}

function RateLimitedProbe() {
  const query = useQuery({
    queryKey: ["probe-429"],
    queryFn: () => apiRequest("/api/v1/financial-summary"),
  });
  if (query.error) {
    return <ProblemAlert error={query.error} />;
  }
  return <div>ok</div>;
}

describe("Hardening Frontend (CLZ-024 / ADR-008)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("lê Retry-After em 429 RATE_LIMIT_EXCEEDED, exibe aviso na UI e não faz retry automático no QueryClient", async () => {
    let fetchCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      fetchCalls += 1;
      return new Response(
        JSON.stringify({
          type: "https://clareza.example/problems/rate-limit-exceeded",
          title: "Muitas requisições",
          status: 429,
          detail: "Muitas requisições em sequência.",
          code: "RATE_LIMIT_EXCEEDED",
        }),
        {
          status: 429,
          headers: {
            "Content-Type": "application/problem+json",
            "Retry-After": "30",
          },
        },
      );
    });

    const queryClient = createClarezaQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <RateLimitedProbe />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("Limite de requisições atingido")).toBeInTheDocument();
    expect(screen.getByText("Aguarde 30 segundo(s) antes de tentar novamente.")).toBeInTheDocument();
    expect(screen.getByText("RATE_LIMIT_EXCEEDED")).toBeInTheDocument();
    await waitFor(() => expect(fetchCalls).toBe(1));
  });

  it("shouldRetryQuery bloqueia retries em 4xx/429 e permite apenas até 2 retries em 5xx/rede", () => {
    for (const status of [400, 401, 403, 404, 409, 422, 429]) {
      const err = new ClarezaApiError({
        type: "https://clareza.example/problems/err",
        title: "Erro",
        status,
        detail: "Erro determinístico",
        code: "ERR",
      });
      expect(shouldRetryQuery(0, err)).toBe(false);
    }

    const err503 = new ClarezaApiError({
      type: "https://clareza.example/problems/unavailable",
      title: "Indisponível",
      status: 503,
      detail: "Serviço temporariamente indisponível",
      code: "SERVICE_UNAVAILABLE",
    });
    expect(shouldRetryQuery(0, err503)).toBe(true);
    expect(shouldRetryQuery(1, err503)).toBe(true);
    expect(shouldRetryQuery(2, err503)).toBe(false);
    expect(shouldRetryQuery(0, new TypeError("Network error"))).toBe(true);
    expect(shouldRetryQuery(2, new TypeError("Network error"))).toBe(false);
  });

  it("ApplicationErrorBoundary exibe fallback seguro sem vazar stacktrace nem alterar localStorage", () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const onReload = vi.fn();

    render(
      <ApplicationErrorBoundary onReload={onReload}>
        <BrokenComponent />
      </ApplicationErrorBoundary>,
    );

    expect(
      screen.getByRole("heading", { name: "Ocorreu uma falha inesperada na interface" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/SECRET_INTERNAL_STACKTRACE_DO_NOT_LEAK/)).not.toBeInTheDocument();
    expect(window.localStorage.length).toBe(0);

    fireEvent.click(screen.getByRole("button", { name: "Recarregar aplicação" }));
    expect(onReload).toHaveBeenCalledTimes(1);

    consoleErrorSpy.mockRestore();
  });
});
