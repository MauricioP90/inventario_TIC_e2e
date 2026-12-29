import { test, expect, APIRequestContext } from '@playwright/test';
import {
  attachZeroToleranceGuard,
  createActivoApi,
  createApiClient,
  ensureE2EWorld,
  loginAndCaptureApi,
  uniqueSerial,
} from '../helpers/movements-e2e.helper';

const KEYCLOAK_BASE = 'http://localhost:8180';
const REALM = 'Inventory-realm';
const CLIENT_ID = 'inventory-backend';

async function getKeycloakAdminToken(request: APIRequestContext): Promise<string> {
  const res = await request.post(`${KEYCLOAK_BASE}/realms/master/protocol/openid-connect/token`, {
    form: {
      grant_type: 'password',
      client_id: 'admin-cli',
      username: 'admin',
      password: 'admin',
    },
  });
  expect(res.ok(), `Error obteniendo token admin de Keycloak: ${res.status()}`).toBeTruthy();
  const data = await res.json();
  return data.access_token;
}

async function getRealmToken(request: APIRequestContext, username: string, password: string): Promise<string> {
  const res = await request.post(`${KEYCLOAK_BASE}/realms/${REALM}/protocol/openid-connect/token`, {
    form: {
      grant_type: 'password',
      client_id: CLIENT_ID,
      username,
      password,
    },
  });
  expect(res.ok(), `Error autenticando ${username}: ${res.status()}`).toBeTruthy();
  const data = await res.json();
  return data.access_token;
}

async function ensureKeycloakUserWithRole(
  request: APIRequestContext,
  adminToken: string,
  username: string,
  password: string,
  roleName: string
) {
  const headers = { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' };
  const roleRes = await request.get(`${KEYCLOAK_BASE}/admin/realms/${REALM}/roles/${encodeURIComponent(roleName)}`, { headers });
  if (roleRes.status() === 404) {
    const createRole = await request.post(`${KEYCLOAK_BASE}/admin/realms/${REALM}/roles`, {
      headers,
      data: { name: roleName, description: `Rol QA ${roleName}` },
    });
    expect(createRole.ok()).toBeTruthy();
  }
  const roleObjRes = await request.get(`${KEYCLOAK_BASE}/admin/realms/${REALM}/roles/${encodeURIComponent(roleName)}`, { headers });
  expect(roleObjRes.ok()).toBeTruthy();
  const roleObj = await roleObjRes.json();

  const usersRes = await request.get(
    `${KEYCLOAK_BASE}/admin/realms/${REALM}/users?username=${encodeURIComponent(username)}&exact=true`,
    { headers }
  );
  const existing = await usersRes.json();
  let userId = existing?.[0]?.id;

  if (!userId) {
    const createUser = await request.post(`${KEYCLOAK_BASE}/admin/realms/${REALM}/users`, {
      headers,
      data: {
        username,
        enabled: true,
        emailVerified: true,
        firstName: 'E2E',
        lastName: roleName,
        email: `${username}@e2e.local`,
      },
    });
    expect(createUser.ok()).toBeTruthy();
    const retry = await request.get(
      `${KEYCLOAK_BASE}/admin/realms/${REALM}/users?username=${encodeURIComponent(username)}&exact=true`,
      { headers }
    );
    userId = (await retry.json())[0].id;
  }

  const pwdRes = await request.put(`${KEYCLOAK_BASE}/admin/realms/${REALM}/users/${userId}/reset-password`, {
    headers,
    data: { type: 'password', value: password, temporary: false },
  });
  expect(pwdRes.ok()).toBeTruthy();

  const currentRolesRes = await request.get(
    `${KEYCLOAK_BASE}/admin/realms/${REALM}/users/${userId}/role-mappings/realm`,
    { headers }
  );
  const currentRoles: any[] = await currentRolesRes.json();
  const toRemove = currentRoles.filter((r) =>
    ['super_admin', 'SUPER_ADMIN', 'admin', 'coordinador', 'tecnico', 'auxiliar_inventario', 'consultor'].includes(r.name)
  );
  if (toRemove.length > 0) {
    await request.delete(`${KEYCLOAK_BASE}/admin/realms/${REALM}/users/${userId}/role-mappings/realm`, {
      headers,
      data: toRemove,
    });
  }

  const assignRes = await request.post(`${KEYCLOAK_BASE}/admin/realms/${REALM}/users/${userId}/role-mappings/realm`, {
    headers,
    data: [roleObj],
  });
  expect(assignRes.ok()).toBeTruthy();
}

test.describe('Fase J: Áreas CRUD, # Caso GLPI y Supervisión GLPI 10', () => {
  test.beforeAll(async ({ request }) => {
    const adminToken = await getKeycloakAdminToken(request);
    await ensureKeycloakUserWithRole(request, adminToken, 'e2e_admin_op', 'E2ePass123!', 'admin');
    await ensureKeycloakUserWithRole(request, adminToken, 'e2e_consultor', 'E2ePass123!', 'consultor');
  });

  test('QA-CAT-02: CRUD de Áreas, pestaña Homologación GLPI en Catálogos e hidratación persistente de Matriz de Roles', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page);
    const superApi = await loginAndCaptureApi(page, '/catalogs');
    await ensureE2EWorld(superApi);

    // 1. Pestaña Áreas (#tab-areas)
    await page.locator('#tab-areas').click();
    await expect(page.getByText('Catálogo de Áreas Organizacionales')).toBeVisible();

    const suffix = Date.now().toString().slice(-5);
    const areaNombre = `E2E AREA PRUEBA ${suffix}`;
    const areaCode = `ARE-E2E-${suffix}`;

    await page.locator('#btn-nueva-area').click();
    await page.locator('#input-nombre-area').fill(areaNombre);
    await page.locator('#input-codigo-area').fill(areaCode);
    await page.locator('#btn-guardar-area').click();

    await page.locator('#search-areas').fill(areaCode);
    await page.waitForTimeout(300);
    await expect(page.locator('app-areas-tab tbody')).toContainText(areaNombre, { timeout: 10000 });
    await expect(page.locator('app-areas-tab tbody')).toContainText(areaCode);

    // Pasar el área sintética a INACTIVO desde UI para confirmar mutación PUT /api/areas/:id
    const row = page.locator('app-areas-tab tbody tr').filter({ hasText: areaCode }).first();
    await row.locator('button:has-text("Activo")').click();
    await expect(row).toContainText('Inactivo', { timeout: 8000 });

    // 2. Pestaña Homologación GLPI en Catálogos (#tab-homologacion-glpi)
    await page.locator('#tab-homologacion-glpi').click();
    await expect(page.getByText('Regla de Homologación Segura')).toBeVisible();
    await expect(page.getByText('1. Tipos de Activo → Categoría Nativa GLPI')).toBeVisible({ timeout: 10000 });

    // 3. Pestaña Roles y Permisos (#tab-roles-permisos) e hidratación tras recarga
    await page.locator('#tab-roles-permisos').click();
    await expect(page.getByText('Matriz Dinámica de Roles y Permisos (UI + API Backend)')).toBeVisible();

    const matrixRes = await superApi.get<any>('/role-permissions');
    expect(matrixRes.ok).toBeTruthy();
    expect(matrixRes.data.matrix.super_admin['glpi:manage_mappings']).toBe(true);
    expect(matrixRes.data.matrix.super_admin['glpi:approve_sync']).toBe(true);
    expect(matrixRes.data.matrix.admin['glpi:manage_mappings']).toBe(false);

    // Recargar directamente sobre /catalogs y confirmar persistencia al volver a la pestaña
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('#tab-roles-permisos').click();
    await expect(page.locator('#btn-save-permissions')).toBeVisible();
    await expect(page.getByText('Homologar Catálogos con GLPI y Adoptar Áreas')).toBeVisible();

    guard.assertClean();
  });

  test('QA-MNT-04: Registro, normalización y renderizado de # Caso GLPI opcional en Mantenimiento', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page);
    const api = await loginAndCaptureApi(page, '/maintenance');
    const world = await ensureE2EWorld(api);

    const activo = await createActivoApi(api, {
      tipoActivoId: world.tipoNoSim.id,
      locationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      areaId: world.areaA.id,
    });

    await page.reload({ waitUntil: 'networkidle' });

    const ticketNum = `55${Date.now().toString().slice(-4)}`;
    await page.locator('button:has-text("+ Abrir Ficha")').first().click();
    const maintDrawer = page.locator('app-maintenance-drawer');
    await expect(maintDrawer.locator('.fixed.inset-0')).toBeVisible();
    await page.waitForTimeout(350);

    const createForm = page.locator('app-maintenance-create-form');
    const selects = createForm.locator('select');
    await selects.nth(0).selectOption(activo.id);
    await selects.nth(1).selectOption('INTERNO');
    await selects.nth(2).selectOption('CORRECTIVO');
    await createForm.locator('input[placeholder*="Carlos"]').fill('Ing. QA GLPI');
    await createForm.locator('input[type="number"]').fill('95000');
    await createForm.locator('input[placeholder*="55332"]').fill(`#${ticketNum}`);

    const openBtn = createForm.locator('button:has-text("Abrir Ficha de Mantenimiento")');
    await openBtn.scrollIntoViewIfNeeded();
    await openBtn.click({ force: true });

    await expect(maintDrawer).toContainText('Ficha de mantenimiento abierta con éxito', { timeout: 10000 });
    await maintDrawer.locator('.fixed.inset-0').click({ force: true });
    await expect(maintDrawer.locator('.fixed.inset-0')).toBeHidden({ timeout: 5000 });

    // Confirmar normalización en BD (sin '#') y badge visible en listado
    const mntListRes = await api.get<any[]>('/maintenance');
    expect(mntListRes.ok).toBeTruthy();
    const createdReport = (mntListRes.data || []).find((r) => r.activoId === activo.id);
    expect(createdReport).toBeTruthy();
    expect(createdReport.glpiTicketNumber).toBe(ticketNum);

    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.getByText(`GLPI #${ticketNum}`).first()).toBeVisible({ timeout: 10000 });

    // Gestionar en UI y cerrar ficha sintética para liberar el activo de prueba
    const mntRow = page.locator('tbody tr').filter({ hasText: activo.placa }).first();
    await mntRow.locator('button:has-text("Gestionar")').click();
    await expect(page.locator('app-maintenance-info-card')).toContainText(`#${ticketNum}`);

    const workflow = page.locator('app-maintenance-workflow-actions');
    await workflow.locator('textarea[placeholder*="problema detectado"]').fill('Diagnóstico E2E OK [QA-MNT-04]');
    await workflow.locator('button:has-text("Iniciar Reparación")').click();
    await expect(workflow.locator('button:has-text("Finalizar y Cerrar")')).toBeVisible({ timeout: 8000 });

    await workflow.locator('textarea[placeholder*="hizo al dispositivo"]').fill('Validación # Caso GLPI completa');
    await workflow.locator('label:has-text("Costo Final")').locator('..').locator('input[type="number"]').fill('95000');
    await workflow.locator('label:has-text("Resultado Final")').locator('..').locator('select').selectOption('REPARADO');
    await workflow.locator('button:has-text("Finalizar y Cerrar")').click();
    await page.waitForTimeout(800);

    guard.assertClean();
  });

  test('QA-GLPI-01..04: Evaluación dry_run, Diff en /glpi-sync, candado anti-escritura y aislamiento RBAC multi-rol', async ({ page, request }) => {
    const guard = attachZeroToleranceGuard(page, false);
    const superApi = await loginAndCaptureApi(page, '/glpi-sync');
    const world = await ensureE2EWorld(superApi);

    const adminOpToken = await getRealmToken(request, 'e2e_admin_op', 'E2ePass123!');
    const consultorToken = await getRealmToken(request, 'e2e_consultor', 'E2ePass123!');
    const adminOpApi = createApiClient(request, adminOpToken);
    const consultorApi = createApiClient(request, consultorToken);

    // 1. Verificar estado de integración y coherencia con la Matriz Dinámica RBAC
    const statusRes = await superApi.get<any>('/glpi/status');
    expect(statusRes.ok).toBeTruthy();
    expect(['disabled', 'dry_run', 'supervised']).toContain(statusRes.data.mode);

    const initialMatrixRes = await superApi.get<any>('/role-permissions');
    const adminCanViewGlpi = Boolean(initialMatrixRes.data.matrix.admin['glpi:view_sync']);

    // admin operativo NO debe tener acceso a homologación (glpi:manage_mappings = false)
    const denyAdminCatalogs = await adminOpApi.get('/glpi/catalogs');
    expect(denyAdminCatalogs.status).toBe(403);
    const denyAdminAdopt = await adminOpApi.post('/glpi/mappings/area/adopt-from-glpi', {
      glpiGroupId: 999999,
      glpiGroupName: 'NO AUTORIZADO',
    });
    expect(denyAdminAdopt.status).toBe(403);

    // admin operativo responde conforme a su permiso glpi:view_sync en la matriz activa
    const adminStatusRes = await adminOpApi.get('/glpi/status');
    expect(adminStatusRes.ok).toBe(adminCanViewGlpi);
    if (!adminCanViewGlpi) {
      expect(adminStatusRes.status).toBe(403);
    }

    // consultor NO puede aprobar ni evaluar en lote
    const denyConsultorBatch = await consultorApi.post('/glpi/proposals/evaluate-batch', { limit: 5 });
    expect(denyConsultorBatch.status).toBe(403);

    // Verificar que con glpi:view_sync apagado para consultor, /api/glpi/status responde 403 (y restaurar snapshot exacto)
    const initialConsultorPerms = { ...initialMatrixRes.data.matrix.consultor };
    try {
      await superApi.put('/role-permissions/consultor', {
        permissions: { ...initialConsultorPerms, 'glpi:view_sync': false },
      });
      const denyConsultorStatus = await consultorApi.get('/glpi/status');
      expect(denyConsultorStatus.status).toBe(403);
    } finally {
      await superApi.put('/role-permissions/consultor', { permissions: initialConsultorPerms });
    }

    // 2. Crear activo sintético 99xx-... y evaluar en modo solo lectura desde /glpi-sync
    const activo = await createActivoApi(superApi, {
      tipoActivoId: world.tipoNoSim.id,
      locationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      areaId: world.areaA.id,
      serial: uniqueSerial('GLPI-QA'),
    });

    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.getByText('Supervisión e Integración GLPI 10')).toBeVisible();

    await page.locator('input[placeholder*="1528-003836"]').fill(activo.placa);
    await page.getByRole('button', { name: 'Evaluar Placa' }).click();

    await expect(page.locator('span.font-mono', { hasText: activo.placa }).first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Valor Actual en GLPI (Snapshot)')).toBeVisible();

    if (statusRes.data.mode !== 'supervised') {
      const btnLocked = page.getByRole('button', { name: /Bloqueado en Modo/i }).first();
      await expect(btnLocked).toBeDisabled();
    }

    // 3. Descartar propuesta sintética creada para no dejar ruido en bandeja
    const btnReject = page.getByRole('button', { name: 'Descartar Propuesta' }).first();
    await expect(btnReject).toBeVisible();
    await btnReject.click();
    await expect(page.getByText(/Propuesta descartada para la placa/i)).toBeVisible({ timeout: 10000 });

    guard.assertClean();
  });
});
