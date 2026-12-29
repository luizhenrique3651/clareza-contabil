import { FormEvent, useState } from "react";
import { CheckCircle2, Lock, Mail } from "lucide-react";
import { loginWithPassword } from "@/features/auth/auth-api";
import { useApplicationContext } from "@/features/context-selector/ApplicationContext";
import { ProblemAlert } from "@/features/financial/components/ProblemAlert";
import { BrandMark } from "@/shared/components/BrandMark";
import { ThemeToggleButton } from "@/shared/components/ThemeToggleButton";

export function LoginPage() {
  const { refreshIdentity } = useApplicationContext();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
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
    <main className="clz-login-split">
      <section className="clz-login-brand" aria-label="Apresentação institucional">
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: "1rem", marginBottom: "2rem" }}>
            <BrandMark size={80} variant="transparent" />
            <div>
              <h1 className="serif-heading" style={{ margin: 0, fontSize: "1.65rem" }}>
                Mourão
              </h1>
              <div
                style={{
                  fontSize: "0.78rem",
                  letterSpacing: "0.08em",
                  textTransform: "uppercase",
                  color: "var(--color-gold-400)",
                  marginTop: "0.2rem",
                }}
              >
                Clareza Contábil & Financeiro
              </div>
            </div>
          </div>

          <h2 className="serif-heading" style={{ fontSize: "1.85rem", lineHeight: 1.25, margin: "0 0 1rem" }}>
            Governança financeira e contábil com precisão institucional.
          </h2>
          <p style={{ color: "var(--text-on-navy-muted)", fontSize: "1rem", maxWidth: "46ch", margin: 0 }}>
            Plataforma multiempresa projetada para tesouraria, conciliação bancária e contabilidade
            auditável em tempo real.
          </p>

          <ul className="clz-login-pillars">
            <li>
              <CheckCircle2 size={18} color="var(--color-gold-400)" aria-hidden="true" style={{ flexShrink: 0, marginTop: "2px" }} />
              <span>Segregação multiempresa e por unidade com Row-Level Security (RLS)</span>
            </li>
            <li>
              <CheckCircle2 size={18} color="var(--color-gold-400)" aria-hidden="true" style={{ flexShrink: 0, marginTop: "2px" }} />
              <span>Motor contábil de partidas dobradas com precisão monetária escala 4</span>
            </li>
            <li>
              <CheckCircle2 size={18} color="var(--color-gold-400)" aria-hidden="true" style={{ flexShrink: 0, marginTop: "2px" }} />
              <span>Conciliação bancária determinística OFX/CSV e trilha de reversões</span>
            </li>
            <li>
              <CheckCircle2 size={18} color="var(--color-gold-400)" aria-hidden="true" style={{ flexShrink: 0, marginTop: "2px" }} />
              <span>Auditoria imutável, idempotência e proteção Zero-Trust no navegador</span>
            </li>
          </ul>
        </div>

        <div style={{ fontSize: "0.8rem", color: "var(--text-on-navy-muted)", marginTop: "2rem" }}>
          Ambiente operacional seguro • Sessão protegida por cookie HttpOnly
        </div>
      </section>

      <section className="clz-login-panel">
        <div style={{ position: "absolute", top: "1.25rem", right: "1.25rem" }}>
          <ThemeToggleButton />
        </div>

        <div className="clz-card" style={{ width: "100%", maxWidth: "440px", padding: "2rem" }}>
          <header style={{ marginBottom: "1.5rem" }}>
            <h2 className="serif-heading" style={{ margin: "0 0 0.35rem", fontSize: "1.5rem" }}>
              Acessar plataforma
            </h2>
            <p style={{ margin: 0, color: "var(--text-muted)", fontSize: "0.92rem" }}>
              Entre com suas credenciais corporativas para continuar.
            </p>
          </header>

          <form onSubmit={handleSubmit} className="clz-form" aria-label="Formulário de login">
            <label className="clz-field">
              <span>E-mail</span>
              <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
                <Mail
                  size={16}
                  aria-hidden="true"
                  style={{
                    position: "absolute",
                    left: "0.75rem",
                    color: "var(--text-muted)",
                    pointerEvents: "none",
                  }}
                />
                <input
                  type="email"
                  required
                  autoComplete="username"
                  aria-label="E-mail"
                  placeholder="nome@empresa.com.br"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={submitting}
                  style={{ width: "100%", paddingLeft: "2.3rem" }}
                />
              </div>
            </label>

            <label className="clz-field">
              <span>Senha</span>
              <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
                <Lock
                  size={16}
                  aria-hidden="true"
                  style={{
                    position: "absolute",
                    left: "0.75rem",
                    color: "var(--text-muted)",
                    pointerEvents: "none",
                  }}
                />
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  aria-label="Senha"
                  placeholder="••••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={submitting}
                  style={{ width: "100%", paddingLeft: "2.3rem" }}
                />
              </div>
            </label>

            <ProblemAlert error={error} />

            <button
              type="submit"
              className="clz-btn clz-btn-primary"
              disabled={submitting}
              style={{ marginTop: "0.5rem", width: "100%", justifyContent: "center" }}
            >
              {submitting ? "Entrando..." : "Entrar"}
            </button>
          </form>
        </div>
      </section>
    </main>
  );
}
