const { pool } = require('../config/db');

// Manifest of available sources, not the contents of documents or platform metrics.
// A single SQL statement gives the collector a consistent read snapshot.
async function getStrategicSourceManifest({ idAccount, idCustomer }, query = pool.query.bind(pool)) {
  const result = await query(
    `SELECT c.id_customer, c.name, c.company,
            COALESCE((
              SELECT jsonb_agg(member.id_user ORDER BY member.id_user)
              FROM (
                SELECT owner.id_user::bigint AS id_user
                UNION
                SELECT tm.id_user
                FROM public.team_members tm
                WHERE tm.id_account = $1
              ) member
            ), '[]'::jsonb) AS legacy_agency_ids,
            COALESCE((
              SELECT jsonb_agg(jsonb_build_object(
                'id_material', am.id_material,
                'document_id', am.document_id,
                'document_version', am.document_version,
                'title', am.title,
                'source_type', am.source_type,
                'processed_at', am.processed_at
              ) ORDER BY am.processed_at, am.id_material)
              FROM public.customer_activation ca
              JOIN public.activation_material am ON am.id_activation = ca.id_activation
              WHERE ca.id_customer = c.id_customer
                AND am.status = 'processed'
                AND am.document_id IS NOT NULL
            ), '[]'::jsonb) AS materials,
            COALESCE((
              SELECT jsonb_agg(jsonb_build_object(
                'id_goal', g.id_goal,
                'title', g.title,
                'descricao', g.descricao,
                'platform_name', g.platform_name,
                'tipo_meta', g.tipo_meta,
                'data_inicio', g.data_inicio,
                'data_fim', g.data_fim,
                'kpis', g.kpis
              ) ORDER BY g.id_goal)
              FROM public.goals g
              WHERE g.id_customer = c.id_customer
                AND g.status = 'ativo'
                AND CURRENT_DATE BETWEEN g.data_inicio AND g.data_fim
            ), '[]'::jsonb) AS current_goals,
            COALESCE((
              SELECT jsonb_agg(jsonb_build_object(
                'id_strategic_goal', sg.id_strategic_goal,
                'id_decision', sg.id_decision,
                'title', sg.title,
                'description', sg.description,
                'starts_on', sg.starts_on,
                'ends_on', sg.ends_on
              ) ORDER BY sg.starts_on, sg.id_strategic_goal)
              FROM public.strategic_goal sg
              WHERE sg.id_account = $1
                AND sg.id_customer = c.id_customer
                AND sg.status = 'active'
                AND CURRENT_DATE BETWEEN sg.starts_on AND sg.ends_on
            ), '[]'::jsonb) AS current_strategic_goals,
            COALESCE((
              SELECT jsonb_agg(jsonb_build_object(
                'platform', ci.platform,
                'status', ci.status,
                'resource_type', ci.resource_type
              ) ORDER BY ci.platform, ci.id)
              FROM public.customer_integrations ci
              WHERE ci.id_customer = c.id_customer
            ), '[]'::jsonb) AS integrations
     FROM public.customer c
     JOIN public."user" owner ON owner.id_user = c.id_user
     WHERE c.id_customer = $2 AND owner.id_account = $1 AND c.status = 'active'`,
    [Number(idAccount), Number(idCustomer)]
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    customer: { id_customer: row.id_customer, name: row.name, company: row.company },
    legacy_agency_ids: row.legacy_agency_ids,
    materials: row.materials,
    current_goals: row.current_goals,
    current_strategic_goals: row.current_strategic_goals,
    integrations: row.integrations
  };
}

module.exports = { getStrategicSourceManifest };
