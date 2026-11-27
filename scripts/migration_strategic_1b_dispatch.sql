-- Inteligência Estratégica 1B: lease recuperável para o processador assíncrono.
-- Não cria execução, workflow ou resultado; apenas torna a fila 1A reclamável com segurança.
BEGIN;

ALTER TABLE public.strategic_execution
  ADD COLUMN attempt_count integer NOT NULL DEFAULT 0,
  ADD COLUMN next_attempt_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN lease_token uuid,
  ADD COLUMN lease_expires_at timestamptz,
  ADD COLUMN orchestrator_execution_id text,
  ADD COLUMN last_dispatched_at timestamptz,
  ADD CONSTRAINT strategic_execution_attempt_count_check CHECK (attempt_count >= 0),
  ADD CONSTRAINT strategic_execution_lease_pair_check CHECK (
    (lease_token IS NULL AND lease_expires_at IS NULL)
    OR (lease_token IS NOT NULL AND lease_expires_at IS NOT NULL)
  );

CREATE INDEX idx_strategic_execution_dispatch
  ON public.strategic_execution (status, next_attempt_at, requested_at)
  WHERE status IN ('queued', 'running');

CREATE UNIQUE INDEX uq_strategic_execution_one_active_customer
  ON public.strategic_execution (id_account, id_customer)
  WHERE status IN ('queued', 'running');

COMMIT;
