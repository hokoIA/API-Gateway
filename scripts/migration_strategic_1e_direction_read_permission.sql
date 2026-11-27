-- Inteligência Estratégica 1E: separa leitura das saídas privadas da leitura
-- da direção aprovada usada pela operação.
-- Aplicada em 2026-11-27 no banco configurado do Gateway; permissão concedida
-- aos papéis Admin e Equipe existentes. schema.sql regenerado do catálogo real.
BEGIN;

INSERT INTO public.permissions (code, description, group_name)
VALUES (
  'strategic:direction:read',
  'Consultar direção estratégica aprovada',
  'strategic'
)
ON CONFLICT (lower(code)) DO NOTHING;

INSERT INTO public.role_permissions (id_role, id_permission)
SELECT r.id_role, p.id_permission
FROM public.roles r
JOIN public.permissions p ON p.code = 'strategic:direction:read'
WHERE lower(r.name) IN ('admin', 'equipe')
ON CONFLICT DO NOTHING;

COMMIT;

-- Reversão: remover grants da permissão e depois a permissão, desde que nenhum
-- papel customizado passe a utilizá-la.
