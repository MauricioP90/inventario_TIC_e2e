import { test, expect } from '@playwright/test';
import * as fs from 'fs';
import {
  API_BASE,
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

    // Filtrar por placa de activoManual dentro de la Bandeja de Controversias (sin confundir con app-telemetry-fleet-table)
    const controversiesSection = telemetriaTab.locator('div.bg-white').filter({
      has: page.locator('h4:has-text("Bandeja de Controversias de Ubicación Detectadas")'),
    }).first();
    const filterInput = controversiesSection.locator('input[placeholder="Filtrar placa o sede..."]');
    await filterInput.fill(activoManual.placa);
    const targetRow = controversiesSection.locator('tbody tr').filter({ hasText: activoManual.placa }).first();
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
    await controversiesSection.locator('#tab-controversies-history').click();
    await filterInput.fill(activoManual.placa);
    const historyRow = controversiesSection.locator('tbody tr').filter({ hasText: activoManual.placa }).first();
    await expect(historyRow).toBeVisible({ timeout: 8000 });
    await expect(historyRow).toContainText('Regularizado en prueba E2E TEL-05');

    guard.assertClean();
  });

  test('TEL-06: Compactación CONFORME (ADR-009), historial scrollable, badge de controversia resuelta y descarga CSV en /products', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page);

    await api.put(`/activos/types/${world.tipoSim.id}`, {
      admiteTelemetria: true,
      admiteSim: true,
      estado: 'ACTIVO',
    });

    const activo = await createActivoApi(api, {
      tipoActivoId: world.tipoSim.id,
      locationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      areaId: world.areaA.id,
    });

    // 1. Dos latidos CONFORME consecutivos en misma sede -> compactan en una sola fila (ADR-009)
    const hb1 = await api.post('/telemetry/heartbeat', {
      placa: activo.placa,
      latitud: 4.60971,
      longitud: -74.08175,
      ipAddress: '10.10.30.1',
      bateriaNivel: 52,
      redTipo: 'WIFI',
    });
    expect(hb1.ok).toBeTruthy();

    const hb2 = await api.post('/telemetry/heartbeat', {
      placa: activo.placa,
      latitud: 4.60975,
      longitud: -74.08171,
      ipAddress: '10.10.30.2',
      bateriaNivel: 91,
      redTipo: 'CELULAR',
    });
    expect(hb2.ok).toBeTruthy();

    const afterCompact = await api.get<any[]>(`/telemetry/activos/${activo.id}?limit=200`);
    expect(afterCompact.ok).toBeTruthy();
    expect(afterCompact.data.length).toBe(1);
    expect(afterCompact.data[0].bateriaNivel).toBe(91);
    expect(afterCompact.data[0].redTipo).toBe('CELULAR');

    // 2. Generar transiciones múltiples (7 eventos en historial) y cerrar manualmente la última controversia
    for (let i = 0; i < 3; i++) {
      const c = await api.post('/telemetry/heartbeat', {
        placa: activo.placa,
        latitud: 4.142 + i * 0.001,
        longitud: -73.6266,
        ipAddress: `190.14.30.${10 + i}`,
        bateriaNivel: 80 - i * 5,
      });
      expect(c.data.status).toBe('CONTROVERSIA_UBICACION');

      const r = await api.post('/telemetry/heartbeat', {
        placa: activo.placa,
        latitud: 4.60971,
        longitud: -74.08175,
        ipAddress: `10.10.30.${20 + i}`,
        bateriaNivel: 95,
      });
      expect(r.data.status).toBe('CONFORME');
    }

    const lastControversy = await api.post('/telemetry/heartbeat', {
      placa: activo.placa,
      latitud: 4.142,
      longitud: -73.6266,
      ipAddress: '190.14.30.99',
      bateriaNivel: 66,
    });
    expect(lastControversy.data.status).toBe('CONTROVERSIA_UBICACION');

    const resolveRes = await api.patch(`/telemetry/controversies/${lastControversy.data.id}/resolve`, {
      resolutionStatus: 'RESUELTA',
      resolutionType: 'TRASLADO_REGULARIZADO',
      resolutionNotes: 'Cierre auditado E2E TEL-06',
      applyToAllOpenForActivo: true,
    });
    expect(resolveRes.ok).toBeTruthy();

    // 3. Navegar a /products, expandir ficha y verificar historial compacto + badge resuelto + descarga CSV
    await page.goto('/products', { waitUntil: 'networkidle' });
    const searchInput = page.locator('input[placeholder="Buscar por placa, serial, modelo..."]');
    await expect(searchInput).toBeVisible({ timeout: 10000 });
    await searchInput.fill(activo.placa);
    await page.waitForTimeout(450);

    const rowPlaca = page.locator(`tbody tr span:has-text("${activo.placa}")`).first();
    await expect(rowPlaca).toBeVisible({ timeout: 10000 });
    await rowPlaca.click();

    const telPanel = page.locator('app-activo-telemetry-panel');
    await expect(telPanel).toBeVisible({ timeout: 10000 });
    await expect(telPanel.locator('text=Controversia Resuelta')).toBeVisible({ timeout: 10000 });
    await expect(telPanel.locator('text=/Historial Reciente de Arranques \\(8 registros/')).toBeVisible();

    const scrollBox = telPanel.locator('div.max-h-52.overflow-y-auto');
    await expect(scrollBox).toBeVisible();
    await expect(scrollBox.locator('tbody tr')).toHaveCount(8);

    // Descargar CSV de auditoría y validar archivo generado
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      telPanel.locator('button:has-text("Descargar Auditoría (CSV)")').click(),
    ]);
    expect(download.suggestedFilename()).toContain(`auditoria_telemetria_${activo.placa}_`);
    const filePath = await download.path();
    expect(filePath).toBeTruthy();
    const csvText = fs.readFileSync(filePath!, 'utf8');
    expect(csvText).toContain('Placa,Fecha_Hora_ISO,Estado');
    expect(csvText).toContain(activo.placa);
    expect(csvText).toContain('Cierre auditado E2E TEL-06');

    guard.assertClean();
  });

  test('TEL-07: Enrolamiento QR M2M (dtv1.), tabla centralizada de flota, anti-suplantación 403 y revocación 401', async ({ page, request }) => {
    const guard = attachZeroToleranceGuard(page);

    await api.put(`/activos/types/${world.tipoSim.id}`, {
      admiteTelemetria: true,
      admiteSim: true,
      estado: 'ACTIVO',
    });

    const activo = await createActivoApi(api, {
      tipoActivoId: world.tipoSim.id,
      locationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      areaId: world.areaA.id,
    });

    // 1. Abrir tabla centralizada de flota en /catalogs -> #tab-telemetria
    await page.locator('#tab-telemetria').click();
    const fleetTable = page.locator('app-telemetry-fleet-table');
    await expect(fleetTable).toBeVisible({ timeout: 10000 });
    await expect(fleetTable.locator('text=Flota Monitoreada y Enrolamiento Rápido (ADR-010)')).toBeVisible();

    const fleetSearch = fleetTable.locator('input[placeholder="Buscar placa, serial, marca o modelo..."]');
    await fleetSearch.fill(activo.placa);
    const fleetRow = fleetTable.locator('tbody tr').filter({ hasText: activo.placa }).first();
    await expect(fleetRow).toBeVisible({ timeout: 10000 });
    await expect(fleetRow).toContainText('Sin enrolar');

    // 2. Generar Ticket QR desde modal en 1 clic
    await fleetRow.locator('button:has-text("Enrolar QR")').click();
    const enrollModal = page.locator('app-telemetry-enroll-modal');
    const modalHeading = enrollModal.locator(`h3:has-text("Enrolamiento M2M de Telemetría (${activo.placa})")`);
    await expect(modalHeading).toBeVisible({ timeout: 8000 });
    await expect(enrollModal.locator('img[alt="Código QR de Enrolamiento"]')).toBeVisible({ timeout: 10000 });
    const shortCodeText = (await enrollModal.locator('code').filter({ hasText: /ENR-/ }).first().innerText()).trim();
    expect(shortCodeText).toMatch(/^ENR-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    await expect(enrollModal.locator('text=/Expira en \\d{2}:\\d{2}/')).toBeVisible();

    await enrollModal.locator('button:has-text("✕")').click();
    await expect(modalHeading).toBeHidden({ timeout: 5000 });

    // 3. Canjear ticket como dispositivo Android (sin Bearer JWT) + validar Single-Use 410
    const redeemRes = await request.post(`${API_BASE}/telemetry/devices/enroll`, {
      data: {
        placa: activo.placa,
        enrollmentCode: shortCodeText,
        deviceFingerprint: 'e2e-tablet-android-qa',
      },
    });
    expect(redeemRes.status()).toBe(201);
    const redeemBody = await redeemRes.json();
    expect(redeemBody.placa).toBe(activo.placa);
    expect(String(redeemBody.deviceToken)).toMatch(/^dtv1\./);

    const replayRes = await request.post(`${API_BASE}/telemetry/devices/enroll`, {
      data: {
        placa: activo.placa,
        enrollmentCode: shortCodeText,
      },
    });
    expect(replayRes.status()).toBe(410);

    // 4. Reportar heartbeat con token individual dtv1. y validar anti-suplantación 403
    const validBeat = await request.post(`${API_BASE}/telemetry/heartbeat`, {
      headers: { 'X-Device-Api-Key': redeemBody.deviceToken },
      data: {
        placa: activo.placa,
        latitud: 4.60971,
        longitud: -74.08175,
      },
    });
    expect(validBeat.status()).toBe(201);

    const spoofBeat = await request.post(`${API_BASE}/telemetry/heartbeat`, {
      headers: { 'X-Device-Api-Key': redeemBody.deviceToken },
      data: {
        placa: '9999-000000',
        latitud: 4.60971,
        longitud: -74.08175,
      },
    });
    expect(spoofBeat.status()).toBe(403);

    // 5. Verificar badge ACTIVO en tabla de flota, revocar en 1 clic y comprobar 401 inmediato
    await fleetTable.locator('button:has-text("Actualizar")').click();
    await expect(fleetRow).toContainText('ACTIVO', { timeout: 10000 });
    await expect(fleetRow).toContainText(redeemBody.tokenPrefix);

    await fleetRow.locator('button:has-text("Revocar")').click();
    await expect(fleetRow).toContainText('REVOCADO', { timeout: 10000 });

    const revokedBeat = await request.post(`${API_BASE}/telemetry/heartbeat`, {
      headers: { 'X-Device-Api-Key': redeemBody.deviceToken },
      data: {
        placa: activo.placa,
        latitud: 4.60971,
        longitud: -74.08175,
      },
    });
    expect(revokedBeat.status()).toBe(401);

    guard.assertClean();
  });

  test('TEL-08: Desvinculación sincronizada desde el móvil (ADR-011: DISPOSITIVO_DESVINCULADO + POST /devices/unenroll)', async ({ page, request }) => {
    const guard = attachZeroToleranceGuard(page);

    await api.put(`/activos/types/${world.tipoSim.id}`, {
      admiteTelemetria: true,
      admiteSim: true,
      estado: 'ACTIVO',
    });

    const activo = await createActivoApi(api, {
      tipoActivoId: world.tipoSim.id,
      locationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      areaId: world.areaA.id,
    });

    // 1. Emitir y canjear ticket para simular un dispositivo enrolado con token dtv1.
    const ticketRes = await api.post(`/telemetry/devices/${activo.id}/enrollment-ticket`, {});
    expect(ticketRes.status).toBe(201);

    const enrollRes = await request.post(`${API_BASE}/telemetry/devices/enroll`, {
      data: {
        placa: activo.placa,
        enrollmentCode: ticketRes.data.enrollmentCode,
        deviceFingerprint: 'xiaomi-m2006-e2e',
      },
    });
    expect(enrollRes.status()).toBe(201);
    const { deviceToken } = await enrollRes.json();

    // 2. Simular botón "Desvincular este dispositivo" en móvil: latido DISPOSITIVO_DESVINCULADO + POST /devices/unenroll
    const unenrollBeat = await request.post(`${API_BASE}/telemetry/heartbeat`, {
      headers: { 'X-Device-Api-Key': deviceToken },
      data: {
        placa: activo.placa,
        latitud: 4.60971,
        longitud: -74.08175,
        tamperingAlert: 'DISPOSITIVO_DESVINCULADO',
      },
    });
    expect(unenrollBeat.status()).toBe(201);
    const beatBody = await unenrollBeat.json();
    expect(beatBody.status).toBe('CONTROVERSIA_UBICACION');
    expect(beatBody.observaciones).toContain('DISPOSITIVO DESVINCULADO MANUALMENTE');

    const unenrollRes = await request.post(`${API_BASE}/telemetry/devices/unenroll`, {
      headers: { 'X-Device-Api-Key': deviceToken },
      data: { reason: 'DESVINCULADO_DESDE_MOVIL' },
    });
    expect(unenrollRes.status()).toBe(200);

    // 3. Verificar en tabla centralizada de flota que el token figura REVOCADO y motivo DESVINCULADO_DESDE_MOVIL
    await page.locator('#tab-telemetria').click();
    const fleetTable = page.locator('app-telemetry-fleet-table');
    await fleetTable.locator('button:has-text("Actualizar")').click();
    const fleetSearch = fleetTable.locator('input[placeholder="Buscar placa, serial, marca o modelo..."]');
    await fleetSearch.fill(activo.placa);
    const fleetRow = fleetTable.locator('tbody tr').filter({ hasText: activo.placa }).first();
    await expect(fleetRow).toBeVisible({ timeout: 10000 });
    await expect(fleetRow).toContainText('REVOCADO');
    await expect(fleetRow).toContainText('DESVINCULADO_DESDE_MOVIL');

    // 4. Confirmar que el token revocado ya no puede reportar más latidos (401 Unauthorized)
    const blockedAfterUnenroll = await request.post(`${API_BASE}/telemetry/heartbeat`, {
      headers: { 'X-Device-Api-Key': deviceToken },
      data: { placa: activo.placa, latitud: 4.60971, longitud: -74.08175 },
    });
    expect(blockedAfterUnenroll.status()).toBe(401);

    guard.assertClean();
  });
});

