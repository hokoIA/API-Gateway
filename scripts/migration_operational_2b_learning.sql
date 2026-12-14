BEGIN;

CREATE TABLE IF NOT EXISTS public.operational_learning (
  id_learning uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  id_account bigint NOT NULL REFERENCES public.accounts(id_account) ON DELETE CASCADE,
  id_customer integer NOT NULL REFERENCES public.customer(id_customer) ON DELETE CASCADE,
  id_cycle uuid NOT NULL UNIQUE REFERENCES public.operational_cycle(id_cycle) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'generating', 'completed', 'failed')),
  document_id text,
  document_version integer NOT NULL DEFAULT 1 CHECK (document_version >= 1),
  title text,
  content jsonb,
  evidence jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(evidence) = 'array'),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_attempt_at timestamptz,
  lease_token uuid,
  lease_expires_at timestamptz,
  error_code text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (status = 'completed' AND document_id IS NOT NULL AND title IS NOT NULL
      AND content IS NOT NULL AND completed_at IS NOT NULL)
    OR status <> 'completed'
  )
);

CREATE INDEX IF NOT EXISTS idx_operational_learning_queue
  ON public.operational_learning (next_attempt_at, created_at)
  WHERE status IN ('queued', 'failed');

CREATE INDEX IF NOT EXISTS idx_operational_learning_customer_history
  ON public.operational_learning (id_account, id_customer, created_at DESC);

COMMIT;
