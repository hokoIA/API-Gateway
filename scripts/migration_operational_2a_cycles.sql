-- Ciclo Operacional 2A: competências mensais, execuções OID e decisões rotineiras.
-- Migration aditiva. Não reutiliza nem altera tabelas da Inteligência Estratégica.
-- Aplicada em 2026-12-13 no banco configurado do Gateway; schema.sql regenerado do catálogo real.
BEGIN;

CREATE TABLE public.operational_cycle (
  id_cycle uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  id_account bigint NOT NULL REFERENCES public.accounts(id_account) ON DELETE CASCADE,
  id_customer integer NOT NULL REFERENCES public.customer(id_customer) ON DELETE CASCADE,
  competence_month date NOT NULL,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'closing', 'closed')),
  started_by_user_id integer REFERENCES public."user"(id_user) ON DELETE SET NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  closing_started_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (competence_month = date_trunc('month', competence_month)::date),
  CHECK (
    (status = 'active' AND closed_at IS NULL)
    OR (status = 'closing' AND closing_started_at IS NOT NULL AND closed_at IS NULL)
    OR (status = 'closed' AND closing_started_at IS NOT NULL AND closed_at IS NOT NULL)
  ),
  UNIQUE (id_account, id_customer, competence_month)
);

CREATE UNIQUE INDEX uq_operational_cycle_one_active_customer
  ON public.operational_cycle (id_account, id_customer)
  WHERE status = 'active';

CREATE INDEX idx_operational_cycle_customer_month
  ON public.operational_cycle (id_account, id_customer, competence_month DESC);

CREATE TABLE public.operational_execution (
  id_execution uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  id_cycle uuid NOT NULL REFERENCES public.operational_cycle(id_cycle) ON DELETE CASCADE,
  id_account bigint NOT NULL REFERENCES public.accounts(id_account) ON DELETE CASCADE,
  id_customer integer NOT NULL REFERENCES public.customer(id_customer) ON DELETE CASCADE,
  operational_date date NOT NULL,
  trigger_reason text NOT NULL DEFAULT 'scheduled'
    CHECK (trigger_reason IN ('scheduled', 'initial')),
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  contract_version integer NOT NULL DEFAULT 1 CHECK (contract_version > 0),
  error_code text,
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_expires_at timestamptz,
  requested_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (lease_token IS NULL AND lease_expires_at IS NULL)
    OR (lease_token IS NOT NULL AND lease_expires_at IS NOT NULL)
  ),
  UNIQUE (id_cycle, operational_date)
);

CREATE INDEX idx_operational_execution_dispatch
  ON public.operational_execution (status, next_attempt_at, requested_at)
  WHERE status IN ('queued', 'running');

CREATE INDEX idx_operational_execution_customer_date
  ON public.operational_execution (id_account, id_customer, operational_date DESC);

CREATE TABLE public.operational_stage_output (
  id_output uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  id_execution uuid NOT NULL REFERENCES public.operational_execution(id_execution) ON DELETE CASCADE,
  stage text NOT NULL CHECK (stage IN ('observe', 'interpret', 'decide')),
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  content jsonb,
  evidence jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(evidence) = 'array'),
  error_code text,
  contract_version integer NOT NULL DEFAULT 1 CHECK (contract_version > 0),
  started_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id_execution, stage),
  CHECK (status <> 'completed' OR content IS NOT NULL)
);

CREATE TABLE public.operational_decision (
  id_decision uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  id_account bigint NOT NULL REFERENCES public.accounts(id_account) ON DELETE CASCADE,
  id_customer integer NOT NULL REFERENCES public.customer(id_customer) ON DELETE CASCADE,
  id_cycle uuid NOT NULL REFERENCES public.operational_cycle(id_cycle) ON DELETE CASCADE,
  id_execution uuid NOT NULL REFERENCES public.operational_execution(id_execution) ON DELETE CASCADE,
  id_output uuid NOT NULL REFERENCES public.operational_stage_output(id_output) ON DELETE CASCADE,
  source_decision_key text NOT NULL,
  title text NOT NULL,
  decision_text text NOT NULL,
  rationale text NOT NULL,
  expected_impact text NOT NULL,
  risks jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(risks) = 'array'),
  confidence text NOT NULL,
  original_payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'expired')),
  decided_by_user_id integer REFERENCES public."user"(id_user) ON DELETE SET NULL,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id_execution, source_decision_key),
  CHECK (
    (status = 'pending' AND decided_at IS NULL)
    OR (status = 'accepted' AND decided_at IS NOT NULL)
    OR status = 'expired'
  )
);

CREATE INDEX idx_operational_decision_pending_customer
  ON public.operational_decision (id_account, id_customer, created_at DESC)
  WHERE status = 'pending';

INSERT INTO public.permissions (code, description, group_name)
VALUES
  ('operational:read', 'Consultar ciclos operacionais', 'operational'),
  ('operational:manage', 'Gerenciar ciclos e decisões operacionais', 'operational')
ON CONFLICT (lower(code)) DO NOTHING;

INSERT INTO public.role_permissions (id_role, id_permission)
SELECT r.id_role, p.id_permission
FROM public.roles r
JOIN public.permissions p ON p.code = 'operational:read'
WHERE lower(r.name) IN ('admin', 'equipe')
ON CONFLICT DO NOTHING;

INSERT INTO public.role_permissions (id_role, id_permission)
SELECT r.id_role, p.id_permission
FROM public.roles r
JOIN public.permissions p ON p.code = 'operational:manage'
WHERE lower(r.name) = 'admin'
ON CONFLICT DO NOTHING;

COMMIT;
