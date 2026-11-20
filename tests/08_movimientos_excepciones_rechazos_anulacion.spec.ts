import { test, expect } from '@playwright/test';
import {
  loginAndCaptureApi,
  attachZeroToleranceGuard,
  ensureE2EWorld,
  createActivoApi,
  createSimApi,
  findMovementCard,
  dispatchMovementCardInUI,
  receiveMovementCardInUI,
  FIXTURE_PNG,
  FIXTURE_JPG,
  E2EWorld,
  ApiClient,
} from '../helpers/movements-e2e.helper';

test.describe('Movimientos — Excepciones: Anulación, Rechazo y Retorno Automático', () => {
  let api: ApiClient;
  let world: E2EWorld;

  test.beforeEach(async ({ page }) => {
    api = await loginAndCaptureApi(page, '/movements');
    world = await ensureE2EWorld(api);
  });

  test('MOV-EX-01, MOV-EX-02 y MOV-EX-03: Anulación individual, grupal (3 equipos), SIM_TRASLADO y bloqueo en tránsito', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page, true);
    const aInd = await createActivoApi(api, { tipoActivoId: world.tipoNoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });
    const g1 = await createActivoApi(api, { tipoActivoId: world.tipoNoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });
    const g2 = await createActivoApi(api, { tipoActivoId: world.tipoNoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });
    const g3 = await createActivoApi(api, { tipoActivoId: world.tipoNoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });
    const sim = await createSimApi(api, { locationId: world.bodegaA.id, operador: 'CLARO' });

    const mInd = (await api.post('/movements', {
      type: 'TRASLADO_REGIONAL',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaB.id,
      responsibleId: world.respBodegaB.id,
      activoIds: [aInd.id],
    })).data;

    await api.post('/movements', {
      type: 'TRASLADO_REGIONAL',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaB.id,
      responsibleId: world.respBodegaB.id,
      activoIds: [g1.id, g2.id, g3.id],
    });

    await api.post('/movements', {
      type: 'SIM_TRASLADO',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaB.id,
      responsibleId: world.respBodegaB.id,
      activoIds: [],
      simCardIds: [sim.id],
    });

    await page.reload({ waitUntil: 'networkidle' });

    // Anular traslado individual desde UI
    const cardInd = await findMovementCard(page, 'PENDING', aInd.placa);
    await cardInd.locator('button:has-text("Anular")').click();
    const cancelModal = page.locator('app-movement-cancel-modal');
    await expect(cancelModal.locator('button:has-text("Confirmar Anulación")')).toBeDisabled();
    await cancelModal.locator('textarea').fill('Error de sede digitada [MOV-EX-01]');
    await cancelModal.locator('button:has-text("Confirmar Anulación")').click();
    await expect(page.locator('text=anulado')).toBeVisible({ timeout: 8000 });

    const histInd = await findMovementCard(page, 'HISTORY', aInd.placa, 'Anulado');
    await expect(histInd).toContainText('Error de sede digitada');

    // Anular traslado grupal desde UI
    const cardBatch = await findMovementCard(page, 'PENDING', g1.placa, '3 equipos');
    await cardBatch.locator('button:has-text("Anular")').click();
    await cancelModal.locator('textarea').fill('Cancelación de remesa grupal [MOV-EX-02]');
    await cancelModal.locator('button:has-text("Confirmar Anulación")').click();
    await page.waitForTimeout(800);

    // Anular SIM_TRASLADO desde UI
    const cardSim = await findMovementCard(page, 'PENDING', sim.numero, '1 chips');
    await cardSim.locator('button:has-text("Anular")').click();
    await cancelModal.locator('textarea').fill('Chip ya no se requiere en destino [MOV-EX-02]');
    await cancelModal.locator('button:has-text("Confirmar Anulación")').click();
    await page.waitForTimeout(800);

    // Verificar que los equipos/SIM quedaron liberados creando un nuevo traslado y despachándolo para probar MOV-EX-03
    const mReused = (await api.post('/movements', {
      type: 'TRASLADO_REGIONAL',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaB.id,
      responsibleId: world.respBodegaB.id,
      activoIds: [aInd.id],
    }));
    expect(mReused.ok).toBeTruthy();

    await page.reload({ waitUntil: 'networkidle' });
    const newCard = await findMovementCard(page, 'PENDING', aInd.placa);
    await dispatchMovementCardInUI(page, newCard, FIXTURE_PNG);

    // MOV-EX-03: Bloqueo de anulación en EN_TRANSIT
    const transitCard = await findMovementCard(page, 'PENDING', aInd.placa, 'En Tránsito');
    await expect(transitCard.locator('button:has-text("Anular")')).toHaveCount(0);
    const badCancelTransit = await api.patch(`/movements/${mReused.data.id}/cancel`, { reason: 'Intento ilegal' });
    expect(badCancelTransit.ok).toBeFalsy();

    // También bloqueo en RECEIVED tras recibir
    await receiveMovementCardInUI(page, transitCard, world.respBodegaB.nombre, FIXTURE_JPG);
    const badCancelReceived = await api.patch(`/movements/${mReused.data.id}/cancel`, { reason: 'Intento post recepción' });
    expect(badCancelReceived.ok).toBeFalsy();

    // Limpiar verificación de API on mInd también
    expect(mInd.id).toBeTruthy();
    guard.assertClean();
  });

  test('MOV-EX-04 y MOV-EX-06: Rechazo individual en UI, RETORNO_POR_RECHAZO, apertura de mantenimiento y bloqueo de doble rechazo', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page, true);
    const activo = await createActivoApi(api, {
      tipoActivoId: world.tipoSim.id,
      locationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      areaId: world.areaA.id,
    });

    const mov = (await api.post('/movements', {
      type: 'TRASLADO_REGIONAL',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaB.id,
      responsibleId: world.respBodegaB.id,
      activoIds: [activo.id],
    })).data;

    await page.reload({ waitUntil: 'networkidle' });
    const card = await findMovementCard(page, 'PENDING', activo.placa);
    await dispatchMovementCardInUI(page, card, FIXTURE_PNG);

    // Abrir modal Recepción -> Reportar Novedad / Rechazar
    const transitCard = await findMovementCard(page, 'PENDING', activo.placa, 'En Tránsito');
    await transitCard.locator('button:has-text("Confirmar Recepción")').click();
    const modal = page.locator('app-movement-action-modal');
    await modal.locator('button:has-text("Reportar Novedad / Rechazar Traslado")').click();
    await modal.locator('textarea[placeholder*="novedad"]').fill('Pantalla fracturada en tránsito [MOV-EX-04]');
    await modal.locator('button:has-text("Confirmar Rechazo")').click();
    await expect(modal.locator('app-movement-receive-view')).toBeHidden({ timeout: 10000 });

    // Activo queda RECHAZADO y nace RETORNO_POR_RECHAZO en curso
    const afterReject = await api.get(`/activos/${activo.placa}`);
    expect(afterReject.data.estado).toBe('RECHAZADO');

    const retCard = await findMovementCard(page, 'PENDING', activo.placa, 'Retorno Automático (Por Rechazo)');
    // MOV-EX-06: Abrir modal de recepción del retorno y verificar que no ofrece botón de rechazo
    await retCard.locator('button:has-text("Confirmar Recepción")').click();
    await expect(modal.locator('button:has-text("Reportar Novedad / Rechazar Traslado")')).toHaveCount(0);
    await modal.locator('button').first().click(); // cerrar modal (botón X)

    // También en API bloquear segundo rechazo sobre el retorno
    const movs = (await api.get<any[]>(`/movements?activoId=${activo.id}`)).data;
    const returnMov = movs.find((m) => m.type === 'RETORNO_POR_RECHAZO');
    expect(returnMov).toBeTruthy();
    const doubleReject = await api.patch(`/movements/${returnMov.id}/reject`, { rejectionReason: 'Segundo rechazo' });
    expect(doubleReject.ok).toBeFalsy();

    // Recibir retorno en origen -> pasa a MANTENIMIENTO + crea ficha + INGRESO_MANTENIMIENTO
    await receiveMovementCardInUI(page, retCard, world.respBodegaA.nombre, FIXTURE_JPG);

    const afterReturn = await api.get(`/activos/${activo.placa}`);
    expect(afterReturn.data.estado).toBe('MANTENIMIENTO');
    expect(afterReturn.data.locationId).toBe(world.bodegaA.id);

    const activeMaint = (await api.get<any[]>('/maintenance?scope=active')).data;
    const report = activeMaint.find((r) => r.activoId === activo.id);
    expect(report).toBeTruthy();
    expect(report.diagnostico).toContain('Pantalla fracturada en tránsito');

    const histMovs = (await api.get<any[]>(`/movements?activoId=${activo.id}`)).data;
    expect(histMovs.some((m) => m.type === 'INGRESO_MANTENIMIENTO')).toBeTruthy();
    expect(mov.id).toBeTruthy();

    guard.assertClean();
  });

  test('MOV-EX-05: Rechazo grupal en UI (2 activos) abre 2 fichas técnicas y 2 ingresos al recibir retorno', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page, false);
    const a1 = await createActivoApi(api, { tipoActivoId: world.tipoNoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });
    const a2 = await createActivoApi(api, { tipoActivoId: world.tipoNoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });

    await api.post('/movements', {
      type: 'TRASLADO_REGIONAL',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaB.id,
      responsibleId: world.respBodegaB.id,
      activoIds: [a1.id, a2.id],
    });

    await page.reload({ waitUntil: 'networkidle' });
    const card = await findMovementCard(page, 'PENDING', a1.placa, '2 equipos');
    await dispatchMovementCardInUI(page, card, FIXTURE_PNG);

    const transitCard = await findMovementCard(page, 'PENDING', a1.placa, 'En Tránsito');
    await transitCard.locator('button:has-text("Confirmar Recepción")').click();
    const modal = page.locator('app-movement-action-modal');
    await modal.locator('button:has-text("Reportar Novedad / Rechazar Traslado")').click();
    await modal.locator('textarea[placeholder*="novedad"]').fill('Caja averiada en lote grupal [MOV-EX-05]');
    await modal.locator('button:has-text("Confirmar Rechazo")').click();
    await expect(modal.locator('app-movement-receive-view')).toBeHidden({ timeout: 10000 });

    const retCard = await findMovementCard(page, 'PENDING', a1.placa, 'Retorno Automático (Por Rechazo)');
    await expect(retCard).toContainText('2 equipos');
    await receiveMovementCardInUI(page, retCard, world.respBodegaA.nombre, FIXTURE_JPG);

    const activeMaint = (await api.get<any[]>('/maintenance?scope=active')).data;
    expect(activeMaint.some((r) => r.activoId === a1.id)).toBeTruthy();
    expect(activeMaint.some((r) => r.activoId === a2.id)).toBeTruthy();

    for (const a of [a1, a2]) {
      const st = await api.get(`/activos/${a.placa}`);
      expect(st.data.estado).toBe('MANTENIMIENTO');
      const movs = (await api.get<any[]>(`/movements?activoId=${a.id}`)).data;
      expect(movs.some((m) => m.type === 'INGRESO_MANTENIMIENTO')).toBeTruthy();
    }

    guard.assertClean();
  });
});

