import { QueryClient } from "@tanstack/react-query";
import { ClarezaApiError } from "./http-client";

const NON_RETRYABLE_STATUSES = new Set([400, 401, 403, 404, 409, 422, 429]);

export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  if (error instanceof ClarezaApiError) {
    if (NON_RETRYABLE_STATUSES.has(error.problem.status) || error.problem.status < 500) {
      return false;
    }
  }
  return failureCount < 2;
}

export function createClarezaQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: shouldRetryQuery,
        staleTime: 15_000,
        refetchOnWindowFocus: false,
      },
      mutations: {
        retry: false,
      },
    },
  });
}
