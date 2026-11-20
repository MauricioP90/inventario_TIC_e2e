import { test, expect } from '@playwright/test';
import {
  loginAndCaptureApi,
  attachZeroToleranceGuard,
  ensureE2EWorld,
  createActivoApi,
  createSimApi,
  uniquePlaca,
  uniqueSerial,
  FIXTURE_PDF,
  FIXTURE_PNG,
  E2EWorld,
  ApiClient,
} from '../helpers/movements-e2e.helper';

test.describe('Inventario de Activos (/products) — CRUD, Cascada, Auditoría Forense, Software e Inactivación', () => {
  let api: ApiClient;
  let world: E2EWorld;

  test.beforeEach(async ({ page }) => {
    api = await loginAndCaptureApi(page, '/products');
    world = await ensureE2EWorld(api);
  });

  test('ACT-01 y ACT-02: Alta en UI con cascada Tipo->Marca->Modelo + Sede->Área->Custodio y Auditoría Forense Contable de Factura', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page);

    // Asegurar modelo homologado para world.tipoSim
    const modelosRes = await api.get<any[]>(`/modelos-activos?tipoActivoId=${world.tipoSim.id}`);
    const existingModel = (modelosRes.data || []).find(
      (m) => m.tipoActivoId === world.tipoSim.id && m.marca === 'Samsung' && m.modelo === 'Galaxy E2E'
    );
    if (!existingModel) {
      await api.post('/modelos-activos', {
        tipoActivoId: world.tipoSim.id,
        marca: 'Samsung',
        modelo: 'Galaxy E2E',
      });
    }

    await page.reload({ waitUntil: 'networkidle' });

    // 1. Abrir drawer "+ Añadir Nuevo Activo"
    await page.locator('button:has-text("Añadir Nuevo Activo")').click();
    const drawer = page.locator('app-add-activo-drawer');
    await expect(drawer.locator('h2:has-text("Nuevo Activo")')).toBeVisible();

    const placa = uniquePlaca();
    const serial = uniqueSerial('ACT01');

    // Seleccionar Tipo -> Marca -> Modelo
    await drawer.locator('label:has-text("Tipo de Dispositivo")').locator('..').locator('select').selectOption(world.tipoSim.id);
    await page.waitForTimeout(300);

    const marcaSelect = drawer.locator('label:has-text("Marca")').locator('..').locator('select');
    await expect(marcaSelect).toBeVisible();
    await marcaSelect.selectOption('Samsung');
    await page.waitForTimeout(200);

    const modeloSelect = drawer.locator('label:has-text("Modelo")').locator('..').locator('select');
    await expect(modeloSelect).toBeVisible();
    await modeloSelect.selectOption('Galaxy E2E');

    await drawer.locator('input[placeholder*="SN-"]').fill(serial);
    await drawer.locator('input[placeholder*="1528-000001"]').fill(placa);

    // Ubicación -> Responsable -> Área -> Fecha de Ingreso
    await drawer.locator('label:has-text("Ubicación Actual")').locator('..').locator('select').selectOption(world.bodegaA.id);
    await page.waitForTimeout(250);
    await drawer.locator('label:has-text("Responsable")').locator('..').locator('select').selectOption(world.respBodegaA.id);
    await drawer.locator('label:has-text("Área")').locator('..').locator('select').selectOption(world.areaA.id);
    await drawer.locator('input[type="date"]').first().fill('2026-11-20');
    await drawer.locator('input[placeholder*="2500000"]').fill('1350000');

    // Subir Factura inicial PDF
    const facturaSection = drawer.locator('app-activo-factura-section');
    await facturaSection.locator('input[type="file"]').first().setInputFiles(FIXTURE_PDF);
    await expect(facturaSection.locator('a:has-text("Ver / Descargar archivo")')).toBeVisible({ timeout: 15000 });

    await drawer.locator('button:has-text("Guardar Activo")').click();
    await expect(drawer.locator('.fixed.inset-0')).toBeHidden({ timeout: 10000 });

    const created = await api.get(`/activos/${encodeURIComponent(placa)}`);
    expect(created.ok).toBeTruthy();
    expect(created.data.marca).toBe('Samsung');
    expect(created.data.modelo).toBe('Galaxy E2E');
    expect(created.data.facturaUrl).toBeTruthy();

    // Validar en API rechazo de placa duplicada y de área no habilitada en sede
    const dupRes = await api.post('/activos', {
      placa,
      tipoActivoId: world.tipoSim.id,
      marca: 'Samsung',
      modelo: 'Galaxy E2E',
      serial: uniqueSerial('DUP'),
      estado: 'DISPONIBLE',
      fechaIngreso: '2026-11-20',
      locationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      areaId: world.areaA.id,
    });
    expect(dupRes.ok).toBeFalsy();

    // ACT-02: Auditoría forense contable al reemplazar factura existente
    // 2a. Sin justificación en API debe fallar
    const noJustifRes = await api.put(`/activos/${encodeURIComponent(placa)}`, {
      facturaUrl: 'http://localhost:9000/inventario-docs/facturas/reemplazo_sin_justif.pdf',
    });
    expect(noJustifRes.ok).toBeFalsy();
    expect(JSON.stringify(noJustifRes.data)).toMatch(/justificación de auditoría obligatoria/i);

    // 2b. Desde UI: buscar el activo, abrir Editar, reemplazar factura y diligenciar justificación
    const searchInput = page.locator('app-inventory-filter-bar input[placeholder*="Buscar por placa"]');
    await searchInput.fill(placa);
    await page.waitForTimeout(600);

    const row = page.locator('tbody tr').filter({ hasText: placa }).first();
    await expect(row).toBeVisible();
    await row.locator('button:has-text("Editar")').click();
    await expect(drawer.locator('h2:has-text("Editar Activo")')).toBeVisible();

    await facturaSection.locator('input[type="file"]').first().setInputFiles(FIXTURE_PNG);
    const justifTextarea = facturaSection.locator('textarea[placeholder*="Corrección de soporte"]');
    await expect(justifTextarea).toBeVisible({ timeout: 10000 });
    await justifTextarea.fill('Reemplazo de factura por nota crédito del proveedor [ACT-02]');

    await drawer.locator('button:has-text("Actualizar Activo")').click();
    await expect(drawer.locator('.fixed.inset-0')).toBeHidden({ timeout: 10000 });

    // Verificar registro forense en GET /api/activos/:id/audit-history
    const auditRes = await api.get<any[]>(`/activos/${created.data.id}/audit-history`);
    expect(auditRes.ok).toBeTruthy();
    expect((auditRes.data || []).length).toBeGreaterThan(0);
    expect(auditRes.data[0].justification).toContain('Reemplazo de factura por nota crédito');

    guard.assertClean();
  });

  test('ACT-03 y ACT-04: Software instalado con candado admiteSoftware, TipoActivo INACTIVO legible y bloqueo de BAJA con SIM', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page);

    // 1. Crear o reutilizar aplicación + versión en /api/software/apps
    const appsRes = await api.get<any[]>('/software/apps');
    let app = (appsRes.data || []).find((a) => a.nombre === 'E2E Agente Corporativo');
    if (!app) {
      const r = await api.post('/software/apps', {
        nombre: 'E2E Agente Corporativo',
        fabricante: 'Flota La Macarena',
        categoria: 'Seguridad',
      });
      expect(r.ok).toBeTruthy();
      app = r.data;
    }
    const versRes = await api.get<any[]>(`/software/apps/${app.id}/versions`);
    let version = (versRes.data || [])[0];
    if (!version) {
      const r = await api.post(`/software/apps/${app.id}/versions`, {
        version: '2.1.0',
        esVigente: true,
        notasLanzamiento: 'Versión oficial E2E',
      });
      expect(r.ok).toBeTruthy();
      version = r.data;
    }

    // 2. Crear tipo temporal con admiteSoftware=true para probar su candado y posterior descontinuación
    const tipoTempName = `E2e Terminal Pos ${Date.now().toString().slice(-4)}`;
    const tipoTempRes = await api.post('/activos/types', {
      nombre: tipoTempName,
      estado: 'ACTIVO',
      admiteSoftware: true,
      admiteTelemetria: false,
      admiteSim: true,
    });
    expect(tipoTempRes.ok).toBeTruthy();
    const tipoTemp = tipoTempRes.data;

    const actSw = await createActivoApi(api, {
      tipoActivoId: tipoTemp.id,
      locationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      areaId: world.areaA.id,
    });
    const actNoSw = await createActivoApi(api, {
      tipoActivoId: world.tipoNoSim.id,
      locationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      areaId: world.areaA.id,
    });

    // Instalar software en actSw -> OK
    const installOk = await api.post(`/software/activos/${actSw.id}/install`, {
      softwareVersionId: version.id,
      licencia: 'LIC-E2E-001',
      observaciones: 'Instalación homologada [ACT-03]',
    });
    expect(installOk.ok).toBeTruthy();

    // Instalar software en actNoSw (admiteSoftware=false) -> Rechazado
    const installBlocked = await api.post(`/software/activos/${actNoSw.id}/install`, {
      softwareVersionId: version.id,
    });
    expect(installBlocked.ok).toBeFalsy();

    // Intentar apagar admiteSoftware en tipoTemp mientras tiene software INSTALADO -> Bloqueado
    const disableSwBlocked = await api.put(`/activos/types/${tipoTemp.id}`, {
      admiteSoftware: false,
    });
    expect(disableSwBlocked.ok).toBeFalsy();
    expect(JSON.stringify(disableSwBlocked.data)).toMatch(/INSTALADOS/i);

    // Retirar el software instalado -> Ahora sí permite apagar admiteSoftware e inactivar el TipoActivo (Opción A)
    const installedList = await api.get<any[]>(`/software/activos/${actSw.id}/installed`);
    const historyId = installedList.data[0]?.historyId || installOk.data?.id;
    const retireOk = await api.put(`/software/history/${historyId}/retire`, {
      motivo: 'Retiro para descontinuar tipo [ACT-03]',
    });
    expect(retireOk.ok).toBeTruthy();

    const inactivateTipo = await api.put(`/activos/types/${tipoTemp.id}`, {
      admiteSoftware: false,
      estado: 'INACTIVO',
    });
    expect(inactivateTipo.ok).toBeTruthy();

    // ACT-04: TipoActivo INACTIVO bloquea altas nuevas pero mantiene nombre legible en tabla y drawer
    const newWithInactiveType = await api.post('/activos', {
      placa: uniquePlaca(),
      tipoActivoId: tipoTemp.id,
      marca: 'Samsung',
      modelo: 'POS Legacy',
      serial: uniqueSerial('INACT'),
      estado: 'DISPONIBLE',
      fechaIngreso: '2026-11-20',
      locationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      areaId: world.areaA.id,
    });
    expect(newWithInactiveType.ok).toBeFalsy();
    expect(JSON.stringify(newWithInactiveType.data)).toMatch(/INACTIVO|descontinuado/i);

    // Asignar una SIM a actSw para verificar también bloqueo de BAJA con SIM vinculada
    const sim = await createSimApi(api, { locationId: world.bodegaA.id, operador: 'CLARO' });
    await api.post('/movements', {
      type: 'SIM_ASIGNACION',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      activoIds: [actSw.id],
      simCardIds: [sim.id],
    });

    const illegalBaja = await api.put(`/activos/${encodeURIComponent(actSw.placa)}`, {
      estado: 'BAJA',
    });
    expect(illegalBaja.ok).toBeFalsy();
    expect(JSON.stringify(illegalBaja.data)).toMatch(/SIM/i);

    // Verificar en UI (/products) que la fila de actSw muestra el nombre del tipo (no su UUID) y en Editar muestra "(Inactivo / Descontinuado)"
    await page.reload({ waitUntil: 'networkidle' });
    const searchInput = page.locator('app-inventory-filter-bar input[placeholder*="Buscar por placa"]');
    await searchInput.fill(actSw.placa);
    await page.waitForTimeout(600);

    const row = page.locator('tbody tr').filter({ hasText: actSw.placa }).first();
    await expect(row).toBeVisible();
    await expect(row).toContainText(tipoTemp.nombre);
    await expect(row).not.toContainText(tipoTemp.id);

    await row.locator('button:has-text("Editar")').click();
    const drawer = page.locator('app-add-activo-drawer');
    await expect(drawer.locator('label:has-text("Tipo de Dispositivo")').locator('..').locator('select')).toContainText(
      `${tipoTemp.nombre} (Inactivo / Descontinuado)`
    );

    guard.assertClean();
  });
});
