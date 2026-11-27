import { test, expect } from '@playwright/test';
import {
  openCreateMovementForm,
  loginAndCaptureApi,
  attachZeroToleranceGuard,
  ensureE2EWorld,
  createActivoApi,
  createSimApi,
  E2EWorld,
  ApiClient,
} from '../helpers/movements-e2e.helper';

test.describe('RBAC Matriz Dinámica, Maker-Checker y Nuevo UX de Movimientos', () => {
  let api: ApiClient;
  let world: E2EWorld;

  test('RBAC-MAT-01: Gobernanza de Roles y Permisos en /catalogs (inmutabilidad Super Admin, persistencia DB y reset)', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page, false);
    api = await loginAndCaptureApi(page, '/catalogs');

    // 1. Verificar API endpoint GET /api/role-permissions y bloqueo de edición para super_admin
    const matRes = await api.get('/role-permissions');
    expect(matRes.ok).toBeTruthy();
    expect(Array.isArray(matRes.data?.roles)).toBeTruthy();
    expect(matRes.data.roles.length).toBe(6);

    const immutableAttempt = await api.put('/role-permissions/super_admin', {
      permissions: { 'permissions:manage': false },
    });
    expect(immutableAttempt.ok).toBeFalsy();
    expect(immutableAttempt.status).toBe(400);

    // 2. Navegar al tab Roles y Permisos
    await page.locator('#tab-roles-permisos').click();
    const tab = page.locator('app-roles-permisos-tab');
    await expect(tab.locator('text=Matriz Dinámica de Roles y Permisos (UI + API Backend)')).toBeVisible({ timeout: 8000 });

    // Super Admin no tiene botones editables (todos los checks son candados 🔒)
    expect(await tab.locator('[data-testid^="perm-super_admin-"]').count()).toBe(0);

    // 3. Alternar un permiso editable (coordinador -> sim_cards:manage), guardar y verificar persistencia tras reload
    const permBtn = tab.locator('[data-testid="perm-coordinador-sim_cards:manage"]');
    await expect(permBtn).toBeVisible();
    await page.waitForTimeout(300);
    const initialText = (await permBtn.innerText()).trim();
    const expectedToggledText = initialText.includes('NO') ? '✓ SI' : '✗ NO';

    await permBtn.click();
    await expect(permBtn).toContainText(expectedToggledText, { timeout: 5000 });

    const saveBtn = tab.locator('#btn-save-permissions');
    await expect(saveBtn).toContainText('(1)');
    await saveBtn.click();
    await expect(page.locator('text=Matriz de Roles y Permisos actualizada en tiempo real.')).toBeVisible({ timeout: 10000 });

    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('#tab-roles-permisos').click();
    await expect(tab.locator('[data-testid="perm-coordinador-sim_cards:manage"]')).toContainText(expectedToggledText);

    // 4. Restaurar valores corporativos por defecto y verificar regreso al estado inicial
    await tab.locator('#btn-reset-permissions').click();
    await expect(page.locator('text=Matriz restaurada a los valores corporativos por defecto.')).toBeVisible({ timeout: 10000 });
    await expect(tab.locator('[data-testid="perm-coordinador-sim_cards:manage"]')).toContainText(initialText);

    guard.assertClean();
  });

  test('MOV-UX-01: Formulario Colapsable, Vista Tabla vs Tarjetas, Filtros Facetados, Paginación y Deep-Link ?new=1&search=', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page);
    api = await loginAndCaptureApi(page, '/movements');
    world = await ensureE2EWorld(api);

    const activo = await createActivoApi(api, {
      tipoActivoId: world.tipoNoSim.id,
      locationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      areaId: world.areaA.id,
    });

    const movRes = await api.post('/movements', {
      type: 'TRASLADO_REGIONAL',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaB.id,
      responsibleId: world.respBodegaB.id,
      activoIds: [activo.id],
      notes: `[E2E-UX01] ${activo.placa}`,
    });
    expect(movRes.ok).toBeTruthy();

    await page.reload({ waitUntil: 'networkidle' });

    // 1. Por defecto el formulario de registro está colapsado y la vista activa es Tabla
    await expect(page.locator('app-movement-create-form')).toBeHidden();
    const toggleBtn = page.locator('#btn-toggle-create-movement');
    await expect(toggleBtn).toContainText('Nuevo Movimiento');
    await expect(page.locator('app-movement-table table tbody tr').first()).toBeVisible({ timeout: 10000 });
    await expect(page.locator('app-movement-pagination')).toContainText(/Mostrando \d+ a \d+ de \d+ movimientos/);

    // 2. Alternar Tabla <-> Tarjetas
    await page.locator('button[title="Vista Tarjetas"]').click();
    await expect(page.locator('app-movement-item').first()).toBeVisible({ timeout: 5000 });
    await page.locator('button[title="Vista Tabla Compacta (Recomendada para alto volumen)"]').click();
    await expect(page.locator('app-movement-table table tbody tr').first()).toBeVisible({ timeout: 5000 });

    // 3. Filtro facetado de búsqueda libre por placa + Limpiar filtros
    const searchInput = page.locator('app-movement-filter-bar input[placeholder*="Buscar placa"]');
    await searchInput.fill(activo.placa);
    await expect(page.locator('app-movement-table table tbody tr')).toHaveCount(1, { timeout: 5000 });
    await expect(page.locator('app-movement-table')).toContainText(activo.placa);
    await page.locator('app-movement-filter-bar button:has-text("Limpiar filtros")').click();

    // 4. Botón colapsable abre y cierra formulario
    await openCreateMovementForm(page);
    await expect(page.locator('app-movement-create-form')).toBeVisible();
    await toggleBtn.click();
    await expect(page.locator('app-movement-create-form')).toBeHidden();

    // 5. Deep-link ?new=1&search=<placa> usado desde Controversias GPS abre formulario y prefiltra
    await page.goto(`/movements?new=1&search=${encodeURIComponent(activo.placa)}`, { waitUntil: 'networkidle' });
    await expect(page.locator('app-movement-create-form')).toBeVisible({ timeout: 8000 });
    await expect(searchInput).toHaveValue(activo.placa);

    guard.assertClean();
  });

  test('MOV-HURTO-01: HURTO_PERDIDA exige denuncio policial, ejecuta baja inmediata para aprobador y libera SIM a POR_REPOSICION', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page, false);
    api = await loginAndCaptureApi(page, '/movements');
    world = await ensureE2EWorld(api);

    const activo = await createActivoApi(api, {
      tipoActivoId: world.tipoSim.id,
      locationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      areaId: world.areaA.id,
    });
    const sim = await createSimApi(api, {
      locationId: world.bodegaA.id,
      estado: 'BODEGA',
    });

    // Asignar SIM al equipo antes de reportar hurto
    const assignRes = await api.post('/movements', {
      type: 'SIM_ASIGNACION',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      activoIds: [activo.id],
      simCardIdToAssign: sim.id,
    });
    expect(assignRes.ok).toBeTruthy();

    // 1. Sin soporte de denuncio policial debe fallar
    const missingSupportRes = await api.post('/movements', {
      type: 'HURTO_PERDIDA',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      activoIds: [activo.id],
      notes: 'Intento sin denuncio',
    });
    expect(missingSupportRes.ok).toBeFalsy();

    // 2. Con denuncio policial (rol Super Admin tiene movements:approve_baja = true) -> baja inmediata RECEIVED + SIM POR_REPOSICION
    const hurtoRes = await api.post('/movements', {
      type: 'HURTO_PERDIDA',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      activoIds: [activo.id],
      documentUrl: 'http://localhost:9000/inventario-docs/denuncios/e2e_denuncio.pdf',
      notes: 'Hurto validado E2E Maker-Checker',
    });
    expect(hurtoRes.ok).toBeTruthy();
    expect(hurtoRes.data.status).toBe('RECEIVED');

    const activoAfter = await api.get(`/activos/${encodeURIComponent(activo.placa)}`);
    expect(activoAfter.ok).toBeTruthy();
    expect(activoAfter.data.estado).toBe('BAJA');

    const simRes = await api.get('/sim-cards');
    expect(simRes.ok).toBeTruthy();
    const simsList = Array.isArray(simRes.data) ? simRes.data : simRes.data?.data || [];
    const updatedSim = simsList.find((s: any) => s.id === sim.id);
    expect(updatedSim).toBeTruthy();
    expect(updatedSim.estado).toBe('POR_REPOSICION');

    guard.assertClean();
  });
});
