import { test, expect } from '@playwright/test';
import {
  loginAndCaptureApi,
  attachZeroToleranceGuard,
  ensureE2EWorld,
  createActivoApi,
  E2EWorld,
  ApiClient,
} from '../helpers/movements-e2e.helper';

test.describe('Telemetría GPS, Geocercas Haversine y Anti-Sabotaje (/telemetry + /catalogs)', () => {
  let api: ApiClient;
  let world: E2EWorld;

  test.beforeEach(async ({ page }) => {
    api = await loginAndCaptureApi(page, '/catalogs');
    world = await ensureE2EWorld(api);
  });

  test('TEL-01, TEL-02 y TEL-03: Latido CONFORME en sede, tránsito autorizado, CONTROVERSIA fuera de geocerca y Anti-Sabotaje (Mock GPS / Permisos Revocados)', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page);

    // Asegurar que world.tipoSim tiene admiteTelemetria = true
    await api.put(`/activos/types/${world.tipoSim.id}`, {
      admiteTelemetria: true,
      admiteSim: true,
      estado: 'ACTIVO',
    });

    // Activo en Bodega A (coordenadas: 4.60971, -74.08175 — Bogotá)
    const activo = await createActivoApi(api, {
      tipoActivoId: world.tipoSim.id,
      locationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      areaId: world.areaA.id,
    });

    // 1. TEL-01a: Latido dentro de la geocerca de Bodega A -> CONFORME
    const hbConforme = await api.post('/telemetry/heartbeat', {
      placa: activo.placa,
      latitud: 4.60975,
      longitud: -74.08170,
      ipAddress: '10.10.20.15',
      isMock: false,
    });
    expect(hbConforme.ok).toBeTruthy();
    expect(hbConforme.data.status).toBe('CONFORME');

    // 2. TEL-01b: Latido a ~75 km (Villavicencio: 4.142, -73.6266) sin traslado activo -> CONTROVERSIA_UBICACION
    const hbOut = await api.post('/telemetry/heartbeat', {
      placa: activo.placa,
      latitud: 4.14200,
      longitud: -73.62660,
      ipAddress: '190.14.22.10',
      isMock: false,
    });
    expect(hbOut.ok).toBeTruthy();
    expect(hbOut.data.status).toBe('CONTROVERSIA_UBICACION');
    expect(hbOut.data.distanceKm).toBeGreaterThan(50);

    // 3. TEL-03a: Anti-Sabotaje Mock GPS (isMock: true) incluso dentro de las coordenadas exactas de Bodega A -> CONTROVERSIA_UBICACION
    const hbMock = await api.post('/telemetry/heartbeat', {
      placa: activo.placa,
      latitud: 4.60971,
      longitud: -74.08175,
      ipAddress: '10.10.20.16',
      isMock: true,
    });
    expect(hbMock.ok).toBeTruthy();
    expect(hbMock.data.status).toBe('CONTROVERSIA_UBICACION');

    // 4. TEL-03b: Anti-Sabotaje Permisos Revocados (tamperingAlert = PERMISOS_UBICACION_REVOCADOS) -> CONTROVERSIA_UBICACION
    const hbRevoked = await api.post('/telemetry/heartbeat', {
      placa: activo.placa,
      latitud: null,
      longitud: null,
      ipAddress: '10.10.20.17',
      tamperingAlert: 'PERMISOS_UBICACION_REVOCADOS',
    });
    expect(hbRevoked.ok).toBeTruthy();
    expect(hbRevoked.data.status).toBe('CONTROVERSIA_UBICACION');

    // 5. TEL-02: Poner el activo EN_TRANSITO mediante traslado despachado -> latido fuera de sede se clasifica como EN_TRANSITO_AUTORIZADO
    const mov = await api.post('/movements', {
      type: 'TRASLADO_REGIONAL',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaB.id,
      responsibleId: world.respBodegaB.id,
      activoIds: [activo.id],
    });
    expect(mov.ok).toBeTruthy();
    await api.patch(`/movements/${mov.data.id}/dispatch`, {
      evidenceUrl: 'http://localhost:9000/inventario-docs/evidencias/guia_tel02.png',
    });

    const hbTransit = await api.post('/telemetry/heartbeat', {
      placa: activo.placa,
      latitud: 4.35000,
      longitud: -73.90000,
      ipAddress: '181.55.10.2',
      isMock: false,
    });
    expect(hbTransit.ok).toBeTruthy();
    expect(hbTransit.data.status).toBe('EN_TRANSITO_AUTORIZADO');

    // Verificar historial completo del activo en GET /api/telemetry/activos/:activoId
    const historyRes = await api.get<any[]>(`/telemetry/activos/${activo.id}`);
    expect(historyRes.ok).toBeTruthy();
    expect((historyRes.data || []).length).toBeGreaterThanOrEqual(5);

    guard.assertClean();
  });

  test('TEL-04: Panel UI de Telemetría y Geocercas en /catalogs y lectura de parámetros', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page);

    await page.locator('#tab-telemetria').click();
    const telemetriaTab = page.locator('app-telemetria-tab');
    await expect(telemetriaTab.locator('text=Centro de Control de Telemetría y Geocercas (GPS)')).toBeVisible();
    await expect(telemetriaTab.locator('text=Parámetros de Geocerca')).toBeVisible();
    await expect(telemetriaTab.locator('text=Radio de Geocerca Permitido (km)')).toBeVisible();

    const overviewRes = await api.get('/telemetry/overview');
    expect(overviewRes.ok).toBeTruthy();
    expect(overviewRes.data.settings).toBeTruthy();
    expect(Array.isArray(overviewRes.data.recentControversies)).toBeTruthy();

    guard.assertClean();
  });

  test('TEL-05: Bandeja de Controversias con Paginación, Resolución Manual, Histórico y Auto-Normalización CONFORME', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page);

    await api.put(`/activos/types/${world.tipoSim.id}`, {
      admiteTelemetria: true,
      admiteSim: true,
      estado: 'ACTIVO',
    });

    // 1. Activo A con controversia fuera de geocerca para gestionar manualmente desde UI
    const activoManual = await createActivoApi(api, {
      tipoActivoId: world.tipoSim.id,
      locationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      areaId: world.areaA.id,
    });

    const hbOutA = await api.post('/telemetry/heartbeat', {
      placa: activoManual.placa,
      latitud: 4.14200,
      longitud: -73.62660,
      ipAddress: '190.14.22.55',
      isMock: false,
    });
    expect(hbOutA.ok).toBeTruthy();
    expect(hbOutA.data.status).toBe('CONTROVERSIA_UBICACION');

    // 2. Activo B con controversia que luego se auto-normaliza al recibir un latido CONFORME
    const activoAuto = await createActivoApi(api, {
      tipoActivoId: world.tipoSim.id,
      locationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      areaId: world.areaA.id,
    });

    const hbOutB = await api.post('/telemetry/heartbeat', {
      placa: activoAuto.placa,
      latitud: 4.14200,
      longitud: -73.62660,
      ipAddress: '190.14.22.56',
      isMock: false,
    });
    expect(hbOutB.ok).toBeTruthy();
    expect(hbOutB.data.status).toBe('CONTROVERSIA_UBICACION');

    const hbBackB = await api.post('/telemetry/heartbeat', {
      placa: activoAuto.placa,
      latitud: 4.60975,
      longitud: -74.08170,
      ipAddress: '10.10.20.99',
      isMock: false,
    });
    expect(hbBackB.ok).toBeTruthy();
    expect(hbBackB.data.status).toBe('CONFORME');

    // Verificar vía API que el latido conforme cerró automáticamente la controversia abierta de activoAuto
    const historyB = await api.get<any[]>(`/telemetry/activos/${activoAuto.id}`);
    expect(historyB.ok).toBeTruthy();
    const autoClosedLog = (historyB.data || []).find((l: any) => l.status === 'CONTROVERSIA_UBICACION');
    expect(autoClosedLog).toBeTruthy();
    expect(autoClosedLog.resolutionStatus).toBe('RESUELTA');
    expect(autoClosedLog.resolutionType).toBe('AUTO_NORMALIZADA');

    // 3. UI /catalogs -> #tab-telemetria: validar sub-tabs, filtro, paginación y modal de resolución
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('#tab-telemetria').click();

    const telemetriaTab = page.locator('app-telemetria-tab');
    await expect(telemetriaTab.locator('#tab-controversies-pending')).toBeVisible({ timeout: 10000 });
    await expect(telemetriaTab.locator('#tab-controversies-history')).toBeVisible();

    // Validar selector de paginación (5/10/25/50) y contador "Mostrando X a Y de Z controversias"
    await expect(telemetriaTab.locator('text=/Mostrando \\d+ a \\d+ de \\d+ controversias/')).toBeVisible({ timeout: 8000 });
    const pageSizeSelect = telemetriaTab.locator('select:has(option[value="25"])');
    await expect(pageSizeSelect).toBeVisible();

    // Filtrar por placa de activoManual
    const filterInput = telemetriaTab.locator('input[placeholder="Filtrar placa o sede..."]');
    await filterInput.fill(activoManual.placa);
    const targetRow = telemetriaTab.locator('tbody tr').filter({ hasText: activoManual.placa }).first();
    await expect(targetRow).toBeVisible({ timeout: 8000 });

    // Abrir modal Resolver Controversia y cerrar la alerta
    await targetRow.locator('button:has-text("✓ Resolver")').click();
    const resolveModal = page.locator('app-resolve-controversy-modal');
    const resolveDialogHeading = resolveModal.locator('h3:has-text("Resolver Controversia GPS")');
    await expect(resolveDialogHeading).toBeVisible({ timeout: 5000 });
    await expect(resolveModal.locator(`h3:has-text("${activoManual.placa}")`)).toBeVisible();

    await resolveModal.locator('select').selectOption('TRASLADO_REGULARIZADO');
    await resolveModal.locator('textarea').fill('Regularizado en prueba E2E TEL-05');
    await resolveModal.locator('#btn-confirm-resolve-controversy').click();

    await expect(resolveDialogHeading).toBeHidden({ timeout: 10000 });

    // Verificar que pasó a sub-tab Resueltas con nota de auditoría
    await telemetriaTab.locator('#tab-controversies-history').click();
    await filterInput.fill(activoManual.placa);
    const historyRow = telemetriaTab.locator('tbody tr').filter({ hasText: activoManual.placa }).first();
    await expect(historyRow).toBeVisible({ timeout: 8000 });
    await expect(historyRow).toContainText('Regularizado en prueba E2E TEL-05');

    guard.assertClean();
  });
});

