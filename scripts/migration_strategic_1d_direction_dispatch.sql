-- Inteligência Estratégica 1D: claim/lease recuperável da publicação da direção no RAG.
-- A migration não publica conteúdo nem altera metas/decisões existentes.
-- Aplicada em 2026-11-27 no banco configurado do Gateway; schema.sql
-- regenerado do catálogo real após ALTER TABLE e criação do índice parcial.
BEGIN;

ALTER TABLE public.strategic_direction_publication
  ADD COLUMN lease_token uuid,
  ADD COLUMN lease_expires_at timestamptz,
  ADD COLUMN last_attempt_at timestamptz;

CREATE INDEX idx_strategic_direction_publication_lease
  ON public.strategic_direction_publication (lease_expires_at)
  WHERE status = 'publishing';

COMMIT;

-- Reversão antes de uso:
-- DROP INDEX idx_strategic_direction_publication_lease;
-- ALTER TABLE strategic_direction_publication
--   DROP COLUMN last_attempt_at,
--   DROP COLUMN lease_expires_at,
--   DROP COLUMN lease_token;
