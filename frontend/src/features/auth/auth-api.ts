import { apiRequest } from "@/shared/api/http-client";

export interface LoginRequest {
  email: string;
  password: string;
}

export interface LoginResponse {
  authenticated: boolean;
  expiresAt: string;
  user: {
    id: string;
    email: string;
    name: string;
  };
}

export function loginWithPassword(payload: LoginRequest): Promise<LoginResponse> {
  return apiRequest<LoginResponse>("/api/v1/auth/login", {
    method: "POST",
    body: payload,
  });
}

export function logoutSession(): Promise<void> {
  return apiRequest<void>("/api/v1/auth/logout", {
    method: "POST",
  });
}
