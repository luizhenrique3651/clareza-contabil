-- Script SQL idempotente (USO ESTRITAMENTE LOCAL/DEV) para provisionar
-- o usuário demo `demo@clareza.local` (senha local: Clareza@Demo2026)
-- no Grupo Horizonte (Fictício) / Horizonte Demo, com acesso completo.

BEGIN;
SELECT set_config('app.tenant_id', '10000000-0000-4000-8000-000000000001', true);
SELECT set_config('app.user_id', '40000000-0000-4000-8000-000000000099', true);

INSERT INTO users (
  id,
  tenant_id,
  email,
  display_name,
  password_hash,
  explanation_level,
  locale,
  is_active
)
VALUES (
  '40000000-0000-4000-8000-000000000099',
  '10000000-0000-4000-8000-000000000001',
  'demo@clareza.local',
  'Usuário Demo',
  '$2b$10$tkajPC0aVD1JJaZUuiurfenRVlKJ2GbRW3vS3VWisSXStopt3pcG6',
  'MANAGERIAL',
  'pt-BR',
  true
)
ON CONFLICT (id) DO UPDATE
  SET email = EXCLUDED.email,
      display_name = EXCLUDED.display_name,
      password_hash = EXCLUDED.password_hash,
      is_active = true,
      deleted_at = NULL;

INSERT INTO auth_identities (
  id,
  tenant_id,
  user_id,
  provider,
  subject,
  email,
  is_active
)
VALUES
  (
    '41000000-0000-4000-8000-000000000099',
    '10000000-0000-4000-8000-000000000001',
    '40000000-0000-4000-8000-000000000099',
    'password-session',
    'demo@clareza.local',
    'demo@clareza.local',
    true
  ),
  (
    '41000000-0000-4000-8000-000000000098',
    '10000000-0000-4000-8000-000000000001',
    '40000000-0000-4000-8000-000000000099',
    'sites-siwc',
    'demo@clareza.local',
    'demo@clareza.local',
    true
  )
ON CONFLICT (id) DO UPDATE
  SET provider = EXCLUDED.provider,
      subject = EXCLUDED.subject,
      email = EXCLUDED.email,
      is_active = true;

INSERT INTO memberships (
  id,
  tenant_id,
  user_id,
  role_id,
  scope,
  company_id,
  branch_id,
  is_active
)
VALUES (
  '70000000-0000-4000-8000-000000000099',
  '10000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000099',
  '50000000-0000-4000-8000-000000000001',
  'COMPANY',
  '20000000-0000-4000-8000-000000000001',
  NULL,
  true
)
ON CONFLICT (id) DO UPDATE
  SET role_id = EXCLUDED.role_id,
      scope = EXCLUDED.scope,
      company_id = EXCLUDED.company_id,
      branch_id = NULL,
      is_active = true;
COMMIT;
