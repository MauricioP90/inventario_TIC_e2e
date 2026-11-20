import { test, expect } from '@playwright/test';
import * as fs from 'fs';
import {
  loginAndCaptureApi,
  attachZeroToleranceGuard,
  ensureE2EWorld,
  E2EWorld,
  ApiClient,
} from '../helpers/movements-e2e.helper';

test.describe('Dashboard Ejecutivo (/) y Centro de Reportes y Exportación CSV (/reports)', () => {
  let api: ApiClient;
  let world: E2EWorld;

  test.beforeEach(async ({ page }) => {
    api = await loginAndCaptureApi(page, '/');
    world = await ensureE2EWorld(api);
  });

  test('REP-01: Dashboard Principal (/) — Carga de métricas KPI, gráficas y filtros reactivos Tipo -> Modelo en Banner', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page);

    const banner = page.locator('app-dashboard-banner');
    await expect(banner.locator('text=Explorador Dinámico de Parque')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('app-dashboard-kpis')).toBeVisible();
    await expect(page.locator('app-dashboard-charts')).toBeVisible();

    // Seleccionar un tipo en el selector del Banner y comprobar que se activa el badge "FILTRADO" y botón "Global"
    const typeSelect = banner.locator('select').first();
    const options = await typeSelect.locator('option').allInnerTexts();
    if (options.length > 1) {
      await typeSelect.selectOption({ index: 1 });
      await expect(banner.locator('text=FILTRADO')).toBeVisible();

      const resetBtn = banner.locator('button:has-text("Global")');
      await expect(resetBtn).toBeVisible();
      await resetBtn.click();
      await expect(banner.locator('text=FILTRADO')).toBeHidden();
    }

    guard.assertClean();
  });

  test('REP-02 y REP-03: Pestañas de /reports (Movimientos, Altas, Mantenimientos) y descarga de CSV con BOM UTF-8 y nombres legibles', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page);

    await page.goto('/reports', { waitUntil: 'networkidle' });
    await expect(page.locator('text=Centro de Auditoría e Historial')).toBeVisible();

    // 1. Pestaña Auditoría de Traslados y descarga CSV
    await expect(page.locator('button:has-text("Auditoría de Traslados")')).toBeVisible();
    const [movDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('button:has-text("Exportar CSV")').click(),
    ]);
    const movCsvPath = await movDownload.path();
    expect(movCsvPath).toBeTruthy();
    const movCsvBytes = fs.readFileSync(movCsvPath!);
    // Verificar BOM UTF-8 (EF BB BF) al inicio del archivo
    expect(movCsvBytes[0]).toBe(0xef);
    expect(movCsvBytes[1]).toBe(0xbb);
    expect(movCsvBytes[2]).toBe(0xbf);
    const movCsvText = movCsvBytes.toString('utf-8');
    expect(movCsvText.length).toBeGreaterThan(20);

    // 2. Pestaña Altas e Ingresos y descarga CSV (verificando que no exporte UUIDs crudos en Tipo)
    await page.locator('button:has-text("Altas e Ingresos")').click();
    await expect(page.locator('app-reports-altas-table')).toBeVisible();

    const [altasDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('button:has-text("Exportar CSV")').click(),
    ]);
    const altasCsvPath = await altasDownload.path();
    const altasCsvText = fs.readFileSync(altasCsvPath!, 'utf-8');
    expect(altasCsvText).toContain('Placa');
    expect(altasCsvText).not.toContain(world.tipoSim.id);
    expect(altasCsvText).not.toContain(world.tipoNoSim.id);

    // 3. Pestaña Costos de Mantenimiento y descarga CSV
    await page.locator('button:has-text("Costos de Mantenimiento")').click();
    await expect(page.locator('app-reports-mantenimientos-table')).toBeVisible();

    const [maintDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('button:has-text("Exportar CSV")').click(),
    ]);
    const maintCsvPath = await maintDownload.path();
    const maintCsvText = fs.readFileSync(maintCsvPath!, 'utf-8');
    expect(maintCsvText.length).toBeGreaterThan(15);

    guard.assertClean();
  });
});

