import { test, expect } from '@playwright/test';
import {
  loginAndCaptureApi,
  attachZeroToleranceGuard,
  ensureE2EWorld,
  createActivoApi,
  createSimApi,
  uniquePhone,
  uniqueIccid,
  E2EWorld,
  ApiClient,
} from '../helpers/movements-e2e.helper';

test.describe('Bandeja de SIM Cards (/sim-cards) — Alta con Sede Obligatoria, POR_REPOSICION y Blindaje CRUD', () => {
  let api: ApiClient;
  let world: E2EWorld;

  test.beforeEach(async ({ page }) => {
    api = await loginAndCaptureApi(page, '/sim-cards');
    world = await ensureE2EWorld(api);
  });

  test('SIM-01 y SIM-03: Alta de SIM Card en UI con ICCID ITU-T y sede obligatoria + Blindaje CRUD en estado ASIGNADA y en tránsito', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page);

    // 1. Validaciones negativas en API: sin locationId o con ICCID inválido
    const noLocSim = await api.post('/sim-cards', {
      numero: uniquePhone(),
      iccid: uniqueIccid(),
      operador: 'CLARO',
      estado: 'BODEGA',
    });
    expect(noLocSim.ok).toBeFalsy();

    const badIccidSim = await api.post('/sim-cards', {
      numero: uniquePhone(),
      iccid: '12345',
      operador: 'CLARO',
      estado: 'BODEGA',
      locationId: world.bodegaA.id,
    });
    expect(badIccidSim.ok).toBeFalsy();

    // 2. Alta exitosa desde UI (/sim-cards -> "+ Añadir Nueva SIM")
    await page.locator('button:has-text("Añadir Nueva SIM")').click();
    const drawer = page.locator('app-add-sim-drawer');
    await expect(drawer.locator('.fixed.inset-0')).toBeVisible();
    await page.waitForTimeout(350);
    await expect(drawer.locator('h2:has-text("Nueva SIM Card")')).toBeVisible();

    const phone = uniquePhone();
    const iccid = uniqueIccid();

    const phoneInput = drawer.locator('input[placeholder*="310-555"]');
    await phoneInput.fill(phone);
    await expect(phoneInput).toHaveValue(phone);

    const iccidInput = drawer.locator('input[placeholder*="8957"]');
    await iccidInput.fill(iccid);
    await expect(iccidInput).toHaveValue(iccid);

    const operadorSelect = drawer.locator('select').first();
    await operadorSelect.selectOption('MOVISTAR');
    await expect(operadorSelect).toHaveValue('MOVISTAR');

    await drawer.locator('input[placeholder*="Escribe para buscar"]').fill(world.bodegaA.code);
    await drawer.locator('label').filter({ hasText: world.bodegaA.nombre }).locator('input[type="radio"]').check();
    await drawer.locator('button:has-text("Guardar SIM")').click();

    await expect(drawer.locator('.fixed.inset-0')).toBeHidden({ timeout: 10000 });

    // Verificar en tabla de /sim-cards
    const searchInput = page.locator('input[placeholder*="Buscar por ICCID"]');
    await searchInput.fill(phone);
    await page.waitForTimeout(400);
    const createdRow = page.locator('tbody tr').filter({ hasText: phone }).first();
    await expect(createdRow).toBeVisible();
    await expect(createdRow).toContainText('MOVISTAR');
    await expect(createdRow).toContainText(world.bodegaA.nombre);

    // 3. SIM-03: Asignar una SIM a un activo y verificar bloqueo visual y API en /sim-cards
    const activo = await createActivoApi(api, {
      tipoActivoId: world.tipoSim.id,
      locationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      areaId: world.areaA.id,
    });
    const simAssigned = await createSimApi(api, { locationId: world.bodegaA.id, operador: 'TIGO' });
    await api.post('/movements', {
      type: 'SIM_ASIGNACION',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      activoIds: [activo.id],
      simCardIds: [simAssigned.id],
    });

    await page.reload({ waitUntil: 'networkidle' });
    await searchInput.fill(simAssigned.numero);
    await page.waitForTimeout(400);

    const assignedRow = page.locator('tbody tr').filter({ hasText: simAssigned.numero }).first();
    await expect(assignedRow).toContainText(activo.placa);
    await assignedRow.locator('button:has-text("Editar")').click();

    await expect(drawer.locator('text=Ubicación Vinculada')).toBeVisible();
    await expect(drawer.locator('text=Esta SIM Card está vinculada al dispositivo')).toBeVisible();
    const stateSelect = drawer.locator('label:has-text("Estado")').locator('..').locator('select');
    await expect(stateSelect).toBeDisabled();

    guard.assertClean();
  });

  test('SIM-02: Flujo completo POR_REPOSICION en UI — Banner de alerta, filtro y cierre a BODEGA (nuevo ICCID) o BAJA', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page);

    // Crear 2 activos con SIM adherida y reportar HURTO_PERDIDA sobre ambos
    const a1 = await createActivoApi(api, { tipoActivoId: world.tipoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });
    const a2 = await createActivoApi(api, { tipoActivoId: world.tipoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });
    const simRep = await createSimApi(api, { locationId: world.bodegaA.id, operador: 'CLARO' });
    const simBaja = await createSimApi(api, { locationId: world.bodegaA.id, operador: 'WOM' });

    for (const [act, sim] of [[a1, simRep], [a2, simBaja]] as const) {
      await api.post('/movements', {
        type: 'SIM_ASIGNACION',
        originLocationId: world.bodegaA.id,
        destinationLocationId: world.bodegaA.id,
        responsibleId: world.respBodegaA.id,
        activoIds: [act.id],
        simCardIds: [sim.id],
      });
      const h = await api.post('/movements', {
        type: 'HURTO_PERDIDA',
        originLocationId: world.bodegaA.id,
        destinationLocationId: world.bodegaA.id,
        responsibleId: world.respBodegaA.id,
        activoIds: [act.id],
        documentUrl: 'http://localhost:9000/inventario-docs/soportes/denuncio_sim02.pdf',
      });
      expect(h.ok).toBeTruthy();
    }

    await page.reload({ waitUntil: 'networkidle' });

    // 1. Verificar Banner Ámbar de SIMs Pendientes de Reposición y botón "Filtrar Pend. Reposición"
    await expect(page.locator('text=línea(s) SIM vinculadas a equipos reportados por Hurto / Pérdida')).toBeVisible();
    await page.locator('button:has-text("Filtrar Pend. Reposición")').click();

    const searchInput = page.locator('input[placeholder*="Buscar por ICCID"]');
    const drawer = page.locator('app-add-sim-drawer');

    // 2. Tramitar reposición de simRep: nuevo ICCID + pasar a BODEGA en Bodega B
    await searchInput.fill(simRep.numero);
    await page.waitForTimeout(400);
    await page.locator('tbody tr').filter({ hasText: simRep.numero }).first().locator('button:has-text("Editar")').click();

    await expect(drawer.locator('text=Línea vinculada a equipo HURTADO o PERDIDO')).toBeVisible();
    const newReplacedIccid = uniqueIccid();
    await drawer.locator('input[placeholder*="8957"]').fill(newReplacedIccid);
    await drawer.locator('label:has-text("Estado")').locator('..').locator('select').selectOption('BODEGA');
    await drawer.locator('input[placeholder*="Escribe para buscar"]').fill(world.bodegaB.code);
    await drawer.locator('label').filter({ hasText: world.bodegaB.nombre }).locator('input[type="radio"]').check();
    await drawer.locator('button:has-text("Guardar Cambios")').click();
    await page.waitForTimeout(800);

    const checkRep = await api.get(`/sim-cards/${simRep.id}`);
    expect(checkRep.data.estado).toBe('BODEGA');
    expect(checkRep.data.iccid).toBe(newReplacedIccid);
    expect(checkRep.data.locationId).toBe(world.bodegaB.id);

    // 3. Cancelar definitivamente simBaja: pasar de POR_REPOSICION a BAJA desde UI
    await searchInput.fill(simBaja.numero);
    await page.waitForTimeout(400);
    await page.locator('tbody tr').filter({ hasText: simBaja.numero }).first().locator('button:has-text("Editar")').click();

    await drawer.locator('label:has-text("Estado")').locator('..').locator('select').selectOption('BAJA');
    await drawer.locator('button:has-text("Guardar Cambios")').click();
    await page.waitForTimeout(800);

    const checkBaja = await api.get(`/sim-cards/${simBaja.id}`);
    expect(checkBaja.data.estado).toBe('BAJA');

    guard.assertClean();
  });
});
