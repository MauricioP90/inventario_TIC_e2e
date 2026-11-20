import { test, expect } from '@playwright/test';
import {
  loginAndCaptureApi,
  attachZeroToleranceGuard,
  ensureE2EWorld,
  createActivoApi,
  createSimApi,
  findMovementCard,
  dispatchMovementCardInUI,
  receiveMovementCardInUI,
  FIXTURE_PDF,
  FIXTURE_PNG,
  FIXTURE_JPG,
  FIXTURE_FAKE_PDF,
  E2EWorld,
  ApiClient,
} from '../helpers/movements-e2e.helper';

test.describe('Movimientos — Magic Link Externo, Evidencias y Documentos Oficiales', () => {
  let api: ApiClient;
  let world: E2EWorld;

  test.beforeEach(async ({ page }) => {
    api = await loginAndCaptureApi(page, '/movements');
    world = await ensureE2EWorld(api);
  });

  async function extractMagicLinkFromCard(page: any, card: any): Promise<string> {
    await card.locator('button:has-text("Copiar Link")').click();
    const modal = page.locator('app-movement-magic-link-modal');
    const linkTextarea = modal.locator('textarea');
    await expect(linkTextarea).toBeVisible({ timeout: 6000 });
    const url = await linkTextarea.inputValue();
    expect(url).toContain('/public/receive/');
    // Cerrar modal de link
    await modal.locator('button:has-text("Cerrar")').click();
    await expect(linkTextarea).toBeHidden({ timeout: 5000 });
    return url;
  }

  test('MOV-ML-01 y MOV-ML-02: Recepción por Magic Link (incógnito) individual/grupal + token single-use + bloqueo PHP disfrazado', async ({ page, browser }) => {
    test.setTimeout(60000);
    const guard = attachZeroToleranceGuard(page);

    // 1) Individual: activo sin SIM en bodegaA -> traslado a bodegaB
    const aInd = await createActivoApi(api, { tipoActivoId: world.tipoNoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });
    const mInd = await api.post('/movements', {
      type: 'TRASLADO_REGIONAL',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaB.id,
      responsibleId: world.respBodegaB.id,
      activoIds: [aInd.id],
    });
    expect(mInd.ok).toBeTruthy();

    // 2) Grupal con SIM adherida: 2 activos + 1 SIM adherida a uno de ellos
    const g1 = await createActivoApi(api, { tipoActivoId: world.tipoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });
    const g2 = await createActivoApi(api, { tipoActivoId: world.tipoNoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });
    const sim = await createSimApi(api, { locationId: world.bodegaA.id, operador: 'CLARO' });
    const mSim = await api.post('/movements', {
      type: 'SIM_ASIGNACION',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      activoIds: [g1.id],
      simCardIds: [sim.id],
      observations: 'Adhesión previa a magic link [MOV-ML-01]',
    });
    expect(mSim.ok).toBeTruthy();

    const mGrp = await api.post('/movements', {
      type: 'TRASLADO_REGIONAL',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaB.id,
      responsibleId: world.respBodegaB.id,
      activoIds: [g1.id, g2.id],
    });
    expect(mGrp.ok).toBeTruthy();

    // 3) Otro traslado para probar archivo falso PHP disfrazado de PDF
    const aFake = await createActivoApi(api, { tipoActivoId: world.tipoNoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });
    const mFake = await api.post('/movements', {
      type: 'TRASLADO_REGIONAL',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaB.id,
      responsibleId: world.respBodegaB.id,
      activoIds: [aFake.id],
    });
    expect(mFake.ok).toBeTruthy();

    await page.reload({ waitUntil: 'networkidle' });

    // Despachar los 3 traslados desde UI y extraer sus Magic Links
    const cInd = await findMovementCard(page, 'PENDING', aInd.placa);
    await dispatchMovementCardInUI(page, cInd, FIXTURE_PNG);
    const urlInd = await extractMagicLinkFromCard(page, await findMovementCard(page, 'PENDING', aInd.placa));

    const cGrp = await findMovementCard(page, 'PENDING', g1.placa);
    await dispatchMovementCardInUI(page, cGrp, FIXTURE_PNG);
    const urlGrp = await extractMagicLinkFromCard(page, await findMovementCard(page, 'PENDING', g1.placa));

    const cFake = await findMovementCard(page, 'PENDING', aFake.placa);
    await dispatchMovementCardInUI(page, cFake, FIXTURE_PNG);
    const urlFake = await extractMagicLinkFromCard(page, await findMovementCard(page, 'PENDING', aFake.placa));

    // Contexto Incógnito SIN sesión Keycloak
    const incogContext = await browser.newContext();
    try {
      const incogPage = await incogContext.newPage();

      // --- Recepción Individual en Incógnito con JPG ---
      await incogPage.goto(urlInd, { waitUntil: 'networkidle' });
      await expect(incogPage).not.toHaveURL(/8180|openid-connect/);
      await expect(incogPage.locator(`text=${aInd.placa}`)).toBeVisible({ timeout: 8000 });
      await incogPage.locator('input[placeholder="Tu nombre completo"]').fill('Receptor Magic Individual');
      await incogPage.locator('app-magic-link-receive input[type="file"]').setInputFiles(FIXTURE_JPG);
      await incogPage.locator('button:has-text("Confirmar Recepción")').click();
      await expect(incogPage.locator('text=Recepción Confirmada, text=confirmada con éxito').first()).toBeVisible({ timeout: 10000 }).catch(async () => {
        // Fallback por si el texto de éxito varía levemente: validar que desapareció el botón y se muestra check
        await expect(incogPage.locator('button:has-text("Confirmar Recepción")')).toBeHidden({ timeout: 10000 });
      });

      // --- MOV-ML-02 (Single-Use): Reutilizar mismo token debe fallar ---
      await incogPage.goto(urlInd, { waitUntil: 'networkidle' });
      await expect(incogPage.locator('button:has-text("Confirmar Recepción")')).toBeHidden({ timeout: 8000 });

      // --- Recepción Grupal en Incógnito con PDF (verifica también visibilidad de SIMs) ---
      await incogPage.goto(urlGrp, { waitUntil: 'networkidle' });
      await expect(incogPage.locator(`text=${g1.placa}`)).toBeVisible({ timeout: 8000 });
      await expect(incogPage.locator(`text=${g2.placa}`)).toBeVisible();
      await expect(incogPage.locator(`text=${sim.numero}`)).toBeVisible();
      await incogPage.locator('input[placeholder="Tu nombre completo"]').fill('Receptor Magic Grupal');
      await incogPage.locator('app-magic-link-receive input[type="file"]').setInputFiles(FIXTURE_PDF);
      await incogPage.locator('button:has-text("Confirmar Recepción")').click();
      await expect(incogPage.locator('button:has-text("Confirmar Recepción")')).toBeHidden({ timeout: 10000 });

      // --- MOV-ML-02 (Seguridad Magic Bytes): Subir PHP disfrazado de .pdf debe rechazarse ---
      await incogPage.goto(urlFake, { waitUntil: 'networkidle' });
      await incogPage.locator('input[placeholder="Tu nombre completo"]').fill('Atacante Magic Bytes');
      await incogPage.locator('app-magic-link-receive input[type="file"]').setInputFiles(FIXTURE_FAKE_PDF);
      await incogPage.locator('button:has-text("Confirmar Recepción")').click();
      // El backend debe rechazar por firma mágica: botón seguir visible o error visible, NO recibido en API
      await incogPage.waitForTimeout(1200);
      const checkFake = await api.get(`/activos/${encodeURIComponent(aFake.placa)}`);
      expect(checkFake.data.locationId).toBe(world.bodegaA.id);
      expect(checkFake.data.estado).toBe('EN_TRANSITO');
    } finally {
      await incogContext.close();
    }

    // Verificar en API que individual, grupo y SIM adherida actualizaron ubicación a bodegaB
    const resInd = await api.get(`/activos/${encodeURIComponent(aInd.placa)}`);
    expect(resInd.data.locationId).toBe(world.bodegaB.id);
    expect(resInd.data.estado).toBe('OPERACION');

    const resG1 = await api.get(`/activos/${encodeURIComponent(g1.placa)}`);
    const resG2 = await api.get(`/activos/${encodeURIComponent(g2.placa)}`);
    expect(resG1.data.locationId).toBe(world.bodegaB.id);
    expect(resG1.data.estado).toBe('OPERACION');
    expect(resG2.data.locationId).toBe(world.bodegaB.id);
    expect(resG2.data.estado).toBe('OPERACION');

    const simFetched = await api.get(`/sim-cards/${sim.id}`);
    expect(simFetched.ok).toBeTruthy();
    expect(simFetched.data?.locationId).toBe(world.bodegaB.id);

    // Verificar soporte de recepción visible en Histórico
    await page.reload({ waitUntil: 'networkidle' });
    const histInd = await findMovementCard(page, 'HISTORY', aInd.placa, 'Recibido');
    await expect(histInd.locator('text=Soporte Recepción')).toBeVisible();

    guard.assertClean();
  });

  test('MOV-ML-03: Rechazo vía Magic Link genera RETORNO_POR_RECHAZO para Traslado Regional y cancela Traslado de Área', async ({ page, browser }) => {
    const guard = attachZeroToleranceGuard(page);
    const aReg = await createActivoApi(api, { tipoActivoId: world.tipoNoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });
    const aArea = await createActivoApi(api, { tipoActivoId: world.tipoNoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });

    const mReg = await api.post('/movements', {
      type: 'TRASLADO_REGIONAL',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaB.id,
      responsibleId: world.respBodegaB.id,
      activoIds: [aReg.id],
    });
    expect(mReg.ok).toBeTruthy();

    const mArea = await api.post('/movements', {
      type: 'TRASLADO_AREA',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaA.id,
      destinationAreaId: world.areaB.id,
      responsibleId: world.respBodegaAAreaB.id,
      activoIds: [aArea.id],
    });
    expect(mArea.ok).toBeTruthy();

    await page.reload({ waitUntil: 'networkidle' });

    const cReg = await findMovementCard(page, 'PENDING', aReg.placa);
    await dispatchMovementCardInUI(page, cReg, FIXTURE_PNG);
    const urlReg = await extractMagicLinkFromCard(page, await findMovementCard(page, 'PENDING', aReg.placa));

    const cArea = await findMovementCard(page, 'PENDING', aArea.placa);
    const urlArea = await extractMagicLinkFromCard(page, cArea);

    const incogContext = await browser.newContext();
    try {
      const incogPage = await incogContext.newPage();

      // Rechazar TRASLADO_REGIONAL
      await incogPage.goto(urlReg, { waitUntil: 'networkidle' });
      await incogPage.locator('button:has-text("Rechazar")').click();
      await incogPage.locator('app-magic-link-receive textarea').fill('Equipo no corresponde a guía [MOV-ML-03]');
      await incogPage.locator('button:has-text("Enviar Novedad")').click();
      await expect(incogPage.locator('button:has-text("Enviar Novedad")')).toBeHidden({ timeout: 10000 });

      // Rechazar TRASLADO_AREA
      await incogPage.goto(urlArea, { waitUntil: 'networkidle' });
      await incogPage.locator('button:has-text("Rechazar")').click();
      await incogPage.locator('app-magic-link-receive textarea').fill('Área incorrecta [MOV-ML-03]');
      await incogPage.locator('button:has-text("Enviar Novedad")').click();
      await expect(incogPage.locator('button:has-text("Enviar Novedad")')).toBeHidden({ timeout: 10000 });
    } finally {
      await incogContext.close();
    }

    // TRASLADO_AREA rechazado regresa a estado previo sin retorno físico pendiente
    const checkArea = await api.get(`/activos/${encodeURIComponent(aArea.placa)}`);
    expect(checkArea.data.estado).toBe('DISPONIBLE');
    expect(checkArea.data.areaId).toBe(world.areaA.id);

    // TRASLADO_REGIONAL rechazado generó RETORNO_POR_RECHAZO en Pendientes
    await page.reload({ waitUntil: 'networkidle' });
    const retCard = await findMovementCard(page, 'PENDING', aReg.placa);
    await expect(retCard).toContainText(/Retorno/i);
    await receiveMovementCardInUI(page, retCard, world.respBodegaA.nombre, FIXTURE_JPG);

    const checkReg = await api.get(`/activos/${encodeURIComponent(aReg.placa)}`);
    expect(checkReg.data.locationId).toBe(world.bodegaA.id);
    expect(checkReg.data.estado).toBe('MANTENIMIENTO');

    guard.assertClean();
  });

  test('MOV-DOC-01 y MOV-DOC-02: Alerta sin soporte firmado + Adjuntar Soporte sin sobrescribir + Modal Formatos Oficiales', async ({ page, browser }) => {
    const guard = attachZeroToleranceGuard(page);
    const a1 = await createActivoApi(api, { tipoActivoId: world.tipoNoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });
    const a2 = await createActivoApi(api, { tipoActivoId: world.tipoNoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });

    const mCreate = await api.post('/movements', {
      type: 'TRASLADO_REGIONAL',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaB.id,
      responsibleId: world.respBodegaB.id,
      activoIds: [a1.id, a2.id],
    });
    expect(mCreate.ok).toBeTruthy();

    await page.reload({ waitUntil: 'networkidle' });
    const card = await findMovementCard(page, 'PENDING', a1.placa);
    await dispatchMovementCardInUI(page, card, FIXTURE_PNG);
    const magicUrl = await extractMagicLinkFromCard(page, await findMovementCard(page, 'PENDING', a1.placa));

    // Recibir por Magic Link SIN adjuntar soporte firmado
    const incogContext = await browser.newContext();
    try {
      const incogPage = await incogContext.newPage();
      await incogPage.goto(magicUrl, { waitUntil: 'networkidle' });
      await incogPage.locator('input[placeholder="Tu nombre completo"]').fill('Receptor Sin Acta');
      await incogPage.locator('button:has-text("Confirmar Recepción")').click();
      await expect(incogPage.locator('button:has-text("Confirmar Recepción")')).toBeHidden({ timeout: 10000 });
    } finally {
      await incogContext.close();
    }

    // MOV-DOC-01: En Histórico debe mostrar alerta "Sin soporte firmado" y preservar "Soporte Envío"
    await page.reload({ waitUntil: 'networkidle' });
    const histCard = await findMovementCard(page, 'HISTORY', a1.placa, 'Recibido');
    await expect(histCard.locator('text=Sin soporte firmado')).toBeVisible();
    await expect(histCard.locator('text=Soporte Envío')).toBeVisible();

    // Adjuntar Soporte de Recepción vía modal "Soporte"
    await histCard.locator('button:has-text("Soporte")').click();
    const attachModal = page.locator('app-movement-attach-doc-modal');
    const saveSupportsBtn = attachModal.locator('button:has-text("Guardar Soportes")');
    await expect(saveSupportsBtn).toBeVisible({ timeout: 6000 });
    const fileInputs = attachModal.locator('input[type="file"]');
    await fileInputs.nth(1).setInputFiles(FIXTURE_PDF);
    await expect(attachModal.locator('a:has-text("Ver / Descargar evidencia")')).toBeVisible({ timeout: 15000 });
    await saveSupportsBtn.click();
    await expect(saveSupportsBtn).toBeHidden({ timeout: 10000 });

    await page.reload({ waitUntil: 'networkidle' });
    const histUpdated = await findMovementCard(page, 'HISTORY', a1.placa, 'Recibido');
    await expect(histUpdated.locator('text=Sin soporte firmado')).toBeHidden();
    await expect(histUpdated.locator('text=Soporte Envío')).toBeVisible();
    await expect(histUpdated.locator('text=Soporte Recepción')).toBeVisible();

    // MOV-DOC-02: Modal Formato Oficial Multi-Activo (tabs + 7 plantillas legales)
    await histUpdated.locator('button[title="Ver o Imprimir Formato Oficial (Acta, Comodato, Paz y Salvo)"]').click();
    const docModal = page.locator('app-movement-document-modal');
    const formatSelect = docModal.locator('app-movement-document-top-bar select').first();
    await expect(formatSelect).toBeVisible({ timeout: 6000 });

    for (const fmt of [
      'ACTA_ENTREGA',
      'COMODATO',
      'PRESTAMO_DISPOSITIVO',
      'REINTEGRO_DISPOSITIVO',
      'MEMORANDO_REINTEGRO',
      'MEMORANDO_PRESTAMO',
      'GUIA_REMISION',
    ]) {
      await formatSelect.selectOption(fmt);
      await page.waitForTimeout(150);
    }

    // ACTA_ENTREGA es formato en lote (muestra ambos equipos en tabla)
    await formatSelect.selectOption('ACTA_ENTREGA');
    await expect(docModal).toContainText(a1.placa);
    await expect(docModal).toContainText(a2.placa);

    // Formatos individuales (PRESTAMO_DISPOSITIVO / COMODATO) exponen pestañas por placa
    await formatSelect.selectOption('PRESTAMO_DISPOSITIVO');
    const secondTab = docModal.locator(`button:has-text("${a2.placa}")`);
    await expect(secondTab).toBeVisible();
    await secondTab.click();
    await expect(docModal).toContainText(a2.placa);

    await docModal.locator('button[title="Cerrar ventana"]').click();
    await expect(formatSelect).toBeHidden({ timeout: 5000 });

    guard.assertClean();
  });
});

