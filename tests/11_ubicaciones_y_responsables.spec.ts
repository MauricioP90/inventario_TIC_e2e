import { test, expect } from '@playwright/test';
import {
  loginAndCaptureApi,
  attachZeroToleranceGuard,
  ensureE2EWorld,
  E2EWorld,
  ApiClient,
} from '../helpers/movements-e2e.helper';

test.describe('Ubicaciones (/locations) y Responsables (/responsables) — CRUD, Contratistas e Integridad', () => {
  let api: ApiClient;
  let world: E2EWorld;

  test.beforeEach(async ({ page }) => {
    api = await loginAndCaptureApi(page, '/locations');
    world = await ensureE2EWorld(api);
  });

  test('LOC-01 y LOC-02: Creación y edición de Sede en UI con coordenadas GPS, áreas e inactivación con bloqueo post-inactivación', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page);

    const uniqueSuffix = Date.now().toString().slice(-4);
    const code = `E2E-LOC-${uniqueSuffix}`;
    const nombre = `E2E Agencia Regional ${uniqueSuffix}`;

    // 1. Abrir drawer "+ Nueva Ubicación" en /locations
    await page.locator('button:has-text("Nueva Ubicación")').click();
    const drawer = page.locator('app-add-location-drawer');
    await expect(drawer.locator('h2:has-text("Nueva Ubicación")')).toBeVisible();

    await drawer.locator('input[formControlName="code"]').fill(code);
    await drawer.locator('input[formControlName="nombre"]').fill(nombre);
    await drawer.locator('input[formControlName="coordenadas"]').fill('4.142000,-73.626600');
    await drawer.locator('input[formControlName="ciudad"]').fill('Villavicencio');
    await drawer.locator('select[formControlName="tipo"]').selectOption('OFICINA_PROPIA');
    await drawer.locator('textarea[formControlName="observaciones"]').fill('Oficina de pruebas E2E [LOC-01]');

    // Seleccionar área y responsable
    await drawer.locator('input[placeholder*="Buscar área"]').fill(world.areaA.code || world.areaA.nombre);
    await drawer.locator('label').filter({ hasText: world.areaA.nombre }).locator('input[type="checkbox"]').check();

    await drawer.locator('button[type="submit"]:has-text("Guardar")').click();
    await expect(drawer.locator('.invisible')).toHaveCount(1, { timeout: 10000 });

    // 2. Filtrar en tabla y verificar expansión de detalles y coordenadas
    const searchInput = page.locator('input[placeholder*="Buscar por nombre o código"]');
    await searchInput.fill(code);
    await page.waitForTimeout(400);

    const row = page.locator('tbody tr').filter({ hasText: code }).first();
    await expect(row).toBeVisible();
    await expect(row).toContainText(nombre);
    await expect(row).toContainText('Villavicencio');
    await expect(row).toContainText('4.142000,-73.626600');

    // 3. LOC-02: Coordenadas inválidas rechazadas en API y bloqueo de edición tras pasar a INACTIVO
    const badCoords = await api.put(`/locations/${code}`, {
      coordenadas: 'coordenada_invalida_xyz',
    });
    expect(badCoords.ok).toBeFalsy();

    // Inactivar la ubicación temporal vía API y verificar que bloquea ediciones posteriores y deshabilita botón Editar en UI
    const inactRes = await api.put(`/locations/${code}`, {
      nombre,
      estado: 'INACTIVO',
      responsibleIds: [world.respBodegaA.id],
      areaIds: [world.areaA.id],
    });
    expect(inactRes.ok).toBeTruthy();

    const editAfterInact = await api.put(`/locations/${code}`, {
      nombre: 'Intento Editar Sede Inactiva',
      estado: 'INACTIVO',
    });
    expect(editAfterInact.ok).toBeFalsy();
    expect(JSON.stringify(editAfterInact.data)).toMatch(/inactiva/i);

    await page.reload({ waitUntil: 'networkidle' });
    await searchInput.fill(code);
    await page.waitForTimeout(400);
    const inactiveRow = page.locator('tbody tr').filter({ hasText: code }).first();
    await expect(inactiveRow.locator('button:has-text("Editar")')).toBeDisabled();

    guard.assertClean();
  });

  test('RESP-01 y RESP-02: Alta de Responsable en UI, regla obligatoria CONTRATISTA (cédula/expedición/dirección) y bloqueo de inactivación con activos/sedes', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page);

    // Asegurar que existe el cargo CONTRATISTA para probar la regla de Comodato
    const cargosRes = await api.get<any[]>('/cargos');
    let cargoContratista = (cargosRes.data || []).find(
      (c) => String(c.nombre).trim().toUpperCase() === 'CONTRATISTA'
    );
    if (!cargoContratista) {
      const r = await api.post('/cargos', { nombre: 'Contratista', estado: 'ACTIVO' });
      expect(r.ok).toBeTruthy();
      cargoContratista = r.data;
    }

    // 1. Validar en API que crear un CONTRATISTA sin documento, fechaExpedicion o direccion falla
    const suffix = Date.now().toString().slice(-5);
    const badContractor = await api.post('/responsibles', {
      nombre: `E2E Contratista Incompleto ${suffix}`,
      email: `incompleto.${suffix}@flm.local`,
      telefono: '3101234567',
      estado: 'ACTIVO',
      cargo: cargoContratista.id,
      area: world.areaA.id,
    });
    expect(badContractor.ok).toBeFalsy();
    expect(JSON.stringify(badContractor.data)).toMatch(/documento es obligatorio para contratistas/i);

    // 2. Navegar a /responsables y crear un CONTRATISTA completo desde la UI
    await page.goto('/responsables', { waitUntil: 'networkidle' });
    await page.locator('button:has-text("Nuevo Responsable")').click();

    const drawer = page.locator('app-add-responsable-drawer');
    await expect(drawer.locator('h2:has-text("Nuevo Responsable")')).toBeVisible();

    const respNombre = `E2E Contratista Integral ${suffix}`;
    await drawer.locator('input[formControlName="nombre"]').fill(respNombre);
    await drawer.locator('input[formControlName="email"]').fill(`contratista.${suffix}@flm.local`);
    await drawer.locator('input[formControlName="telefono"]').fill('3159998877');
    await drawer.locator('select[formControlName="area"]').selectOption(world.areaA.id);
    await drawer.locator('#select-cargo-responsable').selectOption(cargoContratista.id);

    // Al seleccionar Contratista debe mostrarse el badge "Obligatorio para Contratista"
    await expect(drawer.locator('text=Obligatorio para Contratista')).toBeVisible();

    await drawer.locator('select[formControlName="tipoDocumento"]').selectOption('CC');
    await drawer.locator('input[formControlName="numeroDocumento"]').fill(`1020${suffix}`);
    await drawer.locator('input[formControlName="fechaExpedicionDocumento"]').fill('2015-06-15');
    await drawer.locator('input[formControlName="direccion"]').fill('Av. El Dorado # 68B-85 Bogotá');

    await drawer.locator('button[type="submit"]:has-text("Guardar")').click();
    await expect(drawer.locator('.invisible')).toHaveCount(1, { timeout: 10000 });

    // Verificar en la tabla de /responsables
    const searchInput = page.locator('input[placeholder*="Buscar por nombre o email"]');
    await searchInput.fill(respNombre);
    await page.waitForTimeout(400);
    const createdRow = page.locator('tbody tr, .bg-white').filter({ hasText: respNombre }).first();
    await expect(createdRow).toBeVisible();

    // 3. RESP-02: Bloqueo de inactivación cuando el responsable tiene activos u oficinas asignadas (ej. world.respBodegaA)
    const blockInact = await api.patch(`/responsibles/${world.respBodegaA.id}/inactive`, {});
    expect(blockInact.ok).toBeFalsy();
    expect(JSON.stringify(blockInact.data)).toMatch(/tiene activos u oficinas asignadas/i);

    // 4. El contratista recién creado (sin activos ni sedes asignadas) sí puede inactivarse limpiamente
    const allResps = await api.get<any[]>('/responsibles');
    const createdObj = (allResps.data || []).find((r) => r.nombre === respNombre);
    expect(createdObj).toBeTruthy();

    const allowInact = await api.patch(`/responsibles/${createdObj.id}/inactive`, {});
    expect(allowInact.ok).toBeTruthy();
    expect(allowInact.data.estado).toBe('INACTIVO');

    guard.assertClean();
  });
});

