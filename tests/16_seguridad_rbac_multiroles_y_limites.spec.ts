import { test, expect, APIRequestContext, Browser } from '@playwright/test';
import {
  API_BASE,
  attachZeroToleranceGuard,
  createActivoApi,
  createApiClient,
  ensureE2EWorld,
  loginAndCaptureApi,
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
  expect(res.ok(), `Error autenticando usuario ${username} en Keycloak: ${res.status()} ${await res.text()}`).toBeTruthy();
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

  // 1. Asegurar que el rol exista en el realm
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

  // 2. Buscar o crear usuario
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
    const createdList = await retry.json();
    userId = createdList[0].id;
  }

  // 3. Fijar contraseña no temporal
  const pwdRes = await request.put(`${KEYCLOAK_BASE}/admin/realms/${REALM}/users/${userId}/reset-password`, {
    headers,
    data: { type: 'password', value: password, temporary: false },
  });
  expect(pwdRes.ok()).toBeTruthy();

  // 4. Dejar exactamente el rol indicado (limpiando otros roles de negocio para aislamiento estricto)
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

async function loginIsolatedBrowser(browser: Browser, targetPath: string, username: string, password: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(targetPath);
  await page.waitForTimeout(800);

  const usernameInput = page.locator('#username, input[name="username"]').first();
  if (await usernameInput.isVisible({ timeout: 6000 }).catch(() => false)) {
    await usernameInput.fill(username);
    await page.locator('#password, input[name="password"]').first().fill(password);
    await page.locator('#kc-login, button[type="submit"], input[type="submit"]').first().click();
  }
  await page.waitForURL((url) => !url.toString().includes('8180') && !url.toString().includes('openid-connect'), {
    timeout: 15000,
  });
  await page.waitForLoadState('networkidle');
  return { ctx, page };
}

test.describe('Seguridad Avanzada — Multi-Rol Keycloak, Guards UI, Swagger, Archivos y Rate Limiting', () => {
  test.beforeAll(async ({ request }) => {
    const adminToken = await getKeycloakAdminToken(request);
    await ensureKeycloakUserWithRole(request, adminToken, 'e2e_admin_op', 'E2ePass123!', 'admin');
    await ensureKeycloakUserWithRole(request, adminToken, 'e2e_coordinador', 'E2ePass123!', 'coordinador');
    await ensureKeycloakUserWithRole(request, adminToken, 'e2e_tecnico', 'E2ePass123!', 'tecnico');
    await ensureKeycloakUserWithRole(request, adminToken, 'e2e_auxiliar', 'E2ePass123!', 'auxiliar_inventario');
    await ensureKeycloakUserWithRole(request, adminToken, 'e2e_consultor', 'E2ePass123!', 'consultor');
  });

  test('QA-SEC-03: Bloqueo Swagger /api-docs exclusivo super_admin, RBAC API dinámico y enmascaramiento precioCompra', async ({ page, request }) => {
    const guard = attachZeroToleranceGuard(page, false);
    const superApi = await loginAndCaptureApi(page, '/');
    const consultorToken = await getRealmToken(request, 'e2e_consultor', 'E2ePass123!');
    const adminOpToken = await getRealmToken(request, 'e2e_admin_op', 'E2ePass123!');
    const coordToken = await getRealmToken(request, 'e2e_coordinador', 'E2ePass123!');

    const consultorApi = createApiClient(request, consultorToken);
    const coordApi = createApiClient(request, coordToken);

    try {
      // 1. Swagger /api-docs.json bloqueado sin token (403), para consultor (403) y para admin operativo (403)
      const unauthSw = await request.get('http://localhost:3000/api-docs.json');
      expect([401, 403]).toContain(unauthSw.status());

      const consSw = await request.get('http://localhost:3000/api-docs.json', {
        headers: { Authorization: `Bearer ${consultorToken}` },
      });
      expect(consSw.status()).toBe(403);

      const admSw = await request.get('http://localhost:3000/api-docs.json', {
        headers: { Authorization: `Bearer ${adminOpToken}` },
      });
      expect(admSw.status()).toBe(403);

      const superSw = await request.get('http://localhost:3000/api-docs.json', {
        headers: { Authorization: `Bearer ${superApi.token}` },
      });
      expect(superSw.status()).toBe(200);
      const spec = await superSw.json();
      expect(spec.openapi).toBe('3.0.0');

      // 1b. Emisión de sesión Swagger 1-clic: bloqueada para admin operativo, funcional y single-use para super_admin
      const denyDocsSession = await request.post(`${API_BASE}/docs/session`, {
        headers: { Authorization: `Bearer ${adminOpToken}` },
      });
      expect(denyDocsSession.status()).toBe(403);

      await page.goto('/catalogs', { waitUntil: 'networkidle' });
      const swaggerBtn = page.locator('#btn-open-swagger');
      await expect(swaggerBtn).toBeVisible({ timeout: 8000 });
      const [docsPage] = await Promise.all([
        page.context().waitForEvent('page'),
        swaggerBtn.click(),
      ]);
      await expect(docsPage).toHaveURL(/\/api\/docs\/$/, { timeout: 10000 });
      await docsPage.waitForLoadState('networkidle');
      await expect(docsPage.locator('text=Inventory System API').first()).toBeVisible({ timeout: 10000 });
      await docsPage.close();

      // 2. Consultor no puede crear activos ni registrar movimientos y no ve precioCompra
      const denyActivo = await consultorApi.post('/activos', { placa: '9999-000001' });
      expect(denyActivo.status).toBe(403);

      const denyMov = await consultorApi.post('/movements', { type: 'TRASLADO_REGIONAL', activoIds: [] });
      expect(denyMov.status).toBe(403);

      const activosSuper = await superApi.get<any[]>('/activos');
      const activosCons = await consultorApi.get<any[]>('/activos');
      expect(activosSuper.ok).toBeTruthy();
      expect(activosCons.ok).toBeTruthy();
      if (Array.isArray(activosCons.data) && activosCons.data.length > 0) {
        expect(activosCons.data[0].precioCompra).toBeUndefined();
      }

      // 3. Cambio dinámico en matriz RBAC apaga locations:manage para coordinador en tiempo real -> 403
      const matRes = await superApi.get('/role-permissions');
      const coordPerms = { ...matRes.data.matrix.coordinador, 'locations:manage': false };
      const updRes = await superApi.put('/role-permissions/coordinador', { permissions: coordPerms });
      expect(updRes.ok).toBeTruthy();

      const denyLoc = await coordApi.post('/locations', { nombre: 'SEDE BLOQUEADA RBAC', code: 'E2E-RBAC-BLOCK' });
      expect(denyLoc.status).toBe(403);
    } finally {
      await superApi.post('/role-permissions/reset', {});
    }

    guard.assertClean();
  });

  test('QA-SEC-02: Guards UI multi-rol reales (adminGuard, maintenanceGuard y simCardGuard)', async ({ page, browser }) => {
    const superApi = await loginAndCaptureApi(page, '/');

    try {
      // 1. Auxiliar de Inventario: maintenance:view = false, catalogs:access = false, activos:create = false
      const auxSession = await loginIsolatedBrowser(browser, '/products', 'e2e_auxiliar', 'E2ePass123!');
      try {
        await expect(auxSession.page.locator('button:has-text("Nuevo Activo")')).toHaveCount(0);

        await auxSession.page.goto('/maintenance', { waitUntil: 'networkidle' });
        await expect(auxSession.page).toHaveURL(/\/products$/);

        await auxSession.page.goto('/catalogs', { waitUntil: 'networkidle' });
        await expect(auxSession.page).toHaveURL(/\/$/);
      } finally {
        await auxSession.ctx.close();
      }

      // 2. Consultor con sim_cards:view desactivado temporalmente -> simCardGuard redirige a /products
      const matRes = await superApi.get('/role-permissions');
      await superApi.put('/role-permissions/consultor', {
        permissions: { ...matRes.data.matrix.consultor, 'sim_cards:view': false },
      });

      const consSession = await loginIsolatedBrowser(browser, '/sim-cards', 'e2e_consultor', 'E2ePass123!');
      try {
        await expect(consSession.page).toHaveURL(/\/products$/);
      } finally {
        await consSession.ctx.close();
      }
    } finally {
      await superApi.post('/role-permissions/reset', {});
    }
  });

  test('QA-SEC-05: Seguridad de carga de archivos en UI (>5MB) y API (>10MB, Magic Bytes y Path Traversal)', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page, false);
    const superApi = await loginAndCaptureApi(page, '/movements?new=1');

    // 1. API: Archivo > 10 MB debe rechazarse con HTTP 400
    const pdfHeader = Buffer.from('%PDF-1.4\n');
    const filler = Buffer.alloc(10 * 1024 * 1024 + 512 * 1024, 0x41);
    const oversizedBase64 = Buffer.concat([pdfHeader, filler]).toString('base64');

    const overRes = await superApi.post('/files/upload', {
      base64: `data:application/pdf;base64,${oversizedBase64}`,
      fileName: 'archivo_pesado.pdf',
      folder: 'soportes',
    });
    expect(overRes.status).toBe(400);
    expect(String(overRes.data?.message || '')).toMatch(/tamaño máximo|10\s*MB/i);

    // 2. API: Path Traversal en carpeta destino debe rechazarse con HTTP 400
    const travRes = await superApi.post('/files/upload', {
      base64: `data:application/pdf;base64,${Buffer.from('%PDF-1.4\n%%EOF').toString('base64')}`,
      fileName: 'acta.pdf',
      folder: '../../etc/cron.d',
    });
    expect(travRes.status).toBe(400);

    // 3. API: PHP disfrazado de .pdf debe rechazarse por Magic Bytes con HTTP 400
    const phpFake = await superApi.post('/files/upload', {
      base64: `data:application/pdf;base64,${Buffer.from('<?php system($_GET["c"]); ?>').toString('base64')}`,
      fileName: 'malicioso.pdf',
      folder: 'soportes',
    });
    expect(phpFake.status).toBe(400);

    // 4. UI: Formulario de Movimientos bloquea archivo > 5 MB antes de subirlo
    await expect(page.locator('app-movement-create-form')).toBeVisible({ timeout: 10000 });
    const uploadInput = page.locator('app-movement-document-upload input[type="file"]').first();
    await expect(uploadInput).toBeAttached();
    const bigUiBuf = Buffer.concat([pdfHeader, Buffer.alloc(5 * 1024 * 1024 + 256 * 1024, 0x42)]);
    await uploadInput.setInputFiles({
      name: 'soporte_6mb.pdf',
      mimeType: 'application/pdf',
      buffer: bigUiBuf,
    });
    await expect(page.locator('app-movement-create-form')).toContainText(/no puede superar los 5\s*MB|5MB/i, { timeout: 5000 });

    guard.assertClean();
  });

  test('QA-SEC-06: Rate Limiting (429 Too Many Requests) en /api/telemetry/admin-auth al superar 5 intentos', async ({ page, request }) => {
    const guard = attachZeroToleranceGuard(page, false);
    const superApi = await loginAndCaptureApi(page, '/');

    for (let i = 1; i <= 5; i++) {
      const attempt = await request.post(`${API_BASE}/telemetry/admin-auth`, {
        headers: { Authorization: `Bearer ${superApi.token}` },
        data: { password: '__wrong_e2e_password__' },
      });
      expect(attempt.status(), `Intento ${i} debe fallar con 401`).toBe(401);
      expect(attempt.headers()['ratelimit-limit']).toBe('5');
    }

    const blocked = await request.post(`${API_BASE}/telemetry/admin-auth`, {
      headers: { Authorization: `Bearer ${superApi.token}` },
      data: { password: '__wrong_e2e_password__' },
    });
    expect(blocked.status()).toBe(429);
    expect(blocked.headers()['ratelimit-remaining']).toBe('0');
    const body = await blocked.json();
    expect(body.statusCode).toBe(429);
    expect(body.retryAfterSeconds).toBeGreaterThan(0);

    guard.assertClean();
  });

  test('RBAC-TEL-01: Permiso granular telemetry:enroll (Opción B) en API y UI para tecnico vs coordinador', async ({ page, request, browser }) => {
    const guard = attachZeroToleranceGuard(page, false);
    const superApi = await loginAndCaptureApi(page, '/catalogs');
    const world = await ensureE2EWorld(superApi);

    await superApi.put(`/activos/types/${world.tipoSim.id}`, {
      admiteTelemetria: true,
      admiteSim: true,
      estado: 'ACTIVO',
    });

    const activo = await createActivoApi(superApi, {
      tipoActivoId: world.tipoSim.id,
      locationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      areaId: world.areaA.id,
    });

    // 1. Verificar API directa: coordinador recibe 403, tecnico recibe 201
    const coordToken = await getRealmToken(request, 'e2e_coordinador', 'E2ePass123!');
    const tecnicoToken = await getRealmToken(request, 'e2e_tecnico', 'E2ePass123!');

    const coordRes = await request.post(`${API_BASE}/telemetry/devices/${activo.id}/enrollment-ticket`, {
      headers: { Authorization: `Bearer ${coordToken}` },
      data: {},
    });
    expect(coordRes.status()).toBe(403);

    const tecnicoRes = await request.post(`${API_BASE}/telemetry/devices/${activo.id}/enrollment-ticket`, {
      headers: { Authorization: `Bearer ${tecnicoToken}` },
      data: {},
    });
    expect(tecnicoRes.status()).toBe(201);

    // 2. Verificar UI en /products: coordinador NO ve botón Enrolar; tecnico SÍ lo ve
    const coordSession = await loginIsolatedBrowser(browser, '/products', 'e2e_coordinador', 'E2ePass123!');
    try {
      const search = coordSession.page.locator('input[placeholder="Buscar por placa, serial, modelo..."]');
      await expect(search).toBeVisible({ timeout: 10000 });
      await search.fill(activo.placa);
      await coordSession.page.waitForTimeout(450);
      await coordSession.page.locator(`tbody tr span:has-text("${activo.placa}")`).first().click();
      const panel = coordSession.page.locator('app-activo-telemetry-panel');
      await expect(panel).toBeVisible({ timeout: 10000 });
      await expect(panel.locator('button:has-text("Enrolar")')).toHaveCount(0);
    } finally {
      await coordSession.ctx.close();
    }

    const tecSession = await loginIsolatedBrowser(browser, '/products', 'e2e_tecnico', 'E2ePass123!');
    try {
      const search = tecSession.page.locator('input[placeholder="Buscar por placa, serial, modelo..."]');
      await expect(search).toBeVisible({ timeout: 10000 });
      await search.fill(activo.placa);
      await tecSession.page.waitForTimeout(450);
      await tecSession.page.locator(`tbody tr span:has-text("${activo.placa}")`).first().click();
      const panel = tecSession.page.locator('app-activo-telemetry-panel');
      await expect(panel).toBeVisible({ timeout: 10000 });
      await expect(panel.locator('button:has-text("Enrolar")')).toBeVisible();
    } finally {
      await tecSession.ctx.close();
    }

    guard.assertClean();
  });
});
