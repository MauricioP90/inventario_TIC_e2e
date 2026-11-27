import { test, expect } from '@playwright/test';
import {
  openCreateMovementForm,
  loginAndCaptureApi,
  attachZeroToleranceGuard,
  ensureE2EWorld,
  createActivoApi,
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

test.describe('Activos — Movimientos Grupales / En Lote y Validación de Límites', () => {
  let api: ApiClient;
  let world: E2EWorld;

  test.beforeEach(async ({ page }) => {
    api = await loginAndCaptureApi(page, '/movements');
    world = await ensureE2EWorld(api);
  });

  test('MOV-AG-01: TRASLADO_REGIONAL grupal de 3 activos con ciclo completo ACID', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page, false);
    const a1 = await createActivoApi(api, { tipoActivoId: world.tipoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });
    const a2 = await createActivoApi(api, { tipoActivoId: world.tipoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });
    const a3 = await createActivoApi(api, { tipoActivoId: world.tipoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });

    await page.reload({ waitUntil: 'networkidle' });
    await openCreateMovementForm(page);
    await page.locator('app-movement-activo-section select').first().selectOption('TRASLADO_REGIONAL');
    await addAssetInForm(page, a1.placa);
    await addAssetInForm(page, a2.placa);
    await addAssetInForm(page, a3.placa);

    await expect(page.locator('app-movement-activo-section')).toContainText('3 / 10 equipos');
    await fillActivoDestinationAndResponsible(page, world.bodegaB.nombre, world.respBodegaB.nombre);
    await uploadInitialSupportInForm(page, FIXTURE_PDF);
    await page.locator('button:has-text("Registrar Movimiento")').click();
    await expect(page.locator('text=¡Traslado Registrado con Éxito!')).toBeVisible({ timeout: 10000 });

    const card = await findMovementCard(page, 'PENDING', a1.placa, '3 equipos');
    await dispatchMovementCardInUI(page, card, FIXTURE_PNG);

    for (const a of [a1, a2, a3]) {
      const st = await api.get(`/activos/${a.placa}`);
      expect(st.data.estado).toBe('EN_TRANSITO');
    }

    const transitCard = await findMovementCard(page, 'PENDING', a1.placa, 'En Tránsito');
    await receiveMovementCardInUI(page, transitCard, world.respBodegaB.nombre, FIXTURE_JPG);

    for (const a of [a1, a2, a3]) {
      const st = await api.get(`/activos/${a.placa}`);
      expect(st.data.estado).toBe('OPERACION');
      expect(st.data.locationId).toBe(world.bodegaB.id);
      expect(st.data.responsibleId).toBe(world.respBodegaB.id);
    }

    guard.assertClean();
  });

  test('MOV-AG-02: ASIGNACION_OFICINA grupal de 2 activos', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page, false);
    const a1 = await createActivoApi(api, { tipoActivoId: world.tipoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });
    const a2 = await createActivoApi(api, { tipoActivoId: world.tipoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });

    await page.reload({ waitUntil: 'networkidle' });
    await openCreateMovementForm(page);
    await page.locator('app-movement-activo-section select').first().selectOption('ASIGNACION_OFICINA');
    await addAssetInForm(page, a1.placa);
    await addAssetInForm(page, a2.placa);
    await fillActivoDestinationAndResponsible(page, world.oficinaC.nombre, world.respOficinaC.nombre);
    await page.locator('button:has-text("Registrar Movimiento")').click();
    await expect(page.locator('text=¡Traslado Registrado con Éxito!')).toBeVisible({ timeout: 10000 });

    const card = await findMovementCard(page, 'PENDING', a1.placa, '2 equipos');
    await dispatchMovementCardInUI(page, card, FIXTURE_PNG);
    const transit = await findMovementCard(page, 'PENDING', a1.placa, 'En Tránsito');
    await receiveMovementCardInUI(page, transit, world.respOficinaC.nombre, FIXTURE_JPG);

    for (const a of [a1, a2]) {
      const st = await api.get(`/activos/${a.placa}`);
      expect(st.data.estado).toBe('OPERACION');
      expect(st.data.locationId).toBe(world.oficinaC.id);
    }

    guard.assertClean();
  });

  test('MOV-AG-03: SALIDA_PRESTAMO y retorno RETORNO_SOPORTE grupal de 2 activos', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page, false);
    const a1 = await createActivoApi(api, { tipoActivoId: world.tipoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });
    const a2 = await createActivoApi(api, { tipoActivoId: world.tipoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });

    await page.reload({ waitUntil: 'networkidle' });
    await openCreateMovementForm(page);
    await page.locator('app-movement-activo-section select').first().selectOption('SALIDA_PRESTAMO');
    await addAssetInForm(page, a1.placa);
    await addAssetInForm(page, a2.placa);
    await fillActivoDestinationAndResponsible(page, world.oficinaC.nombre, world.respOficinaC.nombre);
    await page.locator('button:has-text("Registrar Movimiento")').click();
    await expect(page.locator('text=¡Traslado Registrado con Éxito!')).toBeVisible({ timeout: 10000 });

    const outCard = await findMovementCard(page, 'PENDING', a1.placa, '2 equipos');
    await dispatchMovementCardInUI(page, outCard, FIXTURE_PNG);
    const outTransit = await findMovementCard(page, 'PENDING', a1.placa, 'En Tránsito');
    await receiveMovementCardInUI(page, outTransit, world.respOficinaC.nombre, FIXTURE_JPG);

    // Retorno en lote
    await page.reload({ waitUntil: 'networkidle' });
    await openCreateMovementForm(page);
    await page.locator('app-movement-activo-section select').first().selectOption('RETORNO_SOPORTE');
    await addAssetInForm(page, a1.placa);
    await addAssetInForm(page, a2.placa);
    await fillActivoDestinationAndResponsible(page, world.bodegaA.nombre, world.respBodegaA.nombre, world.areaA.nombre);
    await page.locator('button:has-text("Registrar Movimiento")').click();
    await expect(page.locator('text=¡Traslado Registrado con Éxito!')).toBeVisible({ timeout: 10000 });

    const inCard = await findMovementCard(page, 'PENDING', a1.placa, 'Retorno de Préstamo');
    await dispatchMovementCardInUI(page, inCard, FIXTURE_PNG);
    const inTransit = await findMovementCard(page, 'PENDING', a1.placa, 'En Tránsito');
    await receiveMovementCardInUI(page, inTransit, world.respBodegaA.nombre, FIXTURE_JPG);

    for (const a of [a1, a2]) {
      const st = await api.get(`/activos/${a.placa}`);
      expect(st.data.estado).toBe('DISPONIBLE');
      expect(st.data.locationId).toBe(world.bodegaA.id);
    }

    guard.assertClean();
  });

  test('MOV-AG-04: ENVIO_PROVEEDOR y vuelta RETORNO_PROVEEDOR grupal de 2 activos', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page, false);
    const a1 = await createActivoApi(api, { tipoActivoId: world.tipoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });
    const a2 = await createActivoApi(api, { tipoActivoId: world.tipoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });

    await page.reload({ waitUntil: 'networkidle' });
    await openCreateMovementForm(page);
    await addAssetInForm(page, a1.placa);
    await addAssetInForm(page, a2.placa);
    await page.locator('app-movement-activo-section select').first().selectOption('ENVIO_PROVEEDOR');
    await fillActivoDestinationAndResponsible(page, world.proveedorD.nombre, world.respProveedorD.nombre);
    await page.locator('button:has-text("Registrar Movimiento")').click();
    await expect(page.locator('text=¡Traslado Registrado con Éxito!')).toBeVisible({ timeout: 10000 });

    const card = await findMovementCard(page, 'PENDING', a1.placa, 'Envío a Proveedor');
    await card.locator('button:has-text("Formato")').click();
    const docModal = page.locator('app-movement-document-modal');
    await expect(docModal).toContainText(a1.placa);
    await expect(docModal).toContainText(a2.placa);
    await docModal.locator('button[title="Cerrar ventana"]').click();

    await dispatchMovementCardInUI(page, card, FIXTURE_PNG);
    const transit = await findMovementCard(page, 'PENDING', a1.placa, 'En Tránsito');
    await receiveMovementCardInUI(page, transit, world.respProveedorD.nombre, FIXTURE_JPG);

    for (const a of [a1, a2]) {
      const st = await api.get(`/activos/${a.placa}`);
      expect(st.data.estado).toBe('MANTENIMIENTO');
    }

    // Retorno grupal
    await page.reload({ waitUntil: 'networkidle' });
    await openCreateMovementForm(page);
    await addAssetInForm(page, a1.placa);
    await addAssetInForm(page, a2.placa);
    await page.locator('app-movement-activo-section select').first().selectOption('RETORNO_PROVEEDOR');
    await fillActivoDestinationAndResponsible(page, world.bodegaA.nombre, world.respBodegaA.nombre, world.areaA.nombre);
    await page.locator('button:has-text("Registrar Movimiento")').click();
    await expect(page.locator('text=¡Traslado Registrado con Éxito!')).toBeVisible({ timeout: 10000 });

    const retCard = await findMovementCard(page, 'PENDING', a1.placa, 'Retorno de Proveedor');
    await dispatchMovementCardInUI(page, retCard, FIXTURE_PNG);
    const retTransit = await findMovementCard(page, 'PENDING', a1.placa, 'En Tránsito');
    await receiveMovementCardInUI(page, retTransit, world.respBodegaA.nombre, FIXTURE_JPG);

    for (const a of [a1, a2]) {
      const st = await api.get(`/activos/${a.placa}`);
      expect(st.data.estado).toBe('DISPONIBLE');
      expect(st.data.locationId).toBe(world.bodegaA.id);
    }

    guard.assertClean();
  });

  test('MOV-AG-05 y MOV-AG-06: TRASLADO_AREA grupal (2 equipos) y BAJA_ACTIVO grupal (2 equipos)', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page, false);
    const a1 = await createActivoApi(api, { tipoActivoId: world.tipoNoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });
    const a2 = await createActivoApi(api, { tipoActivoId: world.tipoNoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });

    // TRASLADO_AREA grupal
    await page.reload({ waitUntil: 'networkidle' });
    await openCreateMovementForm(page);
    await addAssetInForm(page, a1.placa);
    await addAssetInForm(page, a2.placa);
    await page.locator('app-movement-activo-section select').first().selectOption('TRASLADO_AREA');
    await fillActivoDestinationAndResponsible(page, world.bodegaA.nombre, world.respBodegaAAreaB.nombre, world.areaB.nombre);
    await page.locator('button:has-text("Registrar Movimiento")').click();
    await expect(page.locator('text=¡Traslado Registrado con Éxito!')).toBeVisible({ timeout: 10000 });

    const areaCard = await findMovementCard(page, 'PENDING', a1.placa, '2 equipos');
    await receiveMovementCardInUI(page, areaCard, world.respBodegaAAreaB.nombre, FIXTURE_JPG);

    for (const a of [a1, a2]) {
      const st = await api.get(`/activos/${a.placa}`);
      expect(st.data.areaId).toBe(world.areaB.id);
      expect(st.data.estado).toBe('OPERACION');
    }

    // BAJA_ACTIVO grupal
    await page.reload({ waitUntil: 'networkidle' });
    await openCreateMovementForm(page);
    await addAssetInForm(page, a1.placa);
    await addAssetInForm(page, a2.placa);
    await page.locator('app-movement-activo-section select').first().selectOption('BAJA_ACTIVO');
    await fillActivoDestinationAndResponsible(page, world.bodegaB.nombre, world.respBodegaB.nombre);
    await page.locator('button:has-text("Registrar Movimiento")').click();
    await expect(page.locator('text=¡Traslado Registrado con Éxito!')).toBeVisible({ timeout: 10000 });

    const bajaCard = await findMovementCard(page, 'HISTORY', a1.placa, 'Baja de Activo');
    await expect(bajaCard).toContainText('2 equipos');
    for (const a of [a1, a2]) {
      const st = await api.get(`/activos/${a.placa}`);
      expect(st.data.estado).toBe('BAJA');
    }

    guard.assertClean();
  });

  test('MOV-AG-07: Límite exacto de 10 equipos en GF-FO-29 y bloqueo estricto del 11.º en UI y API', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page, true);
    const activos11 = [];
    for (let i = 0; i < 11; i++) {
      activos11.push(
        await createActivoApi(api, {
          tipoActivoId: world.tipoSim.id,
          locationId: world.bodegaA.id,
          responsibleId: world.respBodegaA.id,
          areaId: world.areaA.id,
        })
      );
    }

    // Validar rechazo backend para 11 activos
    const bad11Res = await api.post('/movements', {
      type: 'TRASLADO_REGIONAL',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaB.id,
      responsibleId: world.respBodegaB.id,
      activoIds: activos11.map((a) => a.id),
    });
    expect(bad11Res.ok).toBeFalsy();

    // En UI agregar 10 e intentar agregar el 11.º
    await page.reload({ waitUntil: 'networkidle' });
    await openCreateMovementForm(page);
    await page.locator('app-movement-activo-section select').first().selectOption('TRASLADO_REGIONAL');
    for (let i = 0; i < 10; i++) {
      await addAssetInForm(page, activos11[i].placa);
    }
    await expect(page.locator('app-movement-activo-section')).toContainText('10 / 10 equipos');
    await expect(page.locator('app-movement-activo-section')).toContainText('Límite alcanzado');

    let alertMessage = '';
    page.once('dialog', async (d) => {
      alertMessage = d.message();
      await d.accept();
    });
    await addAssetInForm(page, activos11[10].placa);
    expect(alertMessage).toContain('Límite estricto');

    await fillActivoDestinationAndResponsible(page, world.bodegaB.nombre, world.respBodegaB.nombre);
    await page.locator('button:has-text("Registrar Movimiento")').click();
    await expect(page.locator('text=¡Traslado Registrado con Éxito!')).toBeVisible({ timeout: 10000 });

    const card10 = await findMovementCard(page, 'PENDING', activos11[0].placa, '10 equipos');
    await card10.locator('button:has-text("Formato")').click();
    const docModal = page.locator('app-movement-document-modal');
    await expect(docModal).toContainText('INFORMACIÓN DEL ACTIVO (Total: 10)');
    await docModal.locator('button[title="Cerrar ventana"]').click();

    // Limpiar dejando cancelado para no dejar ruido
    await card10.locator('button:has-text("Anular")').click();
    const cancelModal = page.locator('app-movement-cancel-modal');
    await cancelModal.locator('textarea').fill('Limpieza lote de prueba 10 equipos');
    await cancelModal.locator('button:has-text("Confirmar Anulación")').click();

    guard.assertClean();
  });

  test('MOV-AG-08, MOV-AG-09 y MOV-AG-10: Edición de lista, recorte automático HURTO_PERDIDA y rechazo sedes mixtas', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page, true);
    const aA1 = await createActivoApi(api, { tipoActivoId: world.tipoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });
    const aA2 = await createActivoApi(api, { tipoActivoId: world.tipoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });
    const aA3 = await createActivoApi(api, { tipoActivoId: world.tipoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });
    const aB1 = await createActivoApi(api, { tipoActivoId: world.tipoSim.id, locationId: world.bodegaB.id, responsibleId: world.respBodegaB.id, areaId: world.areaA.id });

    await page.reload({ waitUntil: 'networkidle' });
    await openCreateMovementForm(page);
    const section = page.locator('app-movement-activo-section');

    // MOV-AG-10: Intentar mezclar sede A y sede B en UI
    await addAssetInForm(page, aA1.placa);
    let mixedAlert = '';
    page.once('dialog', async (d) => {
      mixedAlert = d.message();
      await d.accept();
    });
    await addAssetInForm(page, aB1.placa);
    expect(mixedAlert).toContain('misma sede de origen');

    // Validar rechazo de sedes mixtas también vía API
    const badMixedApi = await api.post('/movements', {
      type: 'TRASLADO_REGIONAL',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.oficinaC.id,
      responsibleId: world.respOficinaC.id,
      activoIds: [aA1.id, aB1.id],
    });
    expect(badMixedApi.ok).toBeFalsy();

    // MOV-AG-08: Agregar 3, quitar #2, limpiar lista
    await addAssetInForm(page, aA2.placa);
    await addAssetInForm(page, aA3.placa);
    await expect(section).toContainText('3 / 10 equipos');
    await section.locator('button[title="Quitar equipo de la relación"]').nth(1).click();
    await expect(section).toContainText('2 / 10 equipos');
    await section.locator('button:has-text("Limpiar lista")').click();
    await expect(section).not.toContainText('Sede de Origen común');

    // MOV-AG-09: Agregar 2 y cambiar a HURTO_PERDIDA recorta a 1 equipo + API rechaza 2
    await addAssetInForm(page, aA1.placa);
    await addAssetInForm(page, aA2.placa);
    let trimAlert = '';
    page.once('dialog', async (d) => {
      trimAlert = d.message();
      await d.accept();
    });
    await section.locator('select').first().selectOption('HURTO_PERDIDA');
    expect(trimAlert).toContain('primer equipo');
    await expect(section).toContainText('1 / 1 equipo');

    const badHurtoApi = await api.post('/movements', {
      type: 'HURTO_PERDIDA',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      activoIds: [aA1.id, aA2.id],
      documentUrl: 'https://test/denuncio.pdf',
    });
    expect(badHurtoApi.ok).toBeFalsy();

    guard.assertClean();
  });
});

