const { pool } = require('../config/db');

async function listActivationMaterials(idCustomer, idAccount) {
  const result = await pool.query(
    `
      SELECT
        am.id_material,
        am.source_type,
        am.title,
        am.original_name,
        am.mime_type,
        am.size_bytes,
        am.checksum_sha256,
        am.status,
        am.document_id,
        am.document_version,
        am.error_code,
        am.created_at,
        am.updated_at,
        am.processing_started_at,
        am.processed_at,
        COALESCE(
          json_agg(
            json_build_object(
              'id_coverage', ac.id_coverage,
              'revision', ac.revision,
              'requirement_code', ac.requirement_code,
              'source', ac.source,
              'evidence_ref', ac.evidence_ref,
              'created_at', ac.created_at
            ) ORDER BY ac.created_at
          ) FILTER (WHERE ac.id_coverage IS NOT NULL),
          '[]'::json
        ) AS coverage
      FROM customer c
      JOIN "user" u ON u.id_user = c.id_user
      JOIN customer_activation ca ON ca.id_customer = c.id_customer
      LEFT JOIN activation_material am ON am.id_activation = ca.id_activation
      LEFT JOIN activation_material_coverage ac ON ac.id_material = am.id_material
      WHERE c.id_customer = $1
        AND u.id_account = $2
        AND c.status = 'activating'
      GROUP BY am.id_material
      ORDER BY am.created_at DESC
    `,
    [Number(idCustomer), Number(idAccount)]
  );

  return result.rows.filter((row) => row.id_material);
}

async function getCurrentActivationRequirements() {
  const revisionResult = await pool.query(
    `SELECT revision, created_at
     FROM activation_requirement_revision
     WHERE is_current = true
     LIMIT 1`
  );

  if (!revisionResult.rows.length) {
    return { revision: null, created_at: null, requirements: [] };
  }

  const revision = revisionResult.rows[0];
  const requirementsResult = await pool.query(
    `SELECT code, label, description
     FROM activation_requirement
     WHERE revision = $1
     ORDER BY code`,
    [revision.revision]
  );

  return { ...revision, requirements: requirementsResult.rows };
}

async function createActivationMaterial({
  idCustomer,
  idAccount,
  idUser,
  sourceType,
  title,
  originalName,
  mimeType,
  sizeBytes,
  checksumSha256
}) {
  const result = await pool.query(
    `
      INSERT INTO activation_material (
        id_activation, source_type, title, original_name, mime_type,
        size_bytes, checksum_sha256, status, processing_started_at, created_by_user_id
      )
      SELECT
        ca.id_activation, $3, $4, $5, $6, $7, $8, 'processing', now(), $9
      FROM customer c
      JOIN "user" u ON u.id_user = c.id_user
      JOIN customer_activation ca ON ca.id_customer = c.id_customer
      WHERE c.id_customer = $1
        AND u.id_account = $2
        AND c.status = 'activating'
      RETURNING id_material, id_activation, source_type, title, original_name,
                mime_type, size_bytes, checksum_sha256, status,
                orchestrator_event_id, created_at, processing_started_at
    `,
    [
      Number(idCustomer), Number(idAccount), sourceType, title, originalName,
      mimeType, sizeBytes, checksumSha256, Number(idUser)
    ]
  );

  if (!result.rows.length) {
    const error = new Error('Cliente em Ativação não encontrado.');
    error.statusCode = 404;
    throw error;
  }
  return { ...result.rows[0], id_customer: Number(idCustomer) };
}

async function markActivationMaterialProcessed({
  idMaterial,
  eventId,
  documentId,
  documentVersion,
  checksumSha256,
  automaticCoverage = []
}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `
        UPDATE activation_material
        SET status = 'processed',
            document_id = $3,
            document_version = $4,
            checksum_sha256 = $5,
            error_code = NULL,
            processed_at = now(),
            updated_at = now()
        WHERE id_material = $1
          AND orchestrator_event_id = $2
          AND status = 'processing'
        RETURNING id_material
      `,
      [idMaterial, eventId, documentId, documentVersion, checksumSha256]
    );

    if (result.rowCount !== 1) {
      await client.query('ROLLBACK');
      return false;
    }

    if (automaticCoverage.length) {
      await client.query(
        `
          INSERT INTO activation_material_coverage (
            id_material, revision, requirement_code, source, evidence_ref
          )
          SELECT $1, ar.revision, ar.code, 'automatic', candidate.evidence_ref
          FROM jsonb_to_recordset($2::jsonb)
            AS candidate(code text, evidence_ref text)
          JOIN activation_requirement_revision arr ON arr.is_current = true
          JOIN activation_requirement ar
            ON ar.revision = arr.revision
           AND ar.code = candidate.code
          WHERE length(trim(candidate.evidence_ref)) > 0
          ON CONFLICT (id_material, revision, requirement_code, source)
          DO UPDATE SET evidence_ref = EXCLUDED.evidence_ref,
                        created_at = now()
        `,
        [idMaterial, JSON.stringify(automaticCoverage)]
      );
    }

    await client.query('COMMIT');
    return true;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function markActivationMaterialFailed({ idMaterial, eventId, errorCode }) {
  const result = await pool.query(
    `
      UPDATE activation_material
      SET status = 'failed',
          error_code = $3,
          updated_at = now()
      WHERE id_material = $1
        AND orchestrator_event_id = $2
        AND status = 'processing'
      RETURNING id_material
    `,
    [idMaterial, eventId, String(errorCode || 'processing_failed').slice(0, 120)]
  );
  return result.rowCount === 1;
}

async function failStaleActivationMaterials(maxAgeMinutes = 15) {
  const safeMinutes = Number.isFinite(Number(maxAgeMinutes))
    ? Math.max(5, Math.min(1440, Number(maxAgeMinutes)))
    : 15;
  const result = await pool.query(
    `
      UPDATE activation_material
      SET status = 'failed',
          error_code = 'processing_interrupted',
          updated_at = now()
      WHERE status = 'processing'
        AND processing_started_at < now() - ($1::text || ' minutes')::interval
      RETURNING id_material
    `,
    [safeMinutes]
  );
  return result.rowCount;
}

async function addManualMaterialCoverage({
  idCustomer,
  idAccount,
  idMaterial,
  requirementCode,
  evidenceRef,
  idUser
}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const materialResult = await client.query(
      `
        SELECT am.id_material, am.status
        FROM customer c
        JOIN "user" u ON u.id_user = c.id_user
        JOIN customer_activation ca ON ca.id_customer = c.id_customer
        JOIN activation_material am ON am.id_activation = ca.id_activation
        WHERE c.id_customer = $1
          AND u.id_account = $2
          AND c.status = 'activating'
          AND am.id_material = $3
        FOR UPDATE OF am
      `,
      [Number(idCustomer), Number(idAccount), idMaterial]
    );

    if (!materialResult.rows.length) {
      const error = new Error('Material não encontrado.');
      error.statusCode = 404;
      throw error;
    }
    if (materialResult.rows[0].status !== 'processed') {
      const error = new Error('A indicação manual exige um material processado.');
      error.statusCode = 409;
      throw error;
    }

    const requirementResult = await client.query(
      `
        SELECT ar.revision, ar.code
        FROM activation_requirement_revision arr
        JOIN activation_requirement ar ON ar.revision = arr.revision
        WHERE arr.is_current = true AND ar.code = $1
        LIMIT 1
      `,
      [requirementCode]
    );

    if (!requirementResult.rows.length) {
      const error = new Error('Requisito não pertence à revisão vigente.');
      error.statusCode = 409;
      throw error;
    }

    const { revision } = requirementResult.rows[0];
    const coverageResult = await client.query(
      `
        INSERT INTO activation_material_coverage (
          id_material, revision, requirement_code, source, evidence_ref, created_by_user_id
        )
        VALUES ($1, $2, $3, 'manual', $4, $5)
        ON CONFLICT (id_material, revision, requirement_code, source)
        DO UPDATE SET evidence_ref = EXCLUDED.evidence_ref,
                      created_by_user_id = EXCLUDED.created_by_user_id,
                      created_at = now()
        RETURNING id_coverage, revision, requirement_code, source, evidence_ref, created_at
      `,
      [idMaterial, revision, requirementCode, evidenceRef, Number(idUser)]
    );

    await client.query('COMMIT');
    return coverageResult.rows[0];
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  addManualMaterialCoverage,
  createActivationMaterial,
  failStaleActivationMaterials,
  getCurrentActivationRequirements,
  listActivationMaterials,
  markActivationMaterialFailed,
  markActivationMaterialProcessed
};
