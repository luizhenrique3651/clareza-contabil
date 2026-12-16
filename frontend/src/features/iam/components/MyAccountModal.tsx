import React, { useEffect, useRef, useState } from "react";
import { ProblemAlert } from "@/features/financial/components/ProblemAlert";
import { formatInstantManausPtBr } from "@/shared/utils/date";
import { createIdempotencyKey } from "@/shared/utils/idempotency";
import { changeOwnPasswordSchema } from "../schemas";
import type { IamContextKey } from "../types";
import {
  useChangeOwnPassword,
  useMySessions,
  useRevokeMySession,
} from "../use-iam-queries";

type MyAccountTab = "password" | "sessions";

interface MyAccountModalProps {
  context: IamContextKey;
  userName: string;
  userEmail: string;
  onClose: () => void;
  onCurrentSessionRevoked: () => void;
}

export function MyAccountModal({
  context,
  userName,
  userEmail,
  onClose,
  onCurrentSessionRevoked,
}: MyAccountModalProps) {
  const [tab, setTab] = useState<MyAccountTab>("password");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pwdKey, setPwdKey] = useState(() => createIdempotencyKey("me-pwd"));
  const [sessionsCursor, setSessionsCursor] = useState<string | null>(null);
  const [sessionsHistory, setSessionsHistory] = useState<string[]>([]);

  const changePwdMutation = useChangeOwnPassword(context);
  const revokeMutation = useRevokeMySession(context);
  const sessionsQuery = useMySessions(context, sessionsCursor, tab === "sessions");

  const activeContextRef = useRef(context);
  activeContextRef.current = context;

  const resetMutationsRef = useRef(() => {});
  resetMutationsRef.current = () => {
    changePwdMutation.reset();
    revokeMutation.reset();
  };

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  function switchTab(next: MyAccountTab) {
    setTab(next);
    setValidationError(null);
    setNotice(null);
    resetMutationsRef.current();
  }

  async function handlePasswordSubmit(e: React.FormEvent) {
    e.preventDefault();
    setValidationError(null);
    setNotice(null);

    const parsed = changeOwnPasswordSchema.safeParse({
      currentPassword,
      newPassword,
      confirmPassword,
    });
    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? "Verifique os campos da senha.");
      return;
    }

    const snapshot = { ...context };
    try {
      const result = await changePwdMutation.mutateAsync({
        idempotencyKey: pwdKey,
        payload: {
          currentPassword: parsed.data.currentPassword,
          newPassword: parsed.data.newPassword,
        },
      });
      const current = activeContextRef.current;
      if (
        current.tenantId !== snapshot.tenantId ||
        current.companyId !== snapshot.companyId ||
        current.branchId !== snapshot.branchId
      ) {
        return;
      }
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPwdKey(createIdempotencyKey("me-pwd"));
      setNotice(
        `Senha alterada com sucesso. Outras sessões revogadas: ${result.revokedSessionsCount}.`,
      );
    } catch {
      // Exibido via ProblemAlert
    }
  }

  async function handleRevokeSession(sessionId: string) {
    setNotice(null);
    const snapshot = { ...context };
    try {
      const res = await revokeMutation.mutateAsync({
        sessionId,
        idempotencyKey: createIdempotencyKey("me-rev"),
      });
      const current = activeContextRef.current;
      if (
        current.tenantId !== snapshot.tenantId ||
        current.companyId !== snapshot.companyId ||
        current.branchId !== snapshot.branchId
      ) {
        return;
      }
      if (res.wasCurrentSession) {
        onCurrentSessionRevoked();
        return;
      }
      setNotice("Sessão revogada com sucesso.");
    } catch {
      // Exibido via ProblemAlert
    }
  }

  const sessions = sessionsQuery.data?.items ?? [];

  return (
    <div className="clz-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="my-account-title">
      <div className="clz-modal" style={{ maxWidth: "700px" }}>
        <div className="clz-modal-header">
          <div>
            <h2 id="my-account-title" className="serif-heading" style={{ margin: 0 }}>
              Minha Conta
            </h2>
            <p className="clz-muted" style={{ margin: "0.2rem 0 0" }}>
              {userName} ({userEmail})
            </p>
          </div>
          <button type="button" className="clz-btn clz-btn-ghost" onClick={onClose}>
            Fechar
          </button>
        </div>

        <div className="clz-tabs" role="tablist" aria-label="Opções da minha conta" style={{ marginBottom: "1rem" }}>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "password"}
            className={`clz-tab ${tab === "password" ? "is-active" : ""}`}
            onClick={() => switchTab("password")}
          >
            Alterar Senha
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "sessions"}
            className={`clz-tab ${tab === "sessions" ? "is-active" : ""}`}
            onClick={() => switchTab("sessions")}
          >
            Minhas Sessões
          </button>
        </div>

        {notice ? (
          <div role="status" className="clz-alert clz-alert-success" style={{ marginBottom: "0.75rem" }}>
            {notice}
          </div>
        ) : null}
        {validationError ? (
          <div role="alert" className="clz-alert clz-alert-error" style={{ marginBottom: "0.75rem" }}>
            {validationError}
          </div>
        ) : null}
        <ProblemAlert error={changePwdMutation.error ?? revokeMutation.error ?? sessionsQuery.error} />

        {tab === "password" ? (
          <form onSubmit={(e) => void handlePasswordSubmit(e)} className="clz-form">
            <label className="clz-field">
              <span>Senha atual</span>
              <input
                type="password"
                aria-label="Senha atual"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => {
                  setCurrentPassword(e.target.value);
                  setPwdKey(createIdempotencyKey("me-pwd"));
                }}
                required
              />
            </label>

            <label className="clz-field">
              <span>Nova senha (mín. 10 caracteres, máx. 72 bytes UTF-8)</span>
              <input
                type="password"
                aria-label="Nova senha"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => {
                  setNewPassword(e.target.value);
                  setPwdKey(createIdempotencyKey("me-pwd"));
                }}
                required
              />
            </label>

            <label className="clz-field">
              <span>Confirmar nova senha</span>
              <input
                type="password"
                aria-label="Confirmar nova senha"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => {
                  setConfirmPassword(e.target.value);
                  setPwdKey(createIdempotencyKey("me-pwd"));
                }}
                required
              />
            </label>

            <div className="clz-modal-actions">
              <button
                type="submit"
                className="clz-btn clz-btn-primary"
                disabled={changePwdMutation.isPending}
              >
                {changePwdMutation.isPending ? "Alterando..." : "Atualizar senha"}
              </button>
            </div>
          </form>
        ) : (
          <div>
            {sessionsQuery.isLoading ? (
              <p>Carregando sessões...</p>
            ) : sessions.length === 0 ? (
              <p className="clz-muted">Nenhuma sessão encontrada.</p>
            ) : (
              <ul className="clz-list">
                {sessions.map((s) => (
                  <li key={s.id} className="clz-list-item">
                    <div>
                      <strong>{s.authenticationSource}</strong>
                      {s.isCurrent ? (
                        <span className="clz-badge clz-badge-settled" style={{ marginLeft: "0.5rem" }}>
                          Sessão atual
                        </span>
                      ) : null}
                      <span className="clz-badge" style={{ marginLeft: "0.5rem" }}>
                        {s.status}
                      </span>
                      <div className="clz-muted">
                        Criada em {formatInstantManausPtBr(s.createdAt)} • Expira em{" "}
                        {formatInstantManausPtBr(s.expiresAt)}
                        {s.userAgent ? ` • ${s.userAgent}` : ""}
                      </div>
                    </div>
                    {s.status === "ACTIVE" ? (
                      <button
                        type="button"
                        className="clz-btn clz-btn-danger"
                        disabled={revokeMutation.isPending}
                        onClick={() => void handleRevokeSession(s.id)}
                      >
                        Revogar
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}

            <div className="clz-pagination">
              <button
                type="button"
                className="clz-btn clz-btn-ghost"
                disabled={sessionsHistory.length === 0 || sessionsQuery.isFetching}
                onClick={() => {
                  const prev = sessionsHistory[sessionsHistory.length - 1];
                  setSessionsHistory((h) => h.slice(0, -1));
                  setSessionsCursor(prev || null);
                }}
              >
                Página anterior
              </button>
              <button
                type="button"
                className="clz-btn clz-btn-ghost"
                disabled={!sessionsQuery.data?.pageInfo.hasNextPage || sessionsQuery.isFetching}
                onClick={() => {
                  const next = sessionsQuery.data?.pageInfo.nextCursor;
                  if (!next) return;
                  setSessionsHistory((h) => [...h, sessionsCursor ?? ""]);
                  setSessionsCursor(next);
                }}
              >
                Próxima página
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
