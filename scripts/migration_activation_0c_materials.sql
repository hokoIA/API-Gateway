-- Ativação 0C — catálogo de mínimos, materiais e cobertura.
-- O conteúdo bruto é transitório nesta versão: não há storage_key nem cópia do original.
-- A migration cria somente a estrutura relacional; não semeia requisitos ainda não validados.
BEGIN;

CREATE TABLE IF NOT EXISTS public.activation_requirement_revision (
  revision integer PRIMARY KEY CHECK (revision > 0),
  is_current boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_activation_requirement_current
  ON public.activation_requirement_revision (is_current)
  WHERE is_current;

CREATE TABLE IF NOT EXISTS public.activation_requirement (
  revision integer NOT NULL REFERENCES public.activation_requirement_revision(revision) ON DELETE RESTRICT,
  code text NOT NULL,
  label text NOT NULL,
  description text,
  PRIMARY KEY (revision, code),
  CHECK (length(trim(code)) > 0),
  CHECK (length(trim(label)) > 0)
);

CREATE TABLE IF NOT EXISTS public.activation_material (
  id_material uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  id_activation uuid NOT NULL REFERENCES public.customer_activation(id_activation) ON DELETE CASCADE,
  source_type text NOT NULL CHECK (source_type IN ('file', 'meeting_notes', 'text')),
  title text NOT NULL CHECK (length(trim(title)) > 0),
  original_name text,
  mime_type text,
  size_bytes bigint CHECK (size_bytes >= 0),
  checksum_sha256 char(64),
  status text NOT NULL DEFAULT 'received'
    CHECK (status IN ('received', 'processing', 'processed', 'failed')),
  orchestrator_event_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  document_id text,
  document_version integer NOT NULL DEFAULT 1 CHECK (document_version > 0),
  error_code text,
  created_by_user_id integer NOT NULL REFERENCES public."user"(id_user) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  processing_started_at timestamptz,
  processed_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_activation_material_activation_created
  ON public.activation_material (id_activation, created_at DESC);

CREATE TABLE IF NOT EXISTS public.activation_material_coverage (
  id_coverage uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  id_material uuid NOT NULL REFERENCES public.activation_material(id_material) ON DELETE CASCADE,
  revision integer NOT NULL,
  requirement_code text NOT NULL,
  source text NOT NULL CHECK (source IN ('automatic', 'manual')),
  evidence_ref text NOT NULL CHECK (length(trim(evidence_ref)) > 0),
  created_by_user_id integer REFERENCES public."user"(id_user) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (revision, requirement_code)
    REFERENCES public.activation_requirement(revision, code) ON DELETE RESTRICT,
  UNIQUE (id_material, revision, requirement_code, source),
  CHECK (source <> 'manual' OR created_by_user_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_activation_coverage_requirement
  ON public.activation_material_coverage (revision, requirement_code);

COMMIT;
