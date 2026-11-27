import { expect, Page, APIRequestContext } from '@playwright/test';
import * as path from 'path';
import * as fs from 'fs';

export const API_BASE = 'http://localhost:3000/api';
export const FIXTURES_DIR = path.join(__dirname, '..', 'fixtures');
export const FIXTURE_PDF = path.join(FIXTURES_DIR, 'comodato_test.pdf');
export const FIXTURE_PNG = path.join(FIXTURES_DIR, 'guia_despacho_test.png');
export const FIXTURE_JPG = path.join(FIXTURES_DIR, 'recepcion_test.jpg');
export const FIXTURE_FAKE_PDF = path.join(FIXTURES_DIR, 'falso_disfrazado.pdf');

const NO_APLICA_AREA_ID = '8b8b9c8c-1e2a-43cf-8a27-024848bb0000';

let seqCounter = Math.floor(Math.random() * 900) + 100;
function nextSeq(): number {
  seqCounter += 1;
  return seqCounter;
}

export function uniquePlaca(): string {
  const randHead = String(Math.floor(100 + Math.random() * 899));
  const seqTail = String(nextSeq() % 1000).padStart(3, '0');
  const prefix = String(9900 + Math.floor(Math.random() * 99));
  return `${prefix}-${randHead}${seqTail}`;
}

export function uniqueSerial(tag = 'E2E'): string {
  const rand = Math.floor(1000 + Math.random() * 8999);
  return `${tag}-${Date.now().toString().slice(-6)}-${rand}-${nextSeq()}`;
}

export function uniquePhone(): string {
  const randMid = String(Math.floor(1000 + Math.random() * 8999));
  const seqTail = String(nextSeq() % 1000).padStart(3, '0');
  return `399${randMid}${seqTail}`;
}

export function uniqueIccid(): string {
  const ts = String(Date.now()).slice(-7);
  const tail = String(nextSeq()).padStart(6, '0').slice(-6);
  return `895799${ts}${tail}`; // 19 dígitos estándar ITU-T E.118
}

export interface ApiClient {
  token: string;
  get<T = any>(path: string): Promise<{ status: number; ok: boolean; data: T }>;
  post<T = any>(path: string, body: any): Promise<{ status: number; ok: boolean; data: T }>;
  put<T = any>(path: string, body: any): Promise<{ status: number; ok: boolean; data: T }>;
  patch<T = any>(path: string, body?: any): Promise<{ status: number; ok: boolean; data: T }>;
}

export function createApiClient(request: APIRequestContext, token: string): ApiClient {
  const exec = async (method: 'GET' | 'POST' | 'PUT' | 'PATCH', endpoint: string, body?: any) => {
    const url = endpoint.startsWith('http') ? endpoint : `${API_BASE}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;
    const res = await request.fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      data: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { status: res.status(), ok: res.ok(), data };
  };

  return {
    token,
    get: (p) => exec('GET', p),
    post: (p, b) => exec('POST', p, b),
    put: (p, b) => exec('PUT', p, b),
    patch: (p, b) => exec('PATCH', p, b),
  };
}

/**
 * Inicia sesión en Keycloak con el usuario admin de pruebas (`testuser`)
 * y captura el JWT Bearer real interceptando las peticiones Angular -> API.
 */
export async function loginAndCaptureApi(page: Page, targetPath = '/movements'): Promise<ApiClient> {
  let capturedToken = '';

  const tokenListener = (req: any) => {
    const auth = req.headers()['authorization'] || req.headers()['Authorization'];
    if (auth && auth.startsWith('Bearer ') && req.url().includes('/api/')) {
      capturedToken = auth.replace(/^Bearer\s+/i, '');
    }
  };
  page.on('request', tokenListener);

  await page.goto(targetPath);
  await page.waitForTimeout(1000);

  const usernameInput = page.locator('#username, input[name="username"]').first();
  if (await usernameInput.isVisible()) {
    await usernameInput.fill('testuser');
    await page.locator('#password, input[name="password"]').first().fill('123456');
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'networkidle' }).catch(() => {}),
      page.locator('#kc-login, input[type="submit"], button[type="submit"]').first().click(),
    ]);
    await page.waitForTimeout(1500);
  }

  if (!page.url().includes(targetPath)) {
    await page.goto(targetPath);
  }

  await page.waitForSelector('app-sidebar, nav, h2', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(1200);

  if (!capturedToken) {
    // Recargar para asegurar que alguna llamada API emita el header Bearer
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(1000);
  }

  page.off('request', tokenListener);
  if (!capturedToken) {
    throw new Error('No se pudo capturar el token JWT Bearer después de autenticar en Keycloak.');
  }

  return createApiClient(page.request, capturedToken);
}

/**
 * Vigilante de tolerancia cero contra errores JS, excepciones de página y errores HTTP >= 500.
 */
export function attachZeroToleranceGuard(page: Page, allowHttp4xx = true) {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const serverErrors: string[] = [];

  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      // Ignorar errores esperados de consola solo cuando se prueban casos negativos 4xx
      if (!allowHttp4xx || !/400|403|404|Failed to load resource/i.test(txt)) {
        consoleErrors.push(txt);
      }
    }
  });
  page.on('response', (res) => {
    if (res.url().includes('/api/')) {
      const st = res.status();
      if (st >= 500 || (!allowHttp4xx && st >= 400)) {
        serverErrors.push(`${st} ${res.request().method()} ${res.url()}`);
      }
    }
  });

  return {
    assertClean: () => {
      expect(pageErrors, `Excepciones JS inesperadas: ${pageErrors.join(' | ')}`).toEqual([]);
      expect(consoleErrors, `Errores console.error inesperados: ${consoleErrors.join(' | ')}`).toEqual([]);
      expect(serverErrors, `Errores HTTP API inesperados: ${serverErrors.join(' | ')}`).toEqual([]);
    },
  };
}

export interface E2EWorld {
  tipoSim: { id: string; nombre: string };
  tipoNoSim: { id: string; nombre: string };
  areaA: { id: string; nombre: string };
  areaB: { id: string; nombre: string };
  bodegaA: { id: string; nombre: string; code: string };
  bodegaB: { id: string; nombre: string; code: string };
  oficinaC: { id: string; nombre: string; code: string };
  proveedorD: { id: string; nombre: string; code: string };
  respBodegaA: { id: string; nombre: string };
  respBodegaAAreaB: { id: string; nombre: string };
  respBodegaB: { id: string; nombre: string };
  respOficinaC: { id: string; nombre: string };
  respProveedorD: { id: string; nombre: string };
}

let cachedWorld: E2EWorld | null = null;
const WORLD_CACHE_FILE = path.join(__dirname, '..', 'test-results', '.e2e-world-cache.json');

/**
 * Crea o reutiliza catálogos E2E aislados para ejecutar pruebas de movimientos sin tocar datos reales.
 * Cachea en memoria y disco para no saturar el apiGeneralRateLimiter (300 req / 15 min).
 */
export async function ensureE2EWorld(api: ApiClient): Promise<E2EWorld> {
  if (cachedWorld) {
    return cachedWorld;
  }
  try {
    if (fs.existsSync(WORLD_CACHE_FILE)) {
      const stat = fs.statSync(WORLD_CACHE_FILE);
      if (Date.now() - stat.mtimeMs < 30 * 60 * 1000) {
        const parsed = JSON.parse(fs.readFileSync(WORLD_CACHE_FILE, 'utf-8'));
        if (parsed?.tipoSim?.id && parsed?.bodegaA?.id && parsed?.respBodegaA?.id) {
          cachedWorld = parsed;
          return cachedWorld!;
        }
      }
    }
  } catch {
    // Re-consultar si caché corrupta
  }

  // 1. Cargos (evitar CONTRATISTA para no requerir doc/expedición obligatorios)
  const cargosRes = await api.get<any[]>('/cargos');
  expect(cargosRes.ok, `Error GET /cargos (${cargosRes.status}): ${JSON.stringify(cargosRes.data)}`).toBeTruthy();
  let cargo = (cargosRes.data || []).find(
    (c) => c.estado === 'ACTIVO' && String(c.nombre).toUpperCase() !== 'CONTRATISTA'
  );
  if (!cargo) {
    const createdCargo = await api.post('/cargos', { nombre: 'Auxiliar E2E', estado: 'ACTIVO' });
    expect(createdCargo.ok, `Error POST /cargos: ${JSON.stringify(createdCargo.data)}`).toBeTruthy();
    cargo = createdCargo.data;
  }

  // 2. Áreas (2 áreas activas para soportar TRASLADO_AREA dentro de Bodega A)
  const areasRes = await api.get<any[]>('/areas');
  expect(areasRes.ok, `Error GET /areas (${areasRes.status}): ${JSON.stringify(areasRes.data)}`).toBeTruthy();
  const activeAreas = (areasRes.data || []).filter(
    (a) => a.estado === 'ACTIVO' && a.id !== NO_APLICA_AREA_ID
  );
  let areaA = activeAreas.find((a) => a.code === '9901') || activeAreas[0];
  let areaB = activeAreas.find((a) => a.code === '9902') || activeAreas[1];

  if (!areaA) {
    const r = await api.post('/areas', { code: '9901', nombre: 'E2E Soporte TI', estado: 'ACTIVO' });
    expect(r.ok, `Error POST /areas 9901: ${JSON.stringify(r.data)}`).toBeTruthy();
    areaA = r.data;
  }
  if (!areaB || areaB.id === areaA.id) {
    const r = await api.post('/areas', { code: '9902', nombre: 'E2E Operaciones', estado: 'ACTIVO' });
    expect(r.ok, `Error POST /areas 9902: ${JSON.stringify(r.data)}`).toBeTruthy();
    areaB = r.data;
  }

  // 3. Tipos de Activo (1 admiteSim=true, 1 admiteSim=false)
  const tiposRes = await api.get<any[]>('/activos/types');
  const allTipos = tiposRes.data || [];
  let tipoSim = allTipos.find((t) => String(t.nombre).toLowerCase() === 'e2e smartphone sim');
  if (!tipoSim) {
    const r = await api.post('/activos/types', {
      nombre: 'E2E Smartphone SIM',
      estado: 'ACTIVO',
      admiteSoftware: true,
      admiteTelemetria: true,
      admiteSim: true,
    });
    expect(r.ok, `Error creando tipoSim: ${JSON.stringify(r.data)}`).toBeTruthy();
    tipoSim = r.data;
  } else if (!tipoSim.admiteSim || tipoSim.estado !== 'ACTIVO') {
    const r = await api.put(`/activos/types/${tipoSim.id}`, { estado: 'ACTIVO', admiteSim: true });
    expect(r.ok, `Error actualizando tipoSim: ${JSON.stringify(r.data)}`).toBeTruthy();
    tipoSim = r.data;
  }

  let tipoNoSim = allTipos.find((t) => String(t.nombre).toLowerCase() === 'e2e impresora nosim');
  if (!tipoNoSim) {
    const r = await api.post('/activos/types', {
      nombre: 'E2E Impresora NoSIM',
      estado: 'ACTIVO',
      admiteSoftware: false,
      admiteTelemetria: false,
      admiteSim: false,
    });
    expect(r.ok, `Error creando tipoNoSim: ${JSON.stringify(r.data)}`).toBeTruthy();
    tipoNoSim = r.data;
  } else if (tipoNoSim.admiteSim || tipoNoSim.estado !== 'ACTIVO') {
    const r = await api.put(`/activos/types/${tipoNoSim.id}`, { estado: 'ACTIVO', admiteSim: false });
    expect(r.ok, `Error actualizando tipoNoSim: ${JSON.stringify(r.data)}`).toBeTruthy();
    tipoNoSim = r.data;
  }

  // 4. Sedes E2E (Bodega A, Bodega B, Oficina C, Proveedor D)
  const ensureLoc = async (code: string, nombre: string, tipo: string, areaIds: string[]) => {
    const locsRes = await api.get<any[]>('/locations');
    const existing = (locsRes.data || []).find((l) => l.code === code);
    if (existing) return existing;
    const created = await api.post('/locations', {
      code,
      nombre,
      ciudad: 'Bogotá D.C.',
      coordenadas: '4.60971,-74.08175',
      tipo,
      estado: 'ACTIVO',
      responsibleIds: [],
      areaIds,
    });
    return created.data;
  };

  const bodegaA = await ensureLoc('E2E-BOD-A', 'E2E Bodega Origen TI', 'PUNTO_TI', [areaA.id, areaB.id]);
  const bodegaB = await ensureLoc('E2E-BOD-B', 'E2E Bodega Destino TI', 'PUNTO_TI', [areaA.id]);
  const oficinaC = await ensureLoc('E2E-OFI-C', 'E2E Oficina Destino', 'OFICINA_PROPIA', [areaA.id]);
  const proveedorD = await ensureLoc('E2E-PROV-D', 'E2E Taller Proveedor', 'PROVEEDOR', [areaA.id]);

  // 5. Responsables E2E asignados a cada sede
  const ensureResp = async (nombre: string, email: string, areaId: string, locIds: string[]) => {
    const respsRes = await api.get<any[]>('/responsibles');
    let existing = (respsRes.data || []).find((r) => r.nombre === nombre);
    if (!existing) {
      const created = await api.post('/responsibles', {
        nombre,
        email,
        telefono: '3000000001',
        estado: 'ACTIVO',
        area: areaId,
        cargo: cargo.id,
        locationIds: locIds,
      });
      existing = created.data;
    } else {
      const currentLocIds: string[] = existing.locationIds || [];
      const merged = Array.from(new Set([...currentLocIds, ...locIds]));
      if (merged.length !== currentLocIds.length || existing.area?.id !== areaId || existing.estado !== 'ACTIVO') {
        const updated = await api.put(`/responsibles/${existing.id}`, {
          estado: 'ACTIVO',
          area: areaId,
          locationIds: merged,
        });
        existing = updated.data;
      }
    }
    return existing;
  };

  const respBodegaA = await ensureResp('E2E Custodio Bodega A', 'e2e.bodega.a@flm.local', areaA.id, [bodegaA.id]);
  const respBodegaAAreaB = await ensureResp('E2E Custodio Area B', 'e2e.area.b@flm.local', areaB.id, [bodegaA.id]);
  const respBodegaB = await ensureResp('E2E Custodio Bodega B', 'e2e.bodega.b@flm.local', areaA.id, [bodegaB.id]);
  const respOficinaC = await ensureResp('E2E Custodio Oficina C', 'e2e.oficina.c@flm.local', areaA.id, [oficinaC.id]);
  const respProveedorD = await ensureResp('E2E Tecnico Proveedor D', 'e2e.prov.d@flm.local', areaA.id, [proveedorD.id]);

  // Asegurar que las sedes también referencian a sus responsables para evitar advertencias UI
  const linkLocResp = async (loc: any, respIds: string[]) => {
    const existingIds: string[] = loc.responsibleIds || [];
    const merged = Array.from(new Set([...existingIds, ...respIds]));
    if (merged.length > existingIds.length) {
      await api.put(`/locations/${loc.code}`, { responsibleIds: merged });
    }
  };
  await linkLocResp(bodegaA, [respBodegaA.id, respBodegaAAreaB.id]);
  await linkLocResp(bodegaB, [respBodegaB.id]);
  await linkLocResp(oficinaC, [respOficinaC.id]);
  await linkLocResp(proveedorD, [respProveedorD.id]);

  cachedWorld = {
    tipoSim,
    tipoNoSim,
    areaA,
    areaB,
    bodegaA,
    bodegaB,
    oficinaC,
    proveedorD,
    respBodegaA,
    respBodegaAAreaB,
    respBodegaB,
    respOficinaC,
    respProveedorD,
  };
  try {
    fs.mkdirSync(path.dirname(WORLD_CACHE_FILE), { recursive: true });
    fs.writeFileSync(WORLD_CACHE_FILE, JSON.stringify(cachedWorld), 'utf-8');
  } catch {
    // No crítico si falla escritura de caché
  }
  return cachedWorld;
}

export async function createActivoApi(
  api: ApiClient,
  opts: {
    tipoActivoId: string;
    locationId: string;
    responsibleId: string;
    areaId: string;
    marca?: string;
    modelo?: string;
    placa?: string;
    serial?: string;
  }
) {
  const placa = opts.placa || uniquePlaca();
  const serial = opts.serial || uniqueSerial();
  const res = await api.post('/activos', {
    placa,
    tipoActivoId: opts.tipoActivoId,
    marca: opts.marca || 'Samsung',
    modelo: opts.modelo || 'Galaxy E2E',
    serial,
    estado: 'DISPONIBLE',
    fechaIngreso: new Date().toISOString().split('T')[0],
    locationId: opts.locationId,
    responsibleId: opts.responsibleId,
    areaId: opts.areaId,
    precioCompra: 850000,
  });
  expect(res.ok, `Error creando activo ${placa}: ${JSON.stringify(res.data)}`).toBeTruthy();
  return res.data;
}

export async function createSimApi(
  api: ApiClient,
  opts: {
    locationId: string;
    operador?: 'CLARO' | 'MOVISTAR' | 'TIGO' | 'WOM';
    numero?: string;
    iccid?: string;
  }
) {
  const numero = opts.numero || uniquePhone();
  const iccid = opts.iccid || uniqueIccid();
  const res = await api.post('/sim-cards', {
    numero,
    iccid,
    operador: opts.operador || 'MOVISTAR',
    estado: 'BODEGA',
    locationId: opts.locationId,
  });
  expect(res.ok, `Error creando SIM ${numero}: ${JSON.stringify(res.data)}`).toBeTruthy();
  return res.data;
}

/**
 * Busca y agrega un activo dentro de `app-movement-activo-section`.
 */
export async function addAssetInForm(page: Page, placa: string) {
  const searchInput = page.locator('app-movement-activo-section input[placeholder*="Placa, Serie, Marca o Modelo"]').first();
  await expect(searchInput).toBeVisible();
  await searchInput.click();
  await searchInput.fill(placa);
  const option = page.locator('app-movement-activo-section .cursor-pointer').filter({ hasText: placa }).first();
  await expect(option).toBeVisible({ timeout: 8000 });
  await option.click();
}

/**
 * Selecciona Ubicación Destino, Área (si existe) y Responsable Receptor en `app-movement-activo-section`.
 */
export async function fillActivoDestinationAndResponsible(
  page: Page,
  destNombre: string,
  responsibleNombre: string,
  areaNombre?: string
) {
  const section = page.locator('app-movement-activo-section');
  const destInput = section.locator('input[placeholder*="Código o Nombre de la Sede"]').first();
  if (await destInput.isEnabled()) {
    await destInput.click();
    await destInput.fill(destNombre);
    const destOption = section.locator('.cursor-pointer').filter({ hasText: destNombre }).first();
    await expect(destOption).toBeVisible({ timeout: 8000 });
    await destOption.click();
    await page.waitForTimeout(300);
  }

  // Área Destino (si hay select habilitado)
  const areaSelect = section.locator('label:has-text("Área Destino") + select:not([disabled])').first();
  if (await areaSelect.isVisible().catch(() => false)) {
    if (areaNombre) {
      await areaSelect.selectOption({ label: areaNombre });
    } else {
      const opts = await areaSelect.locator('option').allInnerTexts();
      if (opts.length > 1) {
        await areaSelect.selectOption({ index: 1 });
      }
    }
    await page.waitForTimeout(250);
  }

  // Responsable Receptor
  const respSelect = section.locator('label:has-text("Responsable Receptor")').locator('..').locator('select').first();
  await expect(respSelect).toBeVisible();
  const options = await respSelect.locator('option').all();
  for (const opt of options) {
    const txt = (await opt.innerText()).trim();
    if (txt.includes(responsibleNombre)) {
      const val = await opt.getAttribute('value');
      if (val) {
        await respSelect.selectOption(val);
        break;
      }
    }
  }
}

/**
 * Sube un soporte inicial en `app-movement-document-upload` dentro del formulario de creación.
 */
export async function uploadInitialSupportInForm(page: Page, filePath: string) {
  const uploadSection = page.locator('app-movement-document-upload');
  const fileInput = uploadSection.locator('input[type="file"]').first();
  await fileInput.setInputFiles(filePath);
  // Esperar que aparezca el badge del archivo cargado o enlace Ver/Descargar
  await expect(uploadSection.locator('a:has-text("Ver / Descargar")')).toBeVisible({ timeout: 15000 });
}

/**
 * Busca un movimiento en /movements y retorna la tarjeta `app-movement-item` que coincida con el texto.
 */
export async function openCreateMovementForm(page: Page) {
  const form = page.locator('app-movement-create-form');
  if (!(await form.isVisible().catch(() => false))) {
    const toggleBtn = page.locator('#btn-toggle-create-movement');
    if (await toggleBtn.isVisible().catch(() => false)) {
      await toggleBtn.click();
    }
  }
  await expect(form).toBeVisible({ timeout: 10000 });
}

export async function findMovementCard(page: Page, tab: 'PENDING' | 'HISTORY', searchKey: string, filterText?: string) {
  const cardsBtn = page.locator('button[title="Vista Tarjetas"]');
  if (await cardsBtn.isVisible().catch(() => false)) {
    await cardsBtn.click();
    await page.waitForTimeout(200);
  }
  const tabId = tab === 'PENDING' ? '#tab-movements-pending' : '#tab-movements-history';
  if (await page.locator(tabId).isVisible().catch(() => false)) {
    await page.locator(tabId).click();
  } else {
    const tabLabel = tab === 'PENDING' ? 'En Curso' : 'Histórico';
    await page.locator('button').filter({ hasText: tabLabel }).first().click();
  }
  await page.waitForTimeout(300);

  const searchInput = page.locator('input[placeholder*="Buscar placa, sede, responsable"]').first();
  await searchInput.fill(searchKey);
  await page.waitForTimeout(500);

  const card = filterText
    ? page.locator('app-movement-item').filter({ hasText: filterText }).first()
    : page.locator('app-movement-item').first();
  await expect(card).toBeVisible({ timeout: 10000 });
  return card;
}

/**
 * Despacha una tarjeta `PENDING` desactivando WhatsApp para no enviar mensajes reales en QA.
 */
export async function dispatchMovementCardInUI(
  page: Page,
  card: ReturnType<Page['locator']>,
  guiaFilePath?: string,
  comodatoFilePath?: string
) {
  await card.locator('button:has-text("Despachar Traslado")').click();
  const modal = page.locator('app-movement-action-modal');
  await expect(modal.locator('h3, h2, body').first()).toBeVisible();

  const fileInputs = modal.locator('app-movement-dispatch-view input[type="file"]');
  if (guiaFilePath) {
    await fileInputs.nth(0).setInputFiles(guiaFilePath);
    await expect(modal.locator('a:has-text("Ver / Descargar guía")')).toBeVisible({ timeout: 15000 });
  }
  if (comodatoFilePath) {
    const docInput = modal.locator('app-movement-dispatch-view input[type="file"]').last();
    await docInput.setInputFiles(comodatoFilePath);
    await expect(modal.locator('a:has-text("Ver / Descargar documento")')).toBeVisible({ timeout: 15000 });
  }

  // Asegurar toggle WhatsApp desactivado si el responsable tiene teléfono
  const waCheckbox = modal.locator('app-movement-dispatch-view input[type="checkbox"]');
  if (await waCheckbox.count() > 0 && await waCheckbox.isChecked()) {
    await waCheckbox.locator('..').click();
  }

  await modal.locator('button:has-text("Confirmar Despacho y Notificar")').click();
  await expect(modal.locator('button:has-text("Confirmar Despacho y Notificar")')).toBeHidden({ timeout: 10000 });
  await page.waitForTimeout(400);
}

/**
 * Confirma recepción desde el modal operativo en `/movements`.
 */
export async function receiveMovementCardInUI(
  page: Page,
  card: ReturnType<Page['locator']>,
  receiverNombre: string,
  evidFilePath?: string,
  overrideDestNombre?: string
) {
  await card.locator('button:has-text("Confirmar Recepción")').click();
  const modal = page.locator('app-movement-action-modal');
  const receiveView = modal.locator('app-movement-receive-view');
  await expect(receiveView).toBeVisible({ timeout: 8000 });

  // Responsable que recibe
  const respSelect = receiveView.locator('label:has-text("Responsable que recibe")').locator('..').locator('select');
  const respOpts = await respSelect.locator('option').all();
  for (const opt of respOpts) {
    const txt = (await opt.innerText()).trim();
    if (txt.includes(receiverNombre)) {
      const val = await opt.getAttribute('value');
      if (val) {
        await respSelect.selectOption(val);
        break;
      }
    }
  }

  // Sede real opcional
  if (overrideDestNombre) {
    const locSelect = receiveView.locator('label:has-text("Sede de Recepción real")').locator('..').locator('select');
    const locOpts = await locSelect.locator('option').all();
    for (const opt of locOpts) {
      const txt = (await opt.innerText()).trim();
      if (txt.includes(overrideDestNombre)) {
        const val = await opt.getAttribute('value');
        if (val) {
          await locSelect.selectOption(val);
          break;
        }
      }
    }
  }

  if (evidFilePath) {
    const evidInput = receiveView.locator('input[type="file"]').first();
    await evidInput.setInputFiles(evidFilePath);
    await expect(receiveView.locator('a:has-text("Ver / Descargar archivo")')).toBeVisible({ timeout: 15000 });
  }

  await modal.locator('button:has-text("Confirmar Recepción")').click();
  await expect(modal.locator('button:has-text("Confirmar Recepción")')).toBeHidden({ timeout: 10000 });
  await page.waitForTimeout(400);
}
