import { execFileSync } from 'node:child_process';

/**
 * ============================================================================
 * 🧹 Script Transaccional de Limpieza de Datos Sintéticos E2E (Solo Dev/QA)
 * ============================================================================
 *
 * ⚠️ REGLA CRÍTICA DE SEGURIDAD OPERATIVA:
 *   Este script ELIMINA registros de la base de datos Docker local de pruebas.
 *   NUNCA debe ejecutarse en modo escritura (`--confirm`) sin validación y
 *   autorización explícita previa del usuario responsable del entorno.
 *
 * Ubicación aislada por seguridad:
 *   Vive exclusivamente en `inventory-e2e/scripts/` (nunca en `inventory-node`)
 *   para garantizar que no se despliegue jamás al servidor de producción.
 *
 * Candados de seguridad integrados:
 *   1. Bloqueo inmediato si `NODE_ENV === 'production'`.
 *   2. Bloqueo si `DB_HOST` o `DB_PORT` difieren de entorno local (`127.0.0.1`/`localhost` y puerto `5433`).
 *   3. Ejecución exclusiva contra el contenedor local `inventario-postgres` (Docker).
 *   4. Modo simulación (`ROLLBACK`) por defecto; solo aplica cambios con `--confirm`.
 *
 * Protocolo obligatorio antes de usar `--confirm`:
 *   1. Tomar respaldo previo (`pg_dump`) del contenedor local si hay datos valiosos.
 *   2. Ejecutar primero `pnpm run db:clean-e2e` (o `npm run db:clean-e2e`) sin banderas
 *      para revisar el conteo exacto en modo simulación (`ROLLBACK`).
 *   3. Obtener aprobación explícita del usuario y ejecutar:
 *      `npm run db:clean-e2e -- --confirm`
 *
 * Qué elimina (patrones sintéticos de `inventory-e2e`):
 *   - Activos sintéticos: placas `99xx-*` o prefijos `E2E|TEST|QA|TMP|SEC|SMOKE-*`
 *   - SIM Cards de prueba: `895799%`, `399%`, `30099%`, `31099%`, `E2E|TEST`
 *     (siempre excluyendo SIMs ligadas a activos reales `1528-*`)
 *   - Sedes `E2E-*`, responsables `E2E ...` / `*@flm.local` (excluyendo registros
 *     referenciados por datos reales, ej. sede `99 - PUERTO RICO`)
 *   - Movimientos, mantenimientos, logs de telemetría, historial documental,
 *     historial/versiones/apps `E2E*`, y tipos/modelos huérfanos de prueba.
 *
 * Qué conserva intacto:
 *   - Activos reales (`1528-*`) y sus movimientos/mantenimientos/logs asociados
 *   - Sedes reales, responsables reales y SIMs reales
 *   - Tipos de activo y modelos en uso, `areas`, `cargos`, `role_permissions`
 *     y `telemetry_settings`.
 */

const CONTAINER_NAME = 'inventario-postgres';
const DB_USER = process.env.E2E_DB_USER || 'admin';
const DB_NAME = process.env.E2E_DB_NAME || 'inventario';

function assertLocalSafeEnvironment() {
    if (process.env.NODE_ENV === 'production') {
        console.error('❌ [Seguridad] Bloqueado: cleanup-e2e-data.mjs NO puede ejecutarse cuando NODE_ENV=production.');
        process.exit(1);
    }

    const dbHost = (process.env.DB_HOST || '127.0.0.1').trim().toLowerCase();
    if (dbHost !== '127.0.0.1' && dbHost !== 'localhost') {
        console.error(`❌ [Seguridad] Bloqueado: DB_HOST="${dbHost}" no corresponde a un host local permitido (127.0.0.1 / localhost).`);
        process.exit(1);
    }

    const dbPort = String(process.env.DB_PORT || '5433').trim();
    if (dbPort !== '5433') {
        console.error(`❌ [Seguridad] Bloqueado: DB_PORT="${dbPort}" no corresponde al puerto Docker local de pruebas (5433).`);
        process.exit(1);
    }
}

function buildSqlScript(commitChanges) {
    const endTx = commitChanges ? 'COMMIT;' : 'ROLLBACK;';
    return `
\\pset pager off
\\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE _e2e_activos ON COMMIT DROP AS
SELECT id FROM activos
WHERE placa ~ '^99[0-9]{2}-' OR placa ~* '^(E2E|TEST|QA|TMP|SEC|SMOKE)-';

CREATE TEMP TABLE _e2e_sims ON COMMIT DROP AS
SELECT id FROM sim_cards
WHERE (iccid LIKE '895799%' OR numero LIKE '399%' OR numero LIKE '30099%' OR numero LIKE '31099%' OR iccid ~* 'E2E|TEST')
  AND (activo_id IS NULL OR activo_id NOT IN (SELECT id FROM activos WHERE placa LIKE '1528-%'));

CREATE TEMP TABLE _e2e_locs ON COMMIT DROP AS
SELECT id FROM locations l
WHERE (code ~* '^E2E-' OR nombre ~* '^E2E[[:space:]]')
  AND NOT EXISTS (SELECT 1 FROM activos a WHERE a.location_id = l.id AND a.id NOT IN (SELECT id FROM _e2e_activos))
  AND NOT EXISTS (SELECT 1 FROM sim_cards s WHERE s.location_id = l.id AND s.id NOT IN (SELECT id FROM _e2e_sims));

CREATE TEMP TABLE _e2e_resps ON COMMIT DROP AS
SELECT id FROM responsables r
WHERE (nombre ~* '^E2E[[:space:]]' OR email ~* '@flm\\.local$')
  AND NOT EXISTS (SELECT 1 FROM activos a WHERE a.responsible_id = r.id AND a.id NOT IN (SELECT id FROM _e2e_activos));

CREATE TEMP TABLE _e2e_movs ON COMMIT DROP AS
SELECT DISTINCT m.id FROM movements m
WHERE m.origin_location_id IN (SELECT id FROM _e2e_locs)
   OR m.destination_location_id IN (SELECT id FROM _e2e_locs)
   OR m.responsible_id IN (SELECT id FROM _e2e_resps)
   OR m.receiver_id IN (SELECT id FROM _e2e_resps)
   OR EXISTS (SELECT 1 FROM movement_activos ma WHERE ma.movement_id = m.id AND ma.activo_id IN (SELECT id FROM _e2e_activos))
   OR EXISTS (SELECT 1 FROM movement_sim_cards ms WHERE ms.movement_id = m.id AND ms.sim_card_id IN (SELECT id FROM _e2e_sims));

CREATE TEMP TABLE _e2e_sw_apps ON COMMIT DROP AS
SELECT id FROM software_apps WHERE nombre ~* '^E2E[[:space:]]';

CREATE TEMP TABLE _e2e_sw_vers ON COMMIT DROP AS
SELECT id FROM software_versions WHERE software_app_id IN (SELECT id FROM _e2e_sw_apps);

WITH
d_doc AS (DELETE FROM activo_document_history WHERE activo_id IN (SELECT id FROM _e2e_activos) RETURNING 1),
d_swh AS (DELETE FROM activo_software_history WHERE activo_id IN (SELECT id FROM _e2e_activos) OR software_version_id IN (SELECT id FROM _e2e_sw_vers) RETURNING 1),
d_tel AS (DELETE FROM activo_telemetry_logs WHERE activo_id IN (SELECT id FROM _e2e_activos) RETURNING 1),
d_mnt AS (DELETE FROM maintenance_reports WHERE activo_id IN (SELECT id FROM _e2e_activos) RETURNING 1),
d_ma  AS (DELETE FROM movement_activos WHERE movement_id IN (SELECT id FROM _e2e_movs) OR activo_id IN (SELECT id FROM _e2e_activos) RETURNING 1),
d_ms  AS (DELETE FROM movement_sim_cards WHERE movement_id IN (SELECT id FROM _e2e_movs) OR sim_card_id IN (SELECT id FROM _e2e_sims) RETURNING 1),
d_mov AS (DELETE FROM movements WHERE id IN (SELECT id FROM _e2e_movs) RETURNING 1),
d_sim AS (DELETE FROM sim_cards WHERE id IN (SELECT id FROM _e2e_sims) RETURNING 1),
d_act AS (DELETE FROM activos WHERE id IN (SELECT id FROM _e2e_activos) RETURNING 1),
d_swv AS (DELETE FROM software_versions WHERE id IN (SELECT id FROM _e2e_sw_vers) RETURNING 1),
d_swa AS (DELETE FROM software_apps WHERE id IN (SELECT id FROM _e2e_sw_apps) RETURNING 1),
d_rl  AS (DELETE FROM responsible_locations WHERE responsible_id IN (SELECT id FROM _e2e_resps) OR location_id IN (SELECT id FROM _e2e_locs) RETURNING 1),
d_rsp AS (DELETE FROM responsables WHERE id IN (SELECT id FROM _e2e_resps) RETURNING 1),
d_la  AS (DELETE FROM location_areas WHERE location_id IN (SELECT id FROM _e2e_locs) RETURNING 1),
d_loc AS (DELETE FROM locations WHERE id IN (SELECT id FROM _e2e_locs) RETURNING 1),
d_mod AS (DELETE FROM modelos_activos WHERE (modelo ~* 'E2E' OR (marca = 'Zebra' AND modelo ~ '^DS[0-9]+-[0-9]{4}$')) RETURNING 1)
SELECT json_build_object(
    'deleted', json_build_object(
        'activoDocumentHistory', (SELECT COUNT(*) FROM d_doc),
        'activoSoftwareHistory', (SELECT COUNT(*) FROM d_swh),
        'activoTelemetryLogs', (SELECT COUNT(*) FROM d_tel),
        'maintenanceReports', (SELECT COUNT(*) FROM d_mnt),
        'movementActivos', (SELECT COUNT(*) FROM d_ma),
        'movementSimCards', (SELECT COUNT(*) FROM d_ms),
        'movements', (SELECT COUNT(*) FROM d_mov),
        'simCards', (SELECT COUNT(*) FROM d_sim),
        'activos', (SELECT COUNT(*) FROM d_act),
        'softwareVersions', (SELECT COUNT(*) FROM d_swv),
        'softwareApps', (SELECT COUNT(*) FROM d_swa),
        'responsibleLocations', (SELECT COUNT(*) FROM d_rl),
        'responsables', (SELECT COUNT(*) FROM d_rsp),
        'locationAreas', (SELECT COUNT(*) FROM d_la),
        'locations', (SELECT COUNT(*) FROM d_loc),
        'modelosActivos', (SELECT COUNT(*) FROM d_mod)
    )
)::text;

WITH d_tip AS (
    DELETE FROM tipo_activos t
    WHERE (t.nombre ~* '^E2E[[:space:]]|^Escaner Optico [0-9]{4}$')
      AND NOT EXISTS (SELECT 1 FROM activos a WHERE a.tipo_activo_id = t.id)
      AND NOT EXISTS (SELECT 1 FROM modelos_activos m WHERE m.tipo_activo_id = t.id)
    RETURNING 1
)
SELECT json_build_object(
    'tipoActivosDeleted', (SELECT COUNT(*) FROM d_tip),
    'remaining', json_build_object(
        'activos', (SELECT COUNT(*)::int FROM activos),
        'sim_cards', (SELECT COUNT(*)::int FROM sim_cards),
        'movements', (SELECT COUNT(*)::int FROM movements),
        'locations', (SELECT COUNT(*)::int FROM locations),
        'responsables', (SELECT COUNT(*)::int FROM responsables),
        'tipo_activos', (SELECT COUNT(*)::int FROM tipo_activos),
        'modelos_activos', (SELECT COUNT(*)::int FROM modelos_activos),
        'maintenance_reports', (SELECT COUNT(*)::int FROM maintenance_reports),
        'activo_telemetry_logs', (SELECT COUNT(*)::int FROM activo_telemetry_logs)
    )
)::text;

${endTx}
`;
}

function main() {
    assertLocalSafeEnvironment();

    const hasConfirmFlag = process.argv.includes('--confirm');
    const explicitDryRun = process.argv.includes('--dry-run');
    const commitChanges = hasConfirmFlag && !explicitDryRun;

    const sql = buildSqlScript(commitChanges);
    let stdout = '';
    try {
        stdout = execFileSync(
            'docker',
            ['exec', '-i', CONTAINER_NAME, 'psql', '-U', DB_USER, '-d', DB_NAME, '-t', '-A'],
            { input: sql, encoding: 'utf8' }
        );
    } catch (err) {
        console.error('❌ No se pudo ejecutar contra el contenedor Docker "' + CONTAINER_NAME + '". Verifica que PostgreSQL local esté iniciado (docker start ' + CONTAINER_NAME + ').');
        if (err?.stderr) console.error(String(err.stderr).trim());
        process.exit(1);
    }

    const jsonLines = stdout
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(line => line.startsWith('{') && line.endsWith('}'));

    if (jsonLines.length < 2) {
        console.error('❌ Salida inesperada de PostgreSQL:', stdout);
        process.exit(1);
    }

    const first = JSON.parse(jsonLines[0]);
    const second = JSON.parse(jsonLines[1]);
    const summary = { ...first.deleted, tipoActivos: second.tipoActivosDeleted };

    if (!commitChanges) {
        console.log('🧪 [DRY-RUN / MODO SEGURO] Simulación completada (ROLLBACK automático, sin cambios en BD).');
        if (!hasConfirmFlag && !explicitDryRun) {
            console.log('⚠️  [SEGURIDAD] Este script NUNCA debe usarse sin validación previa del usuario.');
            console.log('    Para aplicar el borrado tras respaldo pg_dump y aprobación explícita, ejecute: npm run db:clean-e2e -- --confirm');
        }
        console.log('📋 Registros que se eliminarían:');
    } else {
        console.log('🧹 [CLEANUP] Limpieza de datos E2E confirmada en contenedor local inventario-postgres. Registros eliminados:');
    }
    console.table(summary);
    console.log('📊 Totales restantes tras la operación:', second.remaining);
}

main();
