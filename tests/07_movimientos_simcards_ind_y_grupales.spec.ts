import { test, expect, Page } from '@playwright/test';
import {
  openCreateMovementForm,
  loginAndCaptureApi,
  attachZeroToleranceGuard,
  ensureE2EWorld,
  createActivoApi,
  createSimApi,
  addAssetInForm,
  fillActivoDestinationAndResponsible,
  findMovementCard,
  dispatchMovementCardInUI,
  receiveMovementCardInUI,
  FIXTURE_PNG,
  FIXTURE_JPG,
  E2EWorld,
  ApiClient,
} from '../helpers/movements-e2e.helper';

async function switchToSimTab(page: Page, simType: string) {
  await openCreateMovementForm(page);
  await page.locator('button:has-text("Operaciones de SIM")').click();
  await page.waitForTimeout(250);
  await page.locator('app-movement-sim-section select').first().selectOption(simType);
  await page.waitForTimeout(250);
}

async function addSimInTransferUI(page: Page, numero: string) {
  const section = page.locator('app-movement-sim-section');
  const input = section.locator('input[placeholder*="ICCID, Número o Operador"]').first();
  await input.click();
  await input.fill(numero);
  const option = section.locator('.cursor-pointer').filter({ hasText: numero }).first();
  await expect(option).toBeVisible({ timeout: 8000 });
  await option.click();
}

async function fillSimTransferDestAndResp(page: Page, destNombre: string, respNombre: string) {
  const section = page.locator('app-movement-sim-section');
  const destInput = section.locator('input[placeholder*="Sede Destino"]').first();
  await destInput.click();
  await destInput.fill(destNombre);
  const destOption = section.locator('.cursor-pointer').filter({ hasText: destNombre }).first();
  await expect(destOption).toBeVisible({ timeout: 8000 });
  await destOption.click();
  await page.waitForTimeout(300);

  const areaSelect = section.locator('label:has-text("Área Destino") + select:not([disabled])').first();
  if (await areaSelect.isVisible().catch(() => false)) {
    const opts = await areaSelect.locator('option').allInnerTexts();
    if (opts.length > 1) await areaSelect.selectOption({ index: 1 });
  }

  const respSelect = section.locator('label:has-text("Responsable Receptor")').locator('..').locator('select').first();
  const opts = await respSelect.locator('option').all();
  for (const opt of opts) {
    if ((await opt.innerText()).includes(respNombre)) {
      const val = await opt.getAttribute('value');
      if (val) {
        await respSelect.selectOption(val);
        break;
      }
    }
  }
}

async function selectDeviceInSimSection(page: Page, placa: string) {
  const section = page.locator('app-movement-sim-section');
  const input = section.locator('input[placeholder*="Buscar Celular por Placa"]').first();
  await input.click();
  await input.fill(placa);
  const option = section.locator('.cursor-pointer').filter({ hasText: placa }).first();
  await expect(option).toBeVisible({ timeout: 8000 });
  await option.click();
  await page.waitForTimeout(300);
}

test.describe('SIM Cards — Movimientos Individuales, Grupales y Partícula-Molécula', () => {
  let api: ApiClient;
  let world: E2EWorld;

  test.beforeEach(async ({ page }) => {
    api = await loginAndCaptureApi(page, '/movements');
    world = await ensureE2EWorld(api);
  });

  test('MOV-SIM-01 y MOV-SIM-02: SIM_TRASLADO individual y grupal (lote 3 SIMs en UI + bloqueo sedes mixtas)', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page, true);
    const simInd = await createSimApi(api, { locationId: world.bodegaA.id, operador: 'MOVISTAR' });
    const simG1 = await createSimApi(api, { locationId: world.bodegaA.id, operador: 'CLARO' });
    const simG2 = await createSimApi(api, { locationId: world.bodegaA.id, operador: 'TIGO' });
    const simG3 = await createSimApi(api, { locationId: world.bodegaA.id, operador: 'WOM' });
    const simOtherLoc = await createSimApi(api, { locationId: world.bodegaB.id, operador: 'CLARO' });

    // 1. SIM_TRASLADO Individual
    await page.reload({ waitUntil: 'networkidle' });
    await openCreateMovementForm(page);
    await switchToSimTab(page, 'SIM_TRASLADO');
    await addSimInTransferUI(page, simInd.numero);
    await expect(page.locator('app-movement-sim-section')).toContainText('1 SIM seleccionada');
    await fillSimTransferDestAndResp(page, world.bodegaB.nombre, world.respBodegaB.nombre);
    await page.locator('button:has-text("Registrar Operación de SIM")').click();
    await expect(page.locator('text=¡Traslado Registrado con Éxito!')).toBeVisible({ timeout: 10000 });

    const indCard = await findMovementCard(page, 'PENDING', simInd.numero, '1 chips');
    await dispatchMovementCardInUI(page, indCard, FIXTURE_PNG);
    const indTransit = await findMovementCard(page, 'PENDING', simInd.numero, 'En Tránsito');
    await receiveMovementCardInUI(page, indTransit, world.respBodegaB.nombre, FIXTURE_JPG);

    const simIndFinal = await api.get(`/sim-cards/${simInd.id}`);
    expect(simIndFinal.data.locationId).toBe(world.bodegaB.id);
    expect(simIndFinal.data.estado).toBe('BODEGA');

    // 2. SIM_TRASLADO Grupal (3 SIMs en UI + rechazo de sede mixta)
    await page.reload({ waitUntil: 'networkidle' });
    await openCreateMovementForm(page);
    await switchToSimTab(page, 'SIM_TRASLADO');
    await addSimInTransferUI(page, simG1.numero);
    await addSimInTransferUI(page, simG2.numero);
    await addSimInTransferUI(page, simG3.numero);
    await expect(page.locator('app-movement-sim-section')).toContainText('3 SIMs seleccionadas');

    // Intentar agregar SIM de otra sede -> alerta UI
    let mixedSimAlert = '';
    page.once('dialog', async (d) => {
      mixedSimAlert = d.message();
      await d.accept();
    });
    await addSimInTransferUI(page, simOtherLoc.numero);
    expect(mixedSimAlert).toContain('misma sede de origen');

    await fillSimTransferDestAndResp(page, world.oficinaC.nombre, world.respOficinaC.nombre);
    await page.locator('button:has-text("Registrar Operación de SIM")').click();
    await expect(page.locator('text=¡Traslado Registrado con Éxito!')).toBeVisible({ timeout: 10000 });

    const batchCard = await findMovementCard(page, 'PENDING', simG1.numero, '3 chips');

    // Verificar Formato Oficial lista las 3 SIMs
    await batchCard.locator('button:has-text("Formato")').click();
    const docModal = page.locator('app-movement-document-modal');
    await expect(docModal).toContainText(simG1.numero);
    await expect(docModal).toContainText(simG2.numero);
    await expect(docModal).toContainText(simG3.numero);
    await docModal.locator('button[title="Cerrar ventana"]').click();

    await dispatchMovementCardInUI(page, batchCard, FIXTURE_PNG);

    // Verificar SIM ocupada no puede trasladarse nuevamente vía API
    const busyAttempt = await api.post('/movements', {
      type: 'SIM_TRASLADO',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaB.id,
      responsibleId: world.respBodegaB.id,
      activoIds: [],
      simCardIds: [simG1.id],
    });
    expect(busyAttempt.ok).toBeFalsy();

    const batchTransit = await findMovementCard(page, 'PENDING', simG1.numero, 'En Tránsito');
    await receiveMovementCardInUI(page, batchTransit, world.respOficinaC.nombre, FIXTURE_JPG);

    for (const s of [simG1, simG2, simG3]) {
      const sApi = await api.get(`/sim-cards/${s.id}`);
      expect(sApi.data.locationId).toBe(world.oficinaC.id);
      expect(sApi.data.estado).toBe('BODEGA');
    }

    guard.assertClean();
  });

  test('MOV-SIM-03, MOV-SIM-05, MOV-SIM-06 y MOV-SIM-07: Asignación (2 slots + bloqueo 3.ª), Cambio, Retiro Individual y Retiro Total mixto', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page, true);
    const activo = await createActivoApi(api, {
      tipoActivoId: world.tipoSim.id,
      locationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      areaId: world.areaA.id,
    });
    const s1 = await createSimApi(api, { locationId: world.bodegaA.id, operador: 'CLARO' });
    const s2 = await createSimApi(api, { locationId: world.bodegaA.id, operador: 'MOVISTAR' });
    const s3 = await createSimApi(api, { locationId: world.bodegaA.id, operador: 'TIGO' });

    // Slot 1: Asignar s1
    await page.reload({ waitUntil: 'networkidle' });
    await openCreateMovementForm(page);
    await switchToSimTab(page, 'SIM_ASIGNACION');
    await selectDeviceInSimSection(page, activo.placa);
    const simSearch = page.locator('app-movement-sim-section input[placeholder*="Escriba número o ICCID"]');
    await simSearch.click();
    await simSearch.fill(s1.numero);
    await page.locator('app-movement-sim-section .cursor-pointer').filter({ hasText: s1.numero }).first().click();
    await page.locator('button:has-text("Registrar Operación de SIM")').click();
    await page.waitForTimeout(1000);

    // Slot 2: Asignar s2
    await page.reload({ waitUntil: 'networkidle' });
    await openCreateMovementForm(page);
    await switchToSimTab(page, 'SIM_ASIGNACION');
    await selectDeviceInSimSection(page, activo.placa);
    await simSearch.click();
    await simSearch.fill(s2.numero);
    await page.locator('app-movement-sim-section .cursor-pointer').filter({ hasText: s2.numero }).first().click();
    await page.locator('button:has-text("Registrar Operación de SIM")').click();
    await page.waitForTimeout(1000);

    // Slot 3: Intentar asignar s3 debe mostrar BLOQUEADO en UI y rechazar en API
    await page.reload({ waitUntil: 'networkidle' });
    await openCreateMovementForm(page);
    await switchToSimTab(page, 'SIM_ASIGNACION');
    await selectDeviceInSimSection(page, activo.placa);
    await expect(page.locator('app-movement-sim-section')).toContainText('BLOQUEADO: Este equipo ya tiene 2 SIMs asignadas');
    await expect(page.locator('button:has-text("Registrar Operación de SIM")')).toBeDisabled();

    const thirdAttempt = await api.post('/movements', {
      type: 'SIM_ASIGNACION',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      activoIds: [activo.id],
      simCardIdToAssign: s3.id,
    });
    expect(thirdAttempt.ok).toBeFalsy();

    // SIM_CAMBIO: reemplazar s1 por s3
    await switchToSimTab(page, 'SIM_CAMBIO');
    await selectDeviceInSimSection(page, activo.placa);
    await page.locator('app-movement-sim-section label').filter({ hasText: s1.numero }).locator('input[type="radio"]').click();
    await simSearch.click();
    await simSearch.fill(s3.numero);
    await page.locator('app-movement-sim-section .cursor-pointer').filter({ hasText: s3.numero }).first().click();
    await page.locator('button:has-text("Registrar Operación de SIM")').click();
    await page.waitForTimeout(1000);

    const s1AfterSwap = await api.get(`/sim-cards/${s1.id}`);
    const s3AfterSwap = await api.get(`/sim-cards/${s3.id}`);
    expect(s1AfterSwap.data.estado).toBe('BODEGA');
    expect(s1AfterSwap.data.activoId).toBeFalsy();
    expect(s1AfterSwap.data.locationId).toBe(world.bodegaA.id);
    expect(s3AfterSwap.data.estado).toBe('ASIGNADA');
    expect(s3AfterSwap.data.activoId).toBe(activo.id);

    // SIM_RETIRO_TOTAL con estados mixtos (s2 -> BODEGA, s3 -> BAJA)
    await page.reload({ waitUntil: 'networkidle' });
    await openCreateMovementForm(page);
    await switchToSimTab(page, 'SIM_RETIRO_TOTAL');
    await selectDeviceInSimSection(page, activo.placa);

    const s2Row = page.locator('app-movement-sim-section .p-4').filter({ hasText: s2.numero });
    await s2Row.locator('select').selectOption('BODEGA');
    const s3Row = page.locator('app-movement-sim-section .p-4').filter({ hasText: s3.numero });
    await s3Row.locator('select').selectOption('BAJA');
    await page.locator('button:has-text("Registrar Operación de SIM")').click();
    await page.waitForTimeout(1000);

    const s2Final = await api.get(`/sim-cards/${s2.id}`);
    const s3Final = await api.get(`/sim-cards/${s3.id}`);
    expect(s2Final.data.estado).toBe('BODEGA');
    expect(s2Final.data.locationId).toBe(world.bodegaA.id);
    expect(s3Final.data.estado).toBe('BAJA');
    expect(s3Final.data.activoId).toBeFalsy();

    // Re-asignar s1 y probar SIM_RETIRO individual hacia BAJA
    await page.reload({ waitUntil: 'networkidle' });
    await openCreateMovementForm(page);
    await switchToSimTab(page, 'SIM_ASIGNACION');
    await selectDeviceInSimSection(page, activo.placa);
    await simSearch.click();
    await simSearch.fill(s1.numero);
    await page.locator('app-movement-sim-section .cursor-pointer').filter({ hasText: s1.numero }).first().click();
    await page.locator('button:has-text("Registrar Operación de SIM")').click();
    await page.waitForTimeout(1000);

    await page.reload({ waitUntil: 'networkidle' });
    await openCreateMovementForm(page);
    await switchToSimTab(page, 'SIM_RETIRO');
    await selectDeviceInSimSection(page, activo.placa);
    const removeSimSelect = page.locator('app-movement-sim-section label:has-text("Seleccionar SIM a Retirar")').locator('..').locator('select');
    await removeSimSelect.selectOption({ index: 1 });
    const removeStateSelect = page.locator('app-movement-sim-section label:has-text("Nuevo Estado de la SIM")').locator('..').locator('select');
    await removeStateSelect.selectOption('BAJA');
    await page.locator('button:has-text("Registrar Operación de SIM")').click();
    await page.waitForTimeout(1000);

    const s1Final = await api.get(`/sim-cards/${s1.id}`);
    expect(s1Final.data.estado).toBe('BAJA');

    guard.assertClean();
  });

  test('MOV-SIM-04 y MOV-SIM-08: Atajo de traslado sin stock en sede y restricciones en MANTENIMIENTO', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page, true);
    // Sede dedicada sin stock propio en Bodega para probar atajo
    const emptyCode = `E2E-EMPTY-${Date.now().toString().slice(-4)}`;
    await api.post('/locations', {
      code: emptyCode,
      nombre: `E2E Sede Sin SIM ${emptyCode}`,
      ciudad: 'Bogotá D.C.',
      tipo: 'PUNTO_TI',
      estado: 'ACTIVO',
      responsibleIds: [world.respBodegaB.id],
      areaIds: [world.areaA.id],
    });
    const locs = (await api.get<any[]>('/locations')).data;
    const emptyLoc = locs.find((l) => l.code === emptyCode);
    await api.put(`/responsibles/${world.respBodegaB.id}`, {
      locationIds: Array.from(new Set([...(world.respBodegaB as any).locationIds || [], world.bodegaB.id, emptyLoc.id])),
    });

    const activoEmpty = await createActivoApi(api, {
      tipoActivoId: world.tipoSim.id,
      locationId: emptyLoc.id,
      responsibleId: world.respBodegaB.id,
      areaId: world.areaA.id,
    });
    // Garantizar que haya al menos 1 SIM en Bodega A para que aparezca el atajo
    await createSimApi(api, { locationId: world.bodegaA.id, operador: 'CLARO' });

    await page.reload({ waitUntil: 'networkidle' });
    await openCreateMovementForm(page);
    await switchToSimTab(page, 'SIM_ASIGNACION');
    await selectDeviceInSimSection(page, activoEmpty.placa);

    const shortcutBtn = page.locator('button:has-text("Solicitar traslado de SIM a esta sede")');
    await expect(shortcutBtn).toBeVisible({ timeout: 8000 });
    await shortcutBtn.click();

    await expect(page.locator('app-movement-sim-section select').first()).toHaveValue('SIM_TRASLADO');
    const destVal = await page.locator('app-movement-sim-section input[placeholder*="Sede Destino"]').inputValue();
    expect(destVal).toContain(emptyLoc.nombre);

    // Restricciones en MANTENIMIENTO (MOV-SIM-08)
    const activoMnt = await createActivoApi(api, {
      tipoActivoId: world.tipoSim.id,
      locationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      areaId: world.areaA.id,
    });
    const simMnt = await createSimApi(api, { locationId: world.bodegaA.id, operador: 'MOVISTAR' });
    await api.post('/movements', {
      type: 'SIM_ASIGNACION',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      activoIds: [activoMnt.id],
      simCardIdToAssign: simMnt.id,
    });
    await api.put(`/activos/${activoMnt.placa}`, { estado: 'MANTENIMIENTO' });

    const blockAssign = await api.post('/movements', {
      type: 'SIM_ASIGNACION',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      activoIds: [activoMnt.id],
      simCardIdToAssign: simMnt.id,
    });
    expect(blockAssign.ok).toBeFalsy();

    // Sí debe permitir retirar la SIM durante MANTENIMIENTO
    const allowRetiro = await api.post('/movements', {
      type: 'SIM_RETIRO',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      activoIds: [activoMnt.id],
      simCardIdToRemove: simMnt.id,
      removedSimNewState: 'BODEGA',
    });
    expect(allowRetiro.ok).toBeTruthy();

    guard.assertClean();
  });

  test('MOV-SIM-09 y MOV-SIM-10: Partícula-Molécula al trasladar equipo con SIMs, elegibilidad admiteSim y blindaje CRUD', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page, true);
    const activoConSim = await createActivoApi(api, {
      tipoActivoId: world.tipoSim.id,
      locationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      areaId: world.areaA.id,
    });
    const activoNoSim = await createActivoApi(api, {
      tipoActivoId: world.tipoNoSim.id,
      locationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      areaId: world.areaA.id,
    });
    const simAdherida = await createSimApi(api, { locationId: world.bodegaA.id, operador: 'TIGO' });
    const simBodega = await createSimApi(api, { locationId: world.bodegaA.id, operador: 'WOM' });

    // Asignar simAdherida al activoConSim
    await api.post('/movements', {
      type: 'SIM_ASIGNACION',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      activoIds: [activoConSim.id],
      simCardIdToAssign: simAdherida.id,
    });

    // Trasladar activoConSim de Bodega A -> Bodega B y verificar Partícula-Molécula
    await page.reload({ waitUntil: 'networkidle' });
    await openCreateMovementForm(page);
    await page.locator('app-movement-activo-section select').first().selectOption('TRASLADO_REGIONAL');
    await addAssetInForm(page, activoConSim.placa);
    await expect(page.locator('app-movement-activo-section')).toContainText('1 SIM');
    await fillActivoDestinationAndResponsible(page, world.bodegaB.nombre, world.respBodegaB.nombre);
    await page.locator('button:has-text("Registrar Movimiento")').click();
    await expect(page.locator('text=¡Traslado Registrado con Éxito!')).toBeVisible({ timeout: 10000 });

    const card = await findMovementCard(page, 'PENDING', activoConSim.placa, 'Traslado entre Sedes');
    await dispatchMovementCardInUI(page, card, FIXTURE_PNG);
    const transit = await findMovementCard(page, 'PENDING', activoConSim.placa, 'En Tránsito');
    await receiveMovementCardInUI(page, transit, world.respBodegaB.nombre, FIXTURE_JPG);

    const simAfterMove = await api.get(`/sim-cards/${simAdherida.id}`);
    expect(simAfterMove.data.locationId).toBe(world.bodegaB.id);
    expect(simAfterMove.data.estado).toBe('ASIGNADA');

    // MOV-SIM-10a: Elegibilidad admiteSim (UI excluye activoNoSim en SIM_ASIGNACION y API lo rechaza)
    await page.reload({ waitUntil: 'networkidle' });
    await openCreateMovementForm(page);
    await switchToSimTab(page, 'SIM_ASIGNACION');
    const searchCel = page.locator('app-movement-sim-section input[placeholder*="Buscar Celular por Placa"]');
    await searchCel.click();
    await searchCel.fill(activoNoSim.placa);
    await expect(page.locator('app-movement-sim-section')).toContainText('No se encontraron equipos');

    const badNonSimApi = await api.post('/movements', {
      type: 'SIM_ASIGNACION',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      activoIds: [activoNoSim.id],
      simCardIdToAssign: simBodega.id,
    });
    expect(badNonSimApi.ok).toBeFalsy();

    // MOV-SIM-10b: Blindaje CRUD (no pasar manualmente a ASIGNADA en UpdateSIMCard ni editar durante SIM_TRASLADO)
    const manualAssign = await api.put(`/sim-cards/${simBodega.id}`, { estado: 'ASIGNADA' });
    expect(manualAssign.ok).toBeFalsy();

    guard.assertClean();
  });
});

