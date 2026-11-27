-- Ativação 0E — execuções de avaliação e autorização humana.
BEGIN;

CREATE TABLE IF NOT EXISTS public.activation_evaluation (
  id_evaluation uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  id_activation uuid NOT NULL REFERENCES public.customer_activation(id_activation) ON DELETE CASCADE,
  round integer NOT NULL CHECK (round > 0),
  requirement_revision integer NOT NULL REFERENCES public.activation_requirement_revision(revision) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  orchestrator_event_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  gate_status text CHECK (gate_status IN ('blocked', 'ready_with_limitations', 'ready')),
  context_minimum_available boolean,
  requires_human_review boolean NOT NULL DEFAULT false,
  summary text,
  additional_requirements jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(additional_requirements) = 'array'),
  limitations jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(limitations) = 'array'),
  evidence jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(evidence) = 'array'),
  error_code text,
  requested_by_user_id integer NOT NULL REFERENCES public."user"(id_user) ON DELETE RESTRICT,
  requested_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id_activation, round)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_activation_evaluation_in_progress
  ON public.activation_evaluation (id_activation)
  WHERE status IN ('queued', 'running');

CREATE INDEX IF NOT EXISTS idx_activation_evaluation_activation_requested
  ON public.activation_evaluation (id_activation, requested_at DESC);

CREATE TABLE IF NOT EXISTS public.activation_authorization (
  id_authorization uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  id_activation uuid NOT NULL UNIQUE REFERENCES public.customer_activation(id_activation) ON DELETE CASCADE,
  id_evaluation uuid NOT NULL UNIQUE REFERENCES public.activation_evaluation(id_evaluation) ON DELETE RESTRICT,
  authorized_by_user_id integer NOT NULL REFERENCES public."user"(id_user) ON DELETE RESTRICT,
  authorized_with_limitations boolean NOT NULL DEFAULT false,
  authorized_at timestamptz NOT NULL DEFAULT now()
);

COMMIT;
