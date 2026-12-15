const { pool } = require('../config/db');

const PLATFORM_NAMES = {
  facebook: 'Métricas do Facebook',
  instagram: 'Métricas do Instagram',
  google_analytics: 'Métricas do Google Analytics',
  linkedin: 'Métricas do LinkedIn'
};

function toIsoDate(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

// Reads only metrics already persisted by the existing synchronization flows.
// It does not call platform APIs and never exposes integration credentials.
async function getStrategicMetricSources({ idAccount, idCustomer, asOfDate = null }, query = pool.query.bind(pool)) {
  const result = await query(
    `WITH scoped_customer AS (
       SELECT c.id_customer
       FROM public.customer c
       JOIN public."user" owner ON owner.id_user = c.id_user
       WHERE c.id_customer = $2
         AND owner.id_account = $1
         AND c.status = 'active'
     ),
     facebook_daily AS (
       SELECT (f.data AT TIME ZONE 'UTC')::date AS metric_date,
              MAX(COALESCE(f.page_impressions, 0))::bigint AS impressions,
              MAX(COALESCE(f.page_impressions_unique, 0))::bigint AS unique_reach,
              MAX(COALESCE(f.page_follows, 0))::bigint AS followers
       FROM public.facebook f
       JOIN scoped_customer c ON c.id_customer = f.id_customer
       WHERE f.data IS NOT NULL
         AND ($3::date IS NULL OR (f.data AT TIME ZONE 'UTC')::date <= $3::date)
       GROUP BY (f.data AT TIME ZONE 'UTC')::date
     ),
     instagram_daily AS (
       SELECT (i.data AT TIME ZONE 'UTC')::date AS metric_date,
              MAX(COALESCE(i.views, 0))::bigint AS views,
              MAX(COALESCE(i.reach, 0))::bigint AS reach,
              MAX(COALESCE(i.followers, 0))::bigint AS followers
       FROM public.instagram i
       JOIN scoped_customer c ON c.id_customer = i.id_customer
       WHERE $3::date IS NULL OR (i.data AT TIME ZONE 'UTC')::date <= $3::date
       GROUP BY (i.data AT TIME ZONE 'UTC')::date
     ),
     google_analytics_daily AS (
       SELECT (g.data AT TIME ZONE 'UTC')::date AS metric_date,
              MAX(g.impressions)::bigint AS impressions,
              MAX(g.traffic_direct)::bigint AS traffic_direct,
              MAX(g.traffic_organic_search)::bigint AS traffic_organic_search,
              MAX(g.traffic_organic_social)::bigint AS traffic_organic_social,
              MAX(g.search_volume)::bigint AS search_volume
       FROM public.google_analytics g
       JOIN scoped_customer c ON c.id_customer = g.id_customer
       WHERE $3::date IS NULL OR (g.data AT TIME ZONE 'UTC')::date <= $3::date
       GROUP BY (g.data AT TIME ZONE 'UTC')::date
     ),
     linkedin_daily AS (
       SELECT l.data::date AS metric_date,
              MAX(l.impressions)::bigint AS impressions,
              MAX(l.followers)::bigint AS followers
       FROM public.linkedin l
       JOIN scoped_customer c ON c.id_customer = l.id_customer
       WHERE $3::date IS NULL OR l.data::date <= $3::date
       GROUP BY l.data::date
     ),
     metric_items AS (
       SELECT 'facebook'::text AS platform,
              DATE_TRUNC('month', metric_date)::date AS item_date,
              MIN(metric_date)::date AS item_start,
              MAX(metric_date)::date AS item_end,
              'metrics:facebook:' || TO_CHAR(metric_date, 'YYYY-MM') AS reference,
              JSONB_BUILD_OBJECT(
                'aggregation', 'monthly_from_daily_values',
                'period_start', MIN(metric_date),
                'period_end', MAX(metric_date),
                'metrics', JSONB_BUILD_OBJECT(
                  'impressions_daily_sum', SUM(impressions),
                  'unique_reach_daily_average', ROUND(AVG(unique_reach), 2),
                  'unique_reach_daily_maximum', MAX(unique_reach)
                ),
                'limitations', JSONB_BUILD_ARRAY(
                  'Alcance único diário não equivale a alcance único mensal e, por isso, não foi somado.',
                  'Sincronizações repetidas do mesmo dia foram consolidadas pelo maior valor disponível.'
                )
              ) AS content,
              1 AS item_order
       FROM facebook_daily
       GROUP BY DATE_TRUNC('month', metric_date), TO_CHAR(metric_date, 'YYYY-MM')

       UNION ALL

       SELECT 'facebook', latest.metric_date, latest.metric_date, latest.metric_date,
              'metrics:facebook:followers:' || TO_CHAR(latest.metric_date, 'YYYY-MM-DD'),
              JSONB_BUILD_OBJECT(
                'aggregation', 'latest_available_snapshot',
                'observed_on', latest.metric_date,
                'metrics', JSONB_BUILD_OBJECT('followers', latest.followers),
                'limitations', JSONB_BUILD_ARRAY(
                  'Seguidores são armazenados como snapshot repetido na sincronização e não representam uma série histórica confiável.',
                  'Sem timestamp de ingestão, múltiplos snapshots no mesmo dia são consolidados pelo maior valor disponível.'
                )
              ),
              2
       FROM (
         SELECT metric_date, followers
         FROM facebook_daily
         ORDER BY metric_date DESC
         LIMIT 1
       ) latest
     ),
     instagram_items AS (
       SELECT 'instagram'::text AS platform,
              DATE_TRUNC('month', metric_date)::date AS item_date,
              MIN(metric_date)::date AS item_start,
              MAX(metric_date)::date AS item_end,
              'metrics:instagram:' || TO_CHAR(metric_date, 'YYYY-MM') AS reference,
              JSONB_BUILD_OBJECT(
                'aggregation', 'monthly_from_daily_values',
                'period_start', MIN(metric_date),
                'period_end', MAX(metric_date),
                'metrics', JSONB_BUILD_OBJECT(
                  'views_daily_sum', SUM(views),
                  'reach_daily_average', ROUND(AVG(reach), 2),
                  'reach_daily_maximum', MAX(reach)
                ),
                'limitations', JSONB_BUILD_ARRAY(
                  'Alcance diário não equivale a alcance único mensal e, por isso, não foi somado.',
                  'Sincronizações repetidas do mesmo dia foram consolidadas pelo maior valor disponível.'
                )
              ) AS content,
              1 AS item_order
       FROM instagram_daily
       GROUP BY DATE_TRUNC('month', metric_date), TO_CHAR(metric_date, 'YYYY-MM')

       UNION ALL

       SELECT 'instagram', latest.metric_date, latest.metric_date, latest.metric_date,
              'metrics:instagram:followers:' || TO_CHAR(latest.metric_date, 'YYYY-MM-DD'),
              JSONB_BUILD_OBJECT(
                'aggregation', 'latest_available_snapshot',
                'observed_on', latest.metric_date,
                'metrics', JSONB_BUILD_OBJECT('followers', latest.followers),
                'limitations', JSONB_BUILD_ARRAY(
                  'Seguidores são armazenados como snapshot repetido na sincronização e não representam uma série histórica confiável.',
                  'Sem timestamp de ingestão, múltiplos snapshots no mesmo dia são consolidados pelo maior valor disponível.'
                )
              ),
              2
       FROM (
         SELECT metric_date, followers
         FROM instagram_daily
         ORDER BY metric_date DESC
         LIMIT 1
       ) latest
     ),
     google_analytics_items AS (
       SELECT 'google_analytics'::text AS platform,
              DATE_TRUNC('month', metric_date)::date AS item_date,
              MIN(metric_date)::date AS item_start,
              MAX(metric_date)::date AS item_end,
              'metrics:google_analytics:' || TO_CHAR(metric_date, 'YYYY-MM') AS reference,
              JSONB_BUILD_OBJECT(
                'aggregation', 'monthly_from_daily_values',
                'period_start', MIN(metric_date),
                'period_end', MAX(metric_date),
                'metrics', JSONB_BUILD_OBJECT(
                  'impressions_daily_sum', SUM(impressions),
                  'direct_traffic_daily_sum', SUM(traffic_direct),
                  'organic_search_traffic_daily_sum', SUM(traffic_organic_search),
                  'organic_social_traffic_daily_sum', SUM(traffic_organic_social),
                  'search_volume_daily_sum', SUM(search_volume)
                ),
                'limitations', JSONB_BUILD_ARRAY(
                  'Sincronizações repetidas do mesmo dia foram consolidadas pelo maior valor disponível.'
                )
              ) AS content,
              1 AS item_order
       FROM google_analytics_daily
       GROUP BY DATE_TRUNC('month', metric_date), TO_CHAR(metric_date, 'YYYY-MM')
     ),
     linkedin_items AS (
       SELECT 'linkedin'::text AS platform,
              DATE_TRUNC('month', metric_date)::date AS item_date,
              MIN(metric_date)::date AS item_start,
              MAX(metric_date)::date AS item_end,
              'metrics:linkedin:' || TO_CHAR(metric_date, 'YYYY-MM') AS reference,
              JSONB_BUILD_OBJECT(
                'aggregation', 'monthly_from_daily_values',
                'period_start', MIN(metric_date),
                'period_end', MAX(metric_date),
                'metrics', JSONB_BUILD_OBJECT('impressions_daily_sum', SUM(impressions)),
                'limitations', JSONB_BUILD_ARRAY(
                  'Sincronizações repetidas do mesmo dia foram consolidadas pelo maior valor disponível.'
                )
              ) AS content,
              1 AS item_order
       FROM linkedin_daily
       GROUP BY DATE_TRUNC('month', metric_date), TO_CHAR(metric_date, 'YYYY-MM')

       UNION ALL

       SELECT 'linkedin', latest.metric_date, latest.metric_date, latest.metric_date,
              'metrics:linkedin:followers:' || TO_CHAR(latest.metric_date, 'YYYY-MM-DD'),
              JSONB_BUILD_OBJECT(
                'aggregation', 'latest_available_snapshot',
                'observed_on', latest.metric_date,
                'metrics', JSONB_BUILD_OBJECT('followers', latest.followers),
                'limitations', JSONB_BUILD_ARRAY(
                  'Seguidores são armazenados como snapshot repetido na sincronização e não representam uma série histórica confiável.',
                  'Sem timestamp de ingestão, múltiplos snapshots no mesmo dia são consolidados pelo maior valor disponível.'
                )
              ),
              2
       FROM (
         SELECT metric_date, followers
         FROM linkedin_daily
         ORDER BY metric_date DESC
         LIMIT 1
       ) latest
     ),
     all_items AS (
       SELECT * FROM metric_items
       UNION ALL SELECT * FROM instagram_items
       UNION ALL SELECT * FROM google_analytics_items
       UNION ALL SELECT * FROM linkedin_items
     )
     SELECT platform, item_start, item_end, reference, content
     FROM all_items
     ORDER BY platform, item_order, item_date`,
    [Number(idAccount), Number(idCustomer), asOfDate || null]
  );

  const grouped = new Map();
  for (const row of result.rows) {
    const current = grouped.get(row.platform) || {
      platform: row.platform,
      name: PLATFORM_NAMES[row.platform] || row.platform,
      period_start: null,
      period_end: null,
      items: []
    };
    const itemStart = toIsoDate(row.item_start);
    const itemEnd = toIsoDate(row.item_end);
    if (!current.period_start || itemStart < current.period_start) current.period_start = itemStart;
    if (!current.period_end || itemEnd > current.period_end) current.period_end = itemEnd;
    current.items.push({ referencia: row.reference, conteudo: row.content });
    grouped.set(row.platform, current);
  }
  return [...grouped.values()];
}

module.exports = { getStrategicMetricSources };
