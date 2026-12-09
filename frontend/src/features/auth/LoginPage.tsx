import React, { useState } from "react";
import { useApplicationContext } from "@/features/context-selector/ApplicationContext";
import { ProblemAlert } from "@/features/financial/components/ProblemAlert";
import { loginWithPassword } from "./auth-api";

export function LoginPage() {
  const { refreshIdentity } = useApplicationContext();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;

    setError(null);
    setSubmitting(true);
    try {
      await loginWithPassword({
        email: email.trim(),
        password,
      });
      await refreshIdentity();
    } catch (err) {
      setError(err);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      style={{
        minHeight: "100vh",
        display: "flex",
        flexDirection: "column",
        background: "var(--color-ivory-100)",
      }}
    >
      <header
        style={{
          background: "var(--color-navy-900)",
          color: "var(--color-ivory-50)",
          padding: "1.25rem 2rem",
          borderBottom: "2px solid var(--color-gold-500)",
        }}
      >
        <strong style={{ fontSize: "1.25rem", fontFamily: "var(--font-serif)" }}>
          Mourão Clareza Contábil e Financeira
        </strong>
      </header>

      <main
        style={{
          flex: 1,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "2rem 1rem",
        }}
      >
        <section
          className="clz-card"
          aria-labelledby="login-heading"
          style={{ width: "100%", maxWidth: "420px", padding: "2rem" }}
        >
          <h1 id="login-heading" className="serif-heading" style={{ marginTop: 0 }}>
            Acessar plataforma
          </h1>
          <p className="clz-muted" style={{ marginTop: 0, marginBottom: "1.25rem" }}>
            Autentique-se com suas credenciais corporativas para acessar o ambiente multiempresa.
          </p>

          <form onSubmit={(e) => void handleSubmit(e)} className="clz-form">
            <ProblemAlert error={error} fallbackMessage="Não foi possível autenticar." />

            <label className="clz-field">
              <span>E-mail</span>
              <input
                type="email"
                aria-label="E-mail"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </label>

            <label className="clz-field">
              <span>Senha</span>
              <input
                type="password"
                aria-label="Senha"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </label>

            <button
              type="submit"
              className="clz-btn clz-btn-primary"
              disabled={submitting}
              style={{ marginTop: "0.5rem" }}
            >
              {submitting ? "Entrando..." : "Entrar"}
            </button>
          </form>
        </section>
      </main>
    </div>
  );
}
