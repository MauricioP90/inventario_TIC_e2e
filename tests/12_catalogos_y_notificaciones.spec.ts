import { test, expect } from '@playwright/test';
import {
  loginAndCaptureApi,
  attachZeroToleranceGuard,
  ensureE2EWorld,
  E2EWorld,
  ApiClient,
} from '../helpers/movements-e2e.helper';

test.describe('Catálogos del Sistema (/catalogs) — Tipos, Modelos, Cargos y Matriz de Notificaciones', () => {
  let api: ApiClient;
  let world: E2EWorld;

  test.beforeEach(async ({ page }) => {
    api = await loginAndCaptureApi(page, '/catalogs');
    world = await ensureE2EWorld(api);
  });

  test('CAT-01: Creación de TipoActivo con normalización Title Case, Marca/Modelo inicial, switches admiteSoftware/admiteSim y modal de Modelos', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page);

    const suffix = Date.now().toString().slice(-4);
    const rawName = `escaner optico ${suffix}`;
    const expectedTitleName = `Escaner Optico ${suffix}`;

    await page.locator('#btn-nuevo-tipo').click();
    await expect(page.locator('#input-nombre-tipo')).toBeVisible();

    await page.locator('#input-nombre-tipo').fill(rawName);
    await page.locator('#input-marca-inicial').fill('Zebra');
    await page.locator('#input-modelo-inicial').fill(`DS2208-${suffix}`);
    await page.locator('#checkbox-admite-software').check();
    await page.locator('#checkbox-admite-sim').check();

    await page.locator('#btn-guardar-tipo').click();

    // Al crear con marca y modelo inicial se abre automáticamente el modal de Marcas y Modelos Homologados
    const modelosModal = page.locator('app-tipo-modelos-modal');
    await expect(modelosModal.locator('h3:has-text("Marcas y Modelos Homologados")')).toBeVisible({ timeout: 10000 });
    await expect(modelosModal).toContainText(`DS2208-${suffix}`);

    // Agregar un segundo modelo dentro del modal
    await modelosModal.locator('input[placeholder*="Samsung, Sony"]').fill('Zebra');
    await modelosModal.locator('input[placeholder*="Xpirea3"]').fill(`DS8178-${suffix}`);
    await modelosModal.locator('button:has-text("Agregar")').click();
    await expect(modelosModal).toContainText(`DS8178-${suffix}`, { timeout: 8000 });

    // Cerrar modal de modelos
    await modelosModal.locator('button:has-text("✕"), button:has-text("Cerrar")').first().click();

    // Buscar el tipo en la tabla y verificar normalización Title Case ("Escaner Optico ...")
    await page.locator('#search-tipos').fill(expectedTitleName);
    await page.waitForTimeout(400);
    await expect(page.locator('app-tipos-tab tbody')).toContainText(expectedTitleName);

    // Verificar duplicado insensible a mayúsculas rechazado en API
    const dupTipo = await api.post('/activos/types', {
      nombre: rawName.toUpperCase(),
      estado: 'ACTIVO',
    });
    expect(dupTipo.ok).toBeFalsy();

    guard.assertClean();
  });

  test('CAT-02 y CAT-03: Pestaña Cargos (Title Case y anti-duplicados) y Matriz de Suscripción a Notificaciones por Evento', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page);
    const suffix = Date.now().toString().slice(-4);

    // 1. Pestaña Cargos (#tab-cargos)
    await page.locator('#tab-cargos').click();
    await expect(page.locator('app-cargos-tab')).toBeVisible();

    await page.locator('#btn-nuevo-cargo').click();
    await page.locator('#input-nombre-cargo').fill(`auditor logistico ${suffix}`);
    await page.locator('#btn-guardar-cargo').click();

    const expectedCargo = `Auditor Logistico ${suffix}`;
    await page.locator('#search-cargos').fill(expectedCargo);
    await page.waitForTimeout(400);
    await expect(page.locator('app-cargos-tab tbody')).toContainText(expectedCargo);

    // Duplicado en API debe fallar
    const dupCargo = await api.post('/cargos', {
      nombre: expectedCargo.toUpperCase(),
      estado: 'ACTIVO',
    });
    expect(dupCargo.ok).toBeFalsy();

    // 2. Pestaña Notificaciones Automáticas (#tab-notificaciones)
    await page.locator('#tab-notificaciones').click();
    await expect(page.locator('text=Matriz de Suscripción a Notificaciones Automáticas')).toBeVisible();

    // Crear destinatario suscrito a eventos específicos y verificar en la tabla UI
    const email = `auditoria.e2e.${suffix}@flm.local`;
    const createRec = await api.post('/notification-recipients', {
      email,
      nombre: `Buzón Auditoría E2E ${suffix}`,
      area: 'Auditoría TI',
      tipo: 'BCC',
      activo: true,
      eventos: ['MOVIMIENTO_DESPACHADO', 'MOVIMIENTO_RECIBIDO', 'HURTO_PERDIDA'],
    });
    expect(createRec.ok).toBeTruthy();

    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('#tab-notificaciones').click();
    await page.locator('#search-destinatarios').fill(email);
    await page.waitForTimeout(400);
    await expect(page.locator('app-notificaciones-tab tbody')).toContainText(email);
    await expect(page.locator('app-notificaciones-tab tbody')).toContainText(`Buzón Auditoría E2E ${suffix}`);

    // Limpiar destinatario temporal de prueba para no ensuciar envíos de correo reales
    await api.patch(`/notification-recipients/${createRec.data.id}/toggle`, {});

    guard.assertClean();
  });
});

