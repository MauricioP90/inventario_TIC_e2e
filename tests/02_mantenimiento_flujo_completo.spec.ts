import { test, expect } from '@playwright/test';
import {
  loginAndCaptureApi,
  attachZeroToleranceGuard,
  ensureE2EWorld,
  createActivoApi,
  E2EWorld,
  ApiClient,
} from '../helpers/movements-e2e.helper';

test.describe('Mantenimiento Técnico (/maintenance) — Ciclo Completo, Alerta 40% y Bloqueos', () => {
  let api: ApiClient;
  let world: E2EWorld;

  test.beforeEach(async ({ page }) => {
    api = await loginAndCaptureApi(page, '/maintenance');
    world = await ensureE2EWorld(api);
  });

  test('MNT-01 y MNT-03: Ciclo completo INTERNO (PENDIENTE_DIAGNOSTICO -> EN_PROCESO -> CERRADO) y bloqueo de liberación manual en Activos', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page);

    const activo = await createActivoApi(api, {
      tipoActivoId: world.tipoNoSim.id,
      locationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      areaId: world.areaA.id,
    });

    await page.reload({ waitUntil: 'networkidle' });

    // 1. Abrir nueva ficha desde UI
    await page.locator('button:has-text("+ Abrir Ficha")').first().click();
    const maintDrawer = page.locator('app-maintenance-drawer');
    await expect(maintDrawer.locator('.fixed.inset-0')).toBeVisible();
    await page.waitForTimeout(350);
    const createForm = page.locator('app-maintenance-create-form');

    const selects = createForm.locator('select');
    await selects.nth(0).selectOption(activo.id);
    await selects.nth(1).selectOption('INTERNO');
    await selects.nth(2).selectOption('CORRECTIVO');
    await createForm.locator('input[placeholder*="Carlos"]').fill('Ing. Carlos E2E');
    await createForm.locator('input[type="number"]').fill('120000');
    const openBtn = createForm.locator('button:has-text("Abrir Ficha de Mantenimiento")');
    await openBtn.scrollIntoViewIfNeeded();
    await openBtn.click({ force: true });

    await expect(maintDrawer).toContainText('Ficha de mantenimiento abierta con éxito', { timeout: 10000 });
    await maintDrawer.locator('.fixed.inset-0').click({ force: true });
    await expect(maintDrawer.locator('.fixed.inset-0')).toBeHidden({ timeout: 5000 });

    // Verificar en API que el activo pasó a MANTENIMIENTO y generó INGRESO_MANTENIMIENTO
    const actInMaint = await api.get(`/activos/${encodeURIComponent(activo.placa)}`);
    expect(actInMaint.data.estado).toBe('MANTENIMIENTO');
    const movsIn = await api.get<any[]>(`/movements?activoId=${activo.id}`);
    expect((movsIn.data || []).some((m) => m.type === 'INGRESO_MANTENIMIENTO')).toBeTruthy();

    // MNT-03: Intentar liberar manualmente el activo desde PUT /api/activos/:placa mientras tiene ficha abierta debe fallar
    const illegalRelease = await api.put(`/activos/${encodeURIComponent(activo.placa)}`, {
      estado: 'DISPONIBLE',
    });
    expect(illegalRelease.ok).toBeFalsy();
    expect(JSON.stringify(illegalRelease.data)).toMatch(/ficha de mantenimiento activa/i);

    // 2. Buscar la ficha en la tabla de activos y abrir "Gestionar"
    const searchInput = page.locator('input[placeholder*="Buscar por placa"]').first();
    await searchInput.fill(activo.placa);
    await page.waitForTimeout(400);

    const row = page.locator('tbody tr').filter({ hasText: activo.placa }).first();
    await expect(row).toBeVisible();
    await row.locator('button:has-text("Gestionar")').click();

    const workflow = page.locator('app-maintenance-workflow-actions');
    await expect(workflow.locator('button:has-text("Iniciar Reparación")')).toBeVisible();

    // 3. Iniciar Diagnóstico y Reparación -> EN_PROCESO
    await workflow.locator('textarea[placeholder*="problema detectado"]').fill('Falla en fuente de alimentación interna [MNT-01]');
    await workflow.locator('button:has-text("Iniciar Reparación")').click();
    await expect(workflow.locator('button:has-text("Finalizar y Cerrar")')).toBeVisible({ timeout: 8000 });

    // 4. Finalizar y Cerrar como REPARADO -> CERRADO
    await workflow.locator('textarea[placeholder*="hizo al dispositivo"]').fill('Reemplazo de módulo regulador y pruebas de carga [MNT-01]');
    await workflow.locator('input[placeholder*="Pantalla LCD"]').fill('Regulador 12V Original');
    await workflow.locator('label:has-text("Costo Final")').locator('..').locator('input[type="number"]').fill('145000');
    await workflow.locator('label:has-text("Resultado Final")').locator('..').locator('select').selectOption('REPARADO');
    await workflow.locator('button:has-text("Finalizar y Cerrar")').click();

    await page.waitForTimeout(800);

    // 5. Verificar que el activo regresó a DISPONIBLE y registró SALIDA_MANTENIMIENTO
    const actAfterClose = await api.get(`/activos/${encodeURIComponent(activo.placa)}`);
    expect(actAfterClose.data.estado).toBe('DISPONIBLE');
    const movsOut = await api.get<any[]>(`/movements?activoId=${activo.id}`);
    expect((movsOut.data || []).some((m) => m.type === 'SALIDA_MANTENIMIENTO')).toBeTruthy();

    // 6. Verificar que aparece en la pestaña "Historial de Mantenimiento"
    await page.locator('button:has-text("Historial de Mantenimiento")').click();
    await expect(page.locator('body')).toContainText(activo.placa);

    guard.assertClean();
  });

  test('MNT-02 y MNT-04: Alerta de Viabilidad Financiera (>40% precioCompra), Escalación a Proveedor Externo y cierre IRREPARABLE', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page);

    // Activo con precioCompra = 850.000 (umbral 40% = 340.000)
    const activo = await createActivoApi(api, {
      tipoActivoId: world.tipoNoSim.id,
      locationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      areaId: world.areaA.id,
    });

    const createdRep = await api.post('/maintenance', {
      activoId: activo.id,
      modalidad: 'INTERNO',
      tipoMantenimiento: 'CORRECTIVO',
      tecnicoResponsable: 'Ing. Diagnóstico E2E',
      costoEstimado: 100000,
    });
    expect(createdRep.ok).toBeTruthy();

    // Iniciar reparación vía API para abrirlo directamente en EN_PROCESO en UI
    const initRep = await api.patch(`/maintenance/${createdRep.data.id}`, {
      accion: 'iniciar',
      diagnostico: 'Daño severo en tarjeta principal [MNT-02]',
      tecnicoResponsable: 'Ing. Diagnóstico E2E',
      costoEstimado: 100000,
    });
    expect(initRep.ok).toBeTruthy();

    await page.reload({ waitUntil: 'networkidle' });
    const searchInput = page.locator('input[placeholder*="Buscar por placa"]').first();
    await searchInput.fill(activo.placa);
    await page.waitForTimeout(400);

    await page.locator('tbody tr').filter({ hasText: activo.placa }).first().locator('button:has-text("Gestionar")').click();
    const workflow = page.locator('app-maintenance-workflow-actions');
    await expect(workflow.locator('h4:has-text("Cierre de Reparación Interna")')).toBeVisible();

    // Digitar costoFinal = 450000 (> 40% de 850000) -> debe encender Alerta de Viabilidad Financiera
    const costoInput = workflow.locator('label:has-text("Costo Final")').locator('..').locator('input[type="number"]');
    await costoInput.fill('450000');
    await expect(workflow.locator('text=Alerta de Viabilidad Financiera')).toBeVisible({ timeout: 5000 });
    await expect(workflow.locator('text=supera el 40% del precio de compra')).toBeVisible();

    // Escalar a Proveedor Externo desde UI
    await workflow.locator('input[placeholder*="micro-soldadura"]').fill('Requiere laboratorio externo especializado [MNT-02]');
    await workflow.locator('input[placeholder*="Soporte Asus"]').fill(world.proveedorD.nombre);
    await workflow.locator('input[placeholder*="OS-98122"]').fill('OS-E2E-4001');
    await workflow.locator('button:has-text("Confirmar Envío a Proveedor")').click();

    await page.waitForTimeout(800);
    const activeList = await api.get<any[]>('/maintenance?scope=active');
    const escalated = (activeList.data || []).find((r) => r.id === createdRep.data.id);
    expect(escalated?.estado).toBe('ENVIADO_PROVEEDOR');
    expect(escalated?.modalidad).toBe('INTERNO_ESCALADO');

    // MNT-04: Segundo activo cerrado como IRREPARABLE
    const aIrrep = await createActivoApi(api, {
      tipoActivoId: world.tipoNoSim.id,
      locationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      areaId: world.areaA.id,
    });
    const rep2 = await api.post('/maintenance', {
      activoId: aIrrep.id,
      modalidad: 'INTERNO',
      tipoMantenimiento: 'CORRECTIVO',
      tecnicoResponsable: 'Ing. Carlos E2E',
    });
    expect(rep2.ok).toBeTruthy();
    await api.patch(`/maintenance/${rep2.data.id}`, {
      accion: 'iniciar',
      diagnostico: 'Pérdida total por cortocircuito [MNT-04]',
    });
    const closeIrrep = await api.patch(`/maintenance/${rep2.data.id}`, {
      accion: 'cerrar',
      accionesRealizadas: 'Dictamen técnico de pérdida total irreparable',
      costoFinal: 0,
      resultadoFinal: 'IRREPARABLE',
    });
    expect(closeIrrep.ok).toBeTruthy();

    const histRep2 = await api.get<any[]>(`/maintenance?scope=history&activoId=${aIrrep.id}`);
    expect((histRep2.data || []).some((r) => r.id === rep2.data.id && r.resultadoFinal === 'IRREPARABLE')).toBeTruthy();

    guard.assertClean();
  });
});
