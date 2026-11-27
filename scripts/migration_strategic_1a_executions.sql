-- Inteligência Estratégica 1A: execuções e saídas independentes.
-- Nenhuma etapa é inferida de metas V1 ou da análise síncrona legada.
BEGIN;

CREATE TABLE public.strategic_execution (
  id_execution uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  id_account bigint NOT NULL REFERENCES public.accounts(id_account) ON DELETE CASCADE,
  id_customer integer NOT NULL REFERENCES public.customer(id_customer) ON DELETE CASCADE,
  trigger_reason text NOT NULL
    CHECK (trigger_reason IN ('activation', 'periodic', 'operational_close', 'manual')),
  trigger_key text NOT NULL,
  requested_by_user_id integer REFERENCES public."user"(id_user) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  contract_version integer NOT NULL DEFAULT 1 CHECK (contract_version > 0),
  error_code text,
  requested_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_strategic_execution_trigger
  ON public.strategic_execution (id_account, id_customer, trigger_reason, trigger_key);

CREATE INDEX idx_strategic_execution_customer_requested
  ON public.strategic_execution (id_account, id_customer, requested_at DESC);

CREATE TABLE public.strategic_stage_output (
  id_output uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  id_execution uuid NOT NULL REFERENCES public.strategic_execution(id_execution) ON DELETE CASCADE,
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

COMMIT;
