import { test, expect } from '@playwright/test';
import {
  openCreateMovementForm,
  loginAndCaptureApi,
  attachZeroToleranceGuard,
  ensureE2EWorld,
  createActivoApi,
  createSimApi,
  addAssetInForm,
  fillActivoDestinationAndResponsible,
  uploadInitialSupportInForm,
  findMovementCard,
  dispatchMovementCardInUI,
  receiveMovementCardInUI,
  FIXTURE_PDF,
  FIXTURE_PNG,
  FIXTURE_JPG,
  E2EWorld,
  ApiClient,
} from '../helpers/movements-e2e.helper';

test.describe('Activos — Movimientos Individuales (Ciclo de Vida Completo)', () => {
  let api: ApiClient;
  let world: E2EWorld;

  test.beforeEach(async ({ page }) => {
    api = await loginAndCaptureApi(page, '/movements');
    world = await ensureE2EWorld(api);
  });

  test('MOV-AI-01: TRASLADO_REGIONAL individual con 3 soportes independientes', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page, false);
    const activo = await createActivoApi(api, {
      tipoActivoId: world.tipoSim.id,
      locationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      areaId: world.areaA.id,
    });

    await page.reload({ waitUntil: 'networkidle' });
    await openCreateMovementForm(page);
    await page.locator('app-movement-activo-section select').first().selectOption('TRASLADO_REGIONAL');
    await addAssetInForm(page, activo.placa);
    await fillActivoDestinationAndResponsible(page, world.bodegaB.nombre, world.respBodegaB.nombre);
    await page.locator('textarea[placeholder*="Detalles adicionales"]').fill(`[E2E-AI01] ${activo.placa}`);
    await uploadInitialSupportInForm(page, FIXTURE_PDF);

    await page.locator('button:has-text("Registrar Movimiento")').click();
    await expect(page.locator('text=¡Traslado Registrado con Éxito!')).toBeVisible({ timeout: 10000 });

    // Despacho
    const pendingCard = await findMovementCard(page, 'PENDING', activo.placa, 'Traslado entre Sedes');
    await expect(pendingCard).toContainText('1 equipos');
    await dispatchMovementCardInUI(page, pendingCard, FIXTURE_PNG);

    const midState = await api.get(`/activos/${activo.placa}`);
    expect(midState.data.estado).toBe('EN_TRANSITO');

    // Recepción
    const transitCard = await findMovementCard(page, 'PENDING', activo.placa, 'En Tránsito');
    await receiveMovementCardInUI(page, transitCard, world.respBodegaB.nombre, FIXTURE_JPG);

    const finalState = await api.get(`/activos/${activo.placa}`);
    expect(finalState.data.estado).toBe('OPERACION');
    expect(finalState.data.locationId).toBe(world.bodegaB.id);
    expect(finalState.data.responsibleId).toBe(world.respBodegaB.id);

    const histCard = await findMovementCard(page, 'HISTORY', activo.placa, 'Recibido');
    await expect(histCard.locator('a:has-text("Comodato/Acta")')).toBeVisible();
    await expect(histCard.locator('a:has-text("Soporte Envío")')).toBeVisible();
    await expect(histCard.locator('a:has-text("Soporte Recepción")')).toBeVisible();

    guard.assertClean();
  });

  test('MOV-AI-02: ASIGNACION_OFICINA individual con cambio de sede real al recibir', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page, false);
    const activo = await createActivoApi(api, {
      tipoActivoId: world.tipoSim.id,
      locationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      areaId: world.areaA.id,
    });

    await page.reload({ waitUntil: 'networkidle' });
    await openCreateMovementForm(page);
    await page.locator('app-movement-activo-section select').first().selectOption('ASIGNACION_OFICINA');
    await addAssetInForm(page, activo.placa);
    await fillActivoDestinationAndResponsible(page, world.oficinaC.nombre, world.respOficinaC.nombre);
    await page.locator('button:has-text("Registrar Movimiento")').click();
    await expect(page.locator('text=¡Traslado Registrado con Éxito!')).toBeVisible({ timeout: 10000 });

    const card = await findMovementCard(page, 'PENDING', activo.placa, 'Asignación a Oficina');
    await dispatchMovementCardInUI(page, card, FIXTURE_PNG);

    const transitCard = await findMovementCard(page, 'PENDING', activo.placa, 'En Tránsito');
    await receiveMovementCardInUI(page, transitCard, world.respBodegaB.nombre, FIXTURE_JPG, world.bodegaB.nombre);

    const finalState = await api.get(`/activos/${activo.placa}`);
    expect(finalState.data.estado).toBe('OPERACION');
    expect(finalState.data.locationId).toBe(world.bodegaB.id);

    guard.assertClean();
  });

  test('MOV-AI-03 y MOV-AI-04: SALIDA_PRESTAMO (con Formato DP-PR-01) y vuelta RETORNO_SOPORTE', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page, false);
    const activo = await createActivoApi(api, {
      tipoActivoId: world.tipoSim.id,
      locationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      areaId: world.areaA.id,
    });

    await page.reload({ waitUntil: 'networkidle' });
    await openCreateMovementForm(page);
    await page.locator('app-movement-activo-section select').first().selectOption('SALIDA_PRESTAMO');
    await addAssetInForm(page, activo.placa);
    await fillActivoDestinationAndResponsible(page, world.oficinaC.nombre, world.respOficinaC.nombre);
    await page.locator('button:has-text("Registrar Movimiento")').click();
    await expect(page.locator('text=¡Traslado Registrado con Éxito!')).toBeVisible({ timeout: 10000 });

    const card = await findMovementCard(page, 'PENDING', activo.placa, 'Salida por Préstamo');

    // Verificar Formato sugerido DP-PR-01 (PRE-)
    await card.locator('button:has-text("Formato")').click();
    const docModal = page.locator('app-movement-document-modal');
    await expect(docModal).toContainText(/PRE-\d{4}-/);
    await expect(docModal).toContainText(activo.placa);
    await docModal.locator('button[title="Cerrar ventana"]').click();

    await dispatchMovementCardInUI(page, card, FIXTURE_PNG);
    const transitCard = await findMovementCard(page, 'PENDING', activo.placa, 'En Tránsito');
    await receiveMovementCardInUI(page, transitCard, world.respOficinaC.nombre, FIXTURE_JPG);

    let assetApi = await api.get(`/activos/${activo.placa}`);
    expect(assetApi.data.estado).toBe('OPERACION');
    expect(assetApi.data.locationId).toBe(world.oficinaC.id);

    // Retorno de Préstamo (RETORNO_SOPORTE -> vuelve a DISPONIBLE en bodegaA)
    await page.reload({ waitUntil: 'networkidle' });
    await openCreateMovementForm(page);
    await page.locator('app-movement-activo-section select').first().selectOption('RETORNO_SOPORTE');
    await addAssetInForm(page, activo.placa);
    await fillActivoDestinationAndResponsible(page, world.bodegaA.nombre, world.respBodegaA.nombre, world.areaA.nombre);
    await page.locator('button:has-text("Registrar Movimiento")').click();
    await expect(page.locator('text=¡Traslado Registrado con Éxito!')).toBeVisible({ timeout: 10000 });

    const returnCard = await findMovementCard(page, 'PENDING', activo.placa, 'Retorno de Préstamo');
    await dispatchMovementCardInUI(page, returnCard, FIXTURE_PNG);
    const returnTransit = await findMovementCard(page, 'PENDING', activo.placa, 'En Tránsito');
    await receiveMovementCardInUI(page, returnTransit, world.respBodegaA.nombre, FIXTURE_JPG);

    assetApi = await api.get(`/activos/${activo.placa}`);
    expect(assetApi.data.estado).toBe('DISPONIBLE');
    expect(assetApi.data.locationId).toBe(world.bodegaA.id);

    guard.assertClean();
  });

  test('MOV-AI-05 y MOV-AI-06: ENVIO_PROVEEDOR (GUIA_REMISION) y vuelta RETORNO_PROVEEDOR', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page, false);
    const activo = await createActivoApi(api, {
      tipoActivoId: world.tipoSim.id,
      locationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      areaId: world.areaA.id,
    });

    await page.reload({ waitUntil: 'networkidle' });
    await openCreateMovementForm(page);
    await addAssetInForm(page, activo.placa);
    await page.locator('app-movement-activo-section select').first().selectOption('ENVIO_PROVEEDOR');
    await fillActivoDestinationAndResponsible(page, world.proveedorD.nombre, world.respProveedorD.nombre);
    await page.locator('button:has-text("Registrar Movimiento")').click();
    await expect(page.locator('text=¡Traslado Registrado con Éxito!')).toBeVisible({ timeout: 10000 });

    const provCard = await findMovementCard(page, 'PENDING', activo.placa, 'Envío a Proveedor');
    await provCard.locator('button:has-text("Formato")').click();
    const docModal = page.locator('app-movement-document-modal');
    await expect(docModal).toContainText(/GUI-\d{4}-/);
    await expect(docModal).toContainText('FOR-TIC-004');
    await docModal.locator('button[title="Cerrar ventana"]').click();

    await dispatchMovementCardInUI(page, provCard, FIXTURE_PNG);
    const provTransit = await findMovementCard(page, 'PENDING', activo.placa, 'En Tránsito');
    await receiveMovementCardInUI(page, provTransit, world.respProveedorD.nombre, FIXTURE_JPG);

    let assetApi = await api.get(`/activos/${activo.placa}`);
    expect(assetApi.data.estado).toBe('MANTENIMIENTO');
    expect(assetApi.data.locationId).toBe(world.proveedorD.id);

    // Retorno desde Proveedor: validar restricción de selector solo a RETORNO_PROVEEDOR
    await page.reload({ waitUntil: 'networkidle' });
    await openCreateMovementForm(page);
    await addAssetInForm(page, activo.placa);
    const typeSelect = page.locator('app-movement-activo-section select').first();
    const optionValues = await typeSelect.locator('option').evaluateAll((opts) =>
      opts.map((o: any) => o.value).filter(Boolean)
    );
    expect(optionValues).toEqual(['RETORNO_PROVEEDOR']);

    await typeSelect.selectOption('RETORNO_PROVEEDOR');
    await fillActivoDestinationAndResponsible(page, world.bodegaA.nombre, world.respBodegaA.nombre, world.areaA.nombre);
    await page.locator('button:has-text("Registrar Movimiento")').click();
    await expect(page.locator('text=¡Traslado Registrado con Éxito!')).toBeVisible({ timeout: 10000 });

    const retCard = await findMovementCard(page, 'PENDING', activo.placa, 'Retorno de Proveedor');
    await dispatchMovementCardInUI(page, retCard, FIXTURE_PNG);
    const retTransit = await findMovementCard(page, 'PENDING', activo.placa, 'En Tránsito');
    await receiveMovementCardInUI(page, retTransit, world.respBodegaA.nombre, FIXTURE_JPG);

    assetApi = await api.get(`/activos/${activo.placa}`);
    expect(assetApi.data.estado).toBe('DISPONIBLE');
    expect(assetApi.data.locationId).toBe(world.bodegaA.id);

    guard.assertClean();
  });

  test('MOV-AI-07: TRASLADO_AREA individual nace EN_TRANSIT directo sin despacho', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page, true);
    const activo = await createActivoApi(api, {
      tipoActivoId: world.tipoSim.id,
      locationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      areaId: world.areaA.id,
    });

    await page.reload({ waitUntil: 'networkidle' });
    await openCreateMovementForm(page);
    await addAssetInForm(page, activo.placa);
    await page.locator('app-movement-activo-section select').first().selectOption('TRASLADO_AREA');
    await fillActivoDestinationAndResponsible(
      page,
      world.bodegaA.nombre,
      world.respBodegaAAreaB.nombre,
      world.areaB.nombre
    );

    await page.locator('button:has-text("Registrar Movimiento")').click();
    await expect(page.locator('text=¡Traslado Registrado con Éxito!')).toBeVisible({ timeout: 10000 });

    // Ya debe estar en Tránsito con Magic Link y sin botón Despachar
    const areaCard = await findMovementCard(page, 'PENDING', activo.placa, 'Traslado entre Áreas');
    await expect(areaCard).toContainText('En Tránsito');
    await expect(areaCard.locator('button:has-text("Despachar Traslado")')).toHaveCount(0);
    await expect(areaCard.locator('button:has-text("Copiar Link")')).toBeVisible();

    // Verificar en API que intentar despachar un TRASLADO_AREA falla
    const movsRes = await api.get<any[]>(`/movements?activoId=${activo.id}`);
    const areaMov = movsRes.data.find((m) => m.type === 'TRASLADO_AREA');
    expect(areaMov).toBeTruthy();
    const badDispatch = await api.patch(`/movements/${areaMov.id}/dispatch`, { evidenceUrl: 'https://test/g.png' });
    expect(badDispatch.ok).toBeFalsy();

    // Confirmar recepción
    await receiveMovementCardInUI(page, areaCard, world.respBodegaAAreaB.nombre, FIXTURE_JPG);

    const finalState = await api.get(`/activos/${activo.placa}`);
    expect(finalState.data.estado).toBe('OPERACION');
    expect(finalState.data.locationId).toBe(world.bodegaA.id);
    expect(finalState.data.areaId).toBe(world.areaB.id);
    expect(finalState.data.responsibleId).toBe(world.respBodegaAAreaB.id);

    guard.assertClean();
  });

  test('MOV-AI-08: BAJA_ACTIVO individual sin SIMs pasa inmediato a Histórico y estado BAJA', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page, false);
    const activo = await createActivoApi(api, {
      tipoActivoId: world.tipoNoSim.id,
      locationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      areaId: world.areaA.id,
    });

    await page.reload({ waitUntil: 'networkidle' });
    await openCreateMovementForm(page);
    await page.locator('app-movement-activo-section select').first().selectOption('BAJA_ACTIVO');
    await addAssetInForm(page, activo.placa);
    await fillActivoDestinationAndResponsible(page, world.bodegaB.nombre, world.respBodegaB.nombre);
    await page.locator('button:has-text("Registrar Movimiento")').click();
    await expect(page.locator('text=¡Traslado Registrado con Éxito!')).toBeVisible({ timeout: 10000 });

    const histCard = await findMovementCard(page, 'HISTORY', activo.placa, 'Baja de Activo');
    await expect(histCard).toContainText('Recibido');

    const finalState = await api.get(`/activos/${activo.placa}`);
    expect(finalState.data.estado).toBe('BAJA');

    guard.assertClean();
  });

  test('MOV-AI-09: HURTO_PERDIDA con SIM adherida da de BAJA al equipo y pasa SIM a POR_REPOSICION', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page, false);
    const activo = await createActivoApi(api, {
      tipoActivoId: world.tipoSim.id,
      locationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      areaId: world.areaA.id,
    });
    const sim = await createSimApi(api, { locationId: world.bodegaA.id, operador: 'CLARO' });

    // Asignar SIM al equipo vía movimiento atómico
    const assignRes = await api.post('/movements', {
      type: 'SIM_ASIGNACION',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      activoIds: [activo.id],
      simCardIds: [sim.id],
      simCardIdToAssign: sim.id,
    });
    expect(assignRes.ok).toBeTruthy();

    await page.reload({ waitUntil: 'networkidle' });
    await openCreateMovementForm(page);
    await page.locator('app-movement-activo-section select').first().selectOption('HURTO_PERDIDA');
    await addAssetInForm(page, activo.placa);

    await expect(page.locator('text=Reporte Oficial de Hurto / Pérdida de Activo')).toBeVisible();
    // Sin soporte policial el botón debe estar deshabilitado
    await expect(page.locator('button:has-text("Registrar Movimiento")')).toBeDisabled();

    await uploadInitialSupportInForm(page, FIXTURE_PDF);
    await expect(page.locator('button:has-text("Registrar Movimiento")')).toBeEnabled();
    await page.locator('button:has-text("Registrar Movimiento")').click();
    await expect(page.locator('text=¡Traslado Registrado con Éxito!')).toBeVisible({ timeout: 10000 });

    const histCard = await findMovementCard(page, 'HISTORY', activo.placa, 'Hurto / Pérdida');
    await expect(histCard).toContainText('POR_REPOSICION');

    const assetFinal = await api.get(`/activos/${activo.placa}`);
    expect(assetFinal.data.estado).toBe('BAJA');

    const simFinal = await api.get(`/sim-cards/${sim.id}`);
    expect(simFinal.data.estado).toBe('POR_REPOSICION');
    expect(simFinal.data.activoId).toBeFalsy();
    expect(simFinal.data.locationId).toBe(world.bodegaA.id);

    // Verificar banner de alerta visible en /sim-cards
    await page.goto('/sim-cards');
    await expect(page.locator('text=vinculadas a equipos reportados por Hurto / Pérdida')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('body')).toContainText(sim.numero);

    guard.assertClean();
  });
});

