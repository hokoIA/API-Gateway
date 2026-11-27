-- Ativação 0D — primeira revisão do catálogo de requisitos mínimos.
-- Fonte: matriz OIDEA Fase 0, aba "Fase 0", módulos críticos do dossiê.
BEGIN;

INSERT INTO public.activation_requirement_revision (revision, is_current)
VALUES (1, true)
ON CONFLICT (revision) DO NOTHING;

INSERT INTO public.activation_requirement (revision, code, label, description)
VALUES
  (1, 'handoff_comercial', 'Handoff comercial',
   'Contexto da contratação, expectativas, decisores, promessas e escopo contratado.'),
  (1, 'governanca_responsaveis', 'Governança e responsáveis',
   'Pessoas, papéis, autoridade de decisão, interlocução e regras de aprovação.'),
  (1, 'escopo_fronteiras', 'Escopo e fronteiras',
   'O que está incluído, o que pertence ao cliente e o que fica fora do trabalho contratado.'),
  (1, 'fontes_acessos', 'Fontes e acessos',
   'Fontes existentes, status dos acessos prioritários, responsáveis e limitações conhecidas.'),
  (1, 'objetivos_iniciais', 'Objetivos iniciais',
   'Objetivos declarados pelo cliente, registrados como hipóteses para a inteligência estratégica.'),
  (1, 'riscos_limitacoes', 'Riscos e limitações',
   'Riscos iniciais, restrições, lacunas de dados e limitações relevantes para o início do trabalho.')
ON CONFLICT (revision, code) DO UPDATE
SET label = EXCLUDED.label,
    description = EXCLUDED.description;

COMMIT;
