#!/usr/bin/env bash
set -euo pipefail

# Script idempotente (USO ESTRITAMENTE LOCAL/DEV) para:
# 1. Aplicar o seed oficial (`seed.sql`);
# 2. Provisionar o usuário demo `demo@clareza.local` via `scripts/seed-demo-user.sql`
#    para login via tela (`POST /api/v1/auth/login`);
# 3. Provisionar uma sessão real em `user_sessions` (SHA-256) para
#    `ana.horizonte@example.invalid`, sem habilitar ALLOW_TEST_EMAIL_HEADER.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SEED_FILE="${ROOT_DIR}/backend/src/test/resources/db/seed/seed.sql"
DEMO_USER_SQL_FILE="${ROOT_DIR}/scripts/seed-demo-user.sql"

# Trava fail-fast anti-producao: nunca aplicar seed ou credencial/token local em prod/staging
EFFECTIVE_PROFILES="${SPRING_PROFILES_ACTIVE:-}"
EFFECTIVE_STRICT="${STRICT_PRODUCTION_MODE:-}"
if [[ -f "${ROOT_DIR}/.env" ]]; then
  if [[ -z "${EFFECTIVE_PROFILES}" ]]; then
    EFFECTIVE_PROFILES="$(grep -E '^SPRING_PROFILES_ACTIVE=' "${ROOT_DIR}/.env" | tail -n1 | cut -d= -f2- || true)"
  fi
  if [[ -z "${EFFECTIVE_STRICT}" ]]; then
    EFFECTIVE_STRICT="$(grep -E '^STRICT_PRODUCTION_MODE=' "${ROOT_DIR}/.env" | tail -n1 | cut -d= -f2- || true)"
  fi
fi

if [[ "${EFFECTIVE_PROFILES,,}" =~ (^|,)(prod|production|staging)(,|$) ]] || [[ "${EFFECTIVE_STRICT,,}" == "true" ]]; then
  echo "ERRO: seed-local.sh bloqueado em ambiente prod/production/staging ou STRICT_PRODUCTION_MODE=true." >&2
  exit 1
fi

COMPOSE_PROJECT="${COMPOSE_PROJECT_NAME:-}"
COMPOSE_FILES=("-f" "${ROOT_DIR}/docker-compose.yml" "-f" "${ROOT_DIR}/docker-compose.dev.yml")
if [[ -n "${COMPOSE_PROJECT}" ]]; then
  COMPOSE_ARGS=("-p" "${COMPOSE_PROJECT}" "${COMPOSE_FILES[@]}")
else
  COMPOSE_ARGS=("${COMPOSE_FILES[@]}")
fi

POSTGRES_USER="${POSTGRES_USER:-clarity_owner}"
POSTGRES_DB="${POSTGRES_DB:-clarity_mvp}"

# Usuário com sessão pré-provisionada (smoke/API)
DEMO_USER_EMAIL="ana.horizonte@example.invalid"
DEMO_TENANT_ID="10000000-0000-4000-8000-000000000001"
DEMO_USER_ID="40000000-0000-4000-8000-000000000001"

# Token determinístico apenas para desenvolvimento local, ou sobrescrito via env
RAW_TOKEN="${CLAREZA_SESSION_TOKEN:-clareza-local-dev-session-ana-horizonte}"

if ! command -v sha256sum >/dev/null 2>&1; then
  echo "Erro: sha256sum não encontrado no PATH." >&2
  exit 1
fi

if [[ ! -f "${SEED_FILE}" ]]; then
  echo "Erro: arquivo de seed não encontrado em ${SEED_FILE}." >&2
  exit 1
fi

if [[ ! -f "${DEMO_USER_SQL_FILE}" ]]; then
  echo "Erro: arquivo SQL do usuário demo não encontrado em ${DEMO_USER_SQL_FILE}." >&2
  exit 1
fi

TOKEN_HASH="$(printf '%s' "${RAW_TOKEN}" | sha256sum | awk '{print tolower($1)}')"

echo "[1/3] Aplicando seed.sql em ${POSTGRES_DB} (usuário ${POSTGRES_USER})..."
docker compose "${COMPOSE_ARGS[@]}" exec -T postgres \
  psql -v ON_ERROR_STOP=1 -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" < "${SEED_FILE}"

echo "[2/3] Provisionando usuário demo de login (demo@clareza.local) via seed-demo-user.sql..."
docker compose "${COMPOSE_ARGS[@]}" exec -T postgres \
  psql -v ON_ERROR_STOP=1 -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" < "${DEMO_USER_SQL_FILE}"

echo "[3/3] Provisionando sessão real em user_sessions para ${DEMO_USER_EMAIL}..."
docker compose "${COMPOSE_ARGS[@]}" exec -T postgres \
  psql -v ON_ERROR_STOP=1 -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" <<SQL
BEGIN;
SELECT set_config('app.tenant_id', '${DEMO_TENANT_ID}', true);
SELECT set_config('app.user_id', '${DEMO_USER_ID}', true);

INSERT INTO user_sessions (
  tenant_id,
  user_id,
  authentication_source,
  token_hash,
  user_agent,
  expires_at,
  revoked_at
)
VALUES (
  '${DEMO_TENANT_ID}',
  '${DEMO_USER_ID}',
  'sites-siwc',
  '${TOKEN_HASH}',
  'clareza-seed-local/1.0',
  now() + interval '7 days',
  NULL
)
ON CONFLICT (token_hash) DO UPDATE
  SET revoked_at = NULL,
      expires_at = now() + interval '7 days',
      user_agent = EXCLUDED.user_agent;
COMMIT;
SQL

echo ""
echo "AVISO: Ambiente estritamente local/dev. Nunca use estas credenciais em produção."
echo "Login via tela (POST /api/v1/auth/login):"
echo "  E-mail: demo@clareza.local"
echo "  Senha:  Clareza@Demo2026"
echo "Sessão pré-provisionada (${DEMO_USER_EMAIL}):"
echo "  Authorization: Bearer ${RAW_TOKEN}"
echo "  Cookie: clareza_session=${RAW_TOKEN}"
