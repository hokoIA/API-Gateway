-- Inteligência Estratégica 1C: deliberação, metas com validade e publicação RAG.
-- Estrutura aditiva: não altera goals V1, clientes ou execuções existentes.
-- Aplicada em 2026-11-26 no banco configurado do Gateway: quatro tabelas,
-- dois índices de domínio, dois índices de fila/consulta, duas permissões e
-- grants para os papéis Admin existentes. schema.sql regenerado do catálogo real.
BEGIN;

CREATE TABLE public.strategic_decision (
  id_decision uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  id_account bigint NOT NULL REFERENCES public.accounts(id_account) ON DELETE CASCADE,
  id_customer integer NOT NULL REFERENCES public.customer(id_customer) ON DELETE CASCADE,
  id_execution uuid NOT NULL REFERENCES public.strategic_execution(id_execution) ON DELETE CASCADE,
  id_output uuid NOT NULL REFERENCES public.strategic_stage_output(id_output) ON DELETE CASCADE,
  source_decision_key text NOT NULL,
  title text NOT NULL,
  original_text text NOT NULL,
  original_payload jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(original_payload) = 'object'),
  evidence jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(evidence) = 'array'),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'rejected')),
  adopted_title text,
  adopted_text text,
  deliberated_by_user_id integer REFERENCES public."user"(id_user) ON DELETE SET NULL,
  deliberated_at timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id_execution, source_decision_key),
  CHECK (
    (status = 'pending' AND adopted_title IS NULL AND adopted_text IS NULL
      AND deliberated_by_user_id IS NULL AND deliberated_at IS NULL)
    OR (status = 'rejected' AND adopted_title IS NULL AND adopted_text IS NULL
      AND deliberated_at IS NOT NULL)
    OR (status = 'accepted' AND adopted_title IS NOT NULL AND adopted_text IS NOT NULL
      AND deliberated_at IS NOT NULL)
  )
);

CREATE INDEX idx_strategic_decision_customer_status
  ON public.strategic_decision (id_account, id_customer, status, created_at DESC);

CREATE TABLE public.strategic_goal (
  id_strategic_goal uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  id_account bigint NOT NULL REFERENCES public.accounts(id_account) ON DELETE CASCADE,
  id_customer integer NOT NULL REFERENCES public.customer(id_customer) ON DELETE CASCADE,
  id_decision uuid NOT NULL UNIQUE REFERENCES public.strategic_decision(id_decision) ON DELETE RESTRICT,
  title text NOT NULL,
  description text NOT NULL,
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_by_user_id integer REFERENCES public."user"(id_user) ON DELETE SET NULL,
  updated_by_user_id integer REFERENCES public."user"(id_user) ON DELETE SET NULL,
  deactivated_at timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_on >= starts_on),
  CHECK ((status = 'active' AND deactivated_at IS NULL) OR status = 'inactive')
);

CREATE INDEX idx_strategic_goal_current
  ON public.strategic_goal (id_account, id_customer, status, starts_on, ends_on);

CREATE TABLE public.strategic_goal_extension (
  id_extension uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  id_strategic_goal uuid NOT NULL REFERENCES public.strategic_goal(id_strategic_goal) ON DELETE CASCADE,
  previous_ends_on date NOT NULL,
  new_ends_on date NOT NULL,
  changed_by_user_id integer REFERENCES public."user"(id_user) ON DELETE SET NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  CHECK (new_ends_on > previous_ends_on)
);

CREATE INDEX idx_strategic_goal_extension_goal
  ON public.strategic_goal_extension (id_strategic_goal, changed_at DESC);

CREATE TABLE public.strategic_direction_publication (
  id_publication uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  id_account bigint NOT NULL REFERENCES public.accounts(id_account) ON DELETE CASCADE,
  id_customer integer NOT NULL REFERENCES public.customer(id_customer) ON DELETE CASCADE,
  id_decision uuid NOT NULL REFERENCES public.strategic_decision(id_decision) ON DELETE CASCADE,
  id_strategic_goal uuid NOT NULL REFERENCES public.strategic_goal(id_strategic_goal) ON DELETE CASCADE,
  document_version integer NOT NULL DEFAULT 1 CHECK (document_version > 0),
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'publishing', 'published', 'failed', 'superseded')),
  document_id text,
  error_code text,
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id_strategic_goal, document_version),
  CHECK (status <> 'published' OR (document_id IS NOT NULL AND published_at IS NOT NULL))
);

CREATE INDEX idx_strategic_direction_publication_queue
  ON public.strategic_direction_publication (status, next_attempt_at, created_at)
  WHERE status IN ('queued', 'failed');

INSERT INTO public.permissions (code, description, group_name)
VALUES
  ('strategic:read', 'Consultar inteligência estratégica', 'strategic'),
  ('strategic:manage', 'Deliberar e gerenciar direção estratégica', 'strategic')
ON CONFLICT (lower(code)) DO NOTHING;

INSERT INTO public.role_permissions (id_role, id_permission)
SELECT r.id_role, p.id_permission
FROM public.roles r
JOIN public.permissions p ON p.code IN ('strategic:read', 'strategic:manage')
WHERE lower(r.name) = 'admin'
ON CONFLICT DO NOTHING;

COMMIT;

-- Reversão antes de uso: remover grants/permissões e tabelas na ordem
-- publication, extension, goal, decision. Depois de deliberações reais,
-- preservar backup ou migrar os registros antes de qualquer rollback.
