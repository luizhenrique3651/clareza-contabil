export interface ValidationErrorItem {
  field: string;
  code: string;
  message: string;
}

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance?: string;
  code: string;
  requestId?: string;
  retryAfterSeconds?: number;
  errors?: ValidationErrorItem[];
}

export interface NavigationContextSelection {
  tenantId?: string | null;
  companyId?: string | null;
  branchId?: string | null;
}

export class ClarezaApiError extends Error {
  public readonly problem: ProblemDetails;
  public readonly retryAfterSeconds?: number;

  constructor(problem: ProblemDetails, retryAfterSeconds?: number) {
    super(problem.detail || problem.title);
    this.name = "ClarezaApiError";
    const resolvedRetry = retryAfterSeconds ?? problem.retryAfterSeconds;
    this.retryAfterSeconds = resolvedRetry;
    this.problem =
      resolvedRetry !== undefined
        ? { ...problem, retryAfterSeconds: resolvedRetry }
        : problem;
  }
}

function parseRetryAfterSeconds(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number.parseInt(trimmed, 10);
    return seconds > 0 ? seconds : undefined;
  }
  const targetMs = Date.parse(trimmed);
  if (!Number.isNaN(targetMs)) {
    const diffSeconds = Math.ceil((targetMs - Date.now()) / 1000);
    return diffSeconds > 0 ? diffSeconds : undefined;
  }
  return undefined;
}

export function buildContextHeaders(
  selection?: NavigationContextSelection,
  idempotencyKey?: string,
): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json, application/problem+json",
  };
  if (selection?.tenantId) {
    headers["X-Clareza-Tenant-Id"] = selection.tenantId;
  }
  if (selection?.companyId) {
    headers["X-Clareza-Company-Id"] = selection.companyId;
  }
  if (selection?.branchId) {
    headers["X-Clareza-Branch-Id"] = selection.branchId;
  }
  if (idempotencyKey) {
    headers["Idempotency-Key"] = idempotencyKey;
  }
  return headers;
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    selection?: NavigationContextSelection;
    idempotencyKey?: string;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const headers = buildContextHeaders(options.selection, options.idempotencyKey);
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const response = await fetch(path, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    credentials: "include",
    signal: options.signal,
  });

  if (!response.ok) {
    let problem: ProblemDetails;
    try {
      problem = (await response.json()) as ProblemDetails;
    } catch {
      problem = {
        type: "https://clareza.example/problems/unexpected-error",
        title: response.statusText || "Erro de comunicação",
        status: response.status,
        detail: "Não foi possível processar a resposta do servidor.",
        code: "UNEXPECTED_ERROR",
      };
    }
    const retryAfterSeconds = parseRetryAfterSeconds(response.headers.get("Retry-After"));
    throw new ClarezaApiError(problem, retryAfterSeconds);
  }

  if (response.status === 204 || response.status === 205) {
    return undefined as T;
  }

  const text = await response.text();
  if (!text) {
    return undefined as T;
  }
  return JSON.parse(text) as T;
}
