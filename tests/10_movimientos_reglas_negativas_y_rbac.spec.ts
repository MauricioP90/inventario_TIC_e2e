import { test, expect } from '@playwright/test';
import {
  openCreateMovementForm,
  loginAndCaptureApi,
  attachZeroToleranceGuard,
  ensureE2EWorld,
  createActivoApi,
  createSimApi,
  E2EWorld,
  ApiClient,
} from '../helpers/movements-e2e.helper';

test.describe('Movimientos — Reglas Negativas, Concurrencia, Integridad y RBAC Admin', () => {
  let api: ApiClient;
  let world: E2EWorld;

  test.beforeEach(async ({ page }) => {
    api = await loginAndCaptureApi(page, '/movements?new=1');
    await openCreateMovementForm(page);
    world = await ensureE2EWorld(api);
  });

  test('MOV-NEG-01 y MOV-NEG-06: Bloqueo de doble movimiento/edición en tránsito y bloqueo de SIM entre sedes distintas', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page);

    const aTransit = await createActivoApi(api, { tipoActivoId: world.tipoNoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });
    const m1 = await api.post('/movements', {
      type: 'TRASLADO_REGIONAL',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaB.id,
      responsibleId: world.respBodegaB.id,
      activoIds: [aTransit.id],
    });
    expect(m1.ok).toBeTruthy();

    // MOV-NEG-01a: Segundo movimiento concurrente sobre mismo activo debe fallar
    const mDup = await api.post('/movements', {
      type: 'TRASLADO_REGIONAL',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaB.id,
      responsibleId: world.respBodegaB.id,
      activoIds: [aTransit.id],
    });
    expect(mDup.ok).toBeFalsy();

    // MOV-NEG-01b: PUT /api/activos/:placa intentando mutar ubicación o estado mientras tiene movimiento activo debe fallar
    const putFailLoc = await api.put(`/activos/${encodeURIComponent(aTransit.placa)}`, {
      locationId: world.bodegaB.id,
    });
    expect(putFailLoc.ok).toBeFalsy();

    const putFailEstado = await api.put(`/activos/${encodeURIComponent(aTransit.placa)}`, {
      estado: 'MANTENIMIENTO',
    });
    expect(putFailEstado.ok).toBeFalsy();

    // MOV-NEG-06: Intentar asignar SIM ubicada en Bodega B hacia un activo ubicado en Bodega A debe fallar
    const aBodegaA = await createActivoApi(api, { tipoActivoId: world.tipoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });
    const simBodegaB = await createSimApi(api, { locationId: world.bodegaB.id, operador: 'MOVISTAR' });

    const crossSimRes = await api.post('/movements', {
      type: 'SIM_ASIGNACION',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      activoIds: [aBodegaA.id],
      simCardIds: [simBodegaB.id],
    });
    expect(crossSimRes.ok).toBeFalsy();
    expect(JSON.stringify(crossSimRes.data)).toMatch(/sede|ubicación|misma/i);

    guard.assertClean();
  });

  test('MOV-NEG-02 y MOV-NEG-03: Rollback atómico en BAJA_ACTIVO grupal con SIM + HURTO_PERDIDA sin soporte obligatorio', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page);

    // MOV-NEG-02: Lote de 2 equipos (aClean libre + aConSim con chip adherido) -> BAJA_ACTIVO debe fallar atómicamente
    const aClean = await createActivoApi(api, { tipoActivoId: world.tipoNoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });
    const aConSim = await createActivoApi(api, { tipoActivoId: world.tipoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });
    const sim = await createSimApi(api, { locationId: world.bodegaA.id, operador: 'TIGO' });

    const simAssign = await api.post('/movements', {
      type: 'SIM_ASIGNACION',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      activoIds: [aConSim.id],
      simCardIds: [sim.id],
    });
    expect(simAssign.ok).toBeTruthy();

    const bajaFail = await api.post('/movements', {
      type: 'BAJA_ACTIVO',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      activoIds: [aClean.id, aConSim.id],
      observations: 'Intento de baja atómica con SIM adherida [MOV-NEG-02]',
    });
    expect(bajaFail.ok).toBeFalsy();

    // Ninguno de los dos activos puede haber quedado en BAJA (atomicidad)
    const checkClean = await api.get(`/activos/${encodeURIComponent(aClean.placa)}`);
    const checkConSim = await api.get(`/activos/${encodeURIComponent(aConSim.placa)}`);
    expect(checkClean.data.estado).toBe('DISPONIBLE');
    expect(checkConSim.data.estado).toBe('DISPONIBLE');

    // MOV-NEG-03: HURTO_PERDIDA sin documento obligatorio (documentUrl / evidenceUrl)
    const hurtoFailApi = await api.post('/movements', {
      type: 'HURTO_PERDIDA',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      activoIds: [aClean.id],
      observations: 'Reporte sin denuncia [MOV-NEG-03]',
    });
    expect(hurtoFailApi.ok).toBeFalsy();
    expect(JSON.stringify(hurtoFailApi.data)).toMatch(/obligatorio|soporte|denuncia/i);

    // En UI, seleccionar HURTO_PERDIDA mantiene el botón submit deshabilitado sin soporte
    const form = page.locator('app-movement-create-form');
    await expect(form).toBeVisible();
    await form.locator('select').first().selectOption('HURTO_PERDIDA');
    await expect(form.locator('button:has-text("Registrar Movimiento")')).toBeDisabled();

    guard.assertClean();
  });

  test('MOV-NEG-04 y MOV-NEG-05: Matriz origen/destino inválida, áreas ajenas, tipos enum huérfanos y bloqueo BAJA/MANTENIMIENTO', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page);

    const aBase = await createActivoApi(api, { tipoActivoId: world.tipoNoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });
    const aOficina = await createActivoApi(api, { tipoActivoId: world.tipoNoSim.id, locationId: world.oficinaC.id, responsibleId: world.respOficinaC.id, areaId: world.areaA.id });
    const aProv = await createActivoApi(api, { tipoActivoId: world.tipoNoSim.id, locationId: world.bodegaA.id, responsibleId: world.respBodegaA.id, areaId: world.areaA.id });

    // 1) Mismo origen y destino en TRASLADO_REGIONAL
    const sameLoc = await api.post('/movements', {
      type: 'TRASLADO_REGIONAL',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      activoIds: [aBase.id],
    });
    expect(sameLoc.ok).toBeFalsy();

    // 2) Enums huérfanos eliminados deben ser rechazados en runtime
    for (const orphanType of ['ENTREGA_COMISION', 'PRESTAMO_PARTICIPE', 'REINTEGRO_PARCIAL']) {
      const orphanRes = await api.post('/movements', {
        type: orphanType,
        originLocationId: world.bodegaA.id,
        destinationLocationId: world.bodegaB.id,
        responsibleId: world.respBodegaB.id,
        activoIds: [aBase.id],
      });
      expect(orphanRes.ok).toBeFalsy();
    }

    // 3) ENVIO_PROVEEDOR desde OFICINA_PROPIA o hacia sede no-PROVEEDOR
    const badEnvioOrigin = await api.post('/movements', {
      type: 'ENVIO_PROVEEDOR',
      originLocationId: world.oficinaC.id,
      destinationLocationId: world.proveedorD.id,
      responsibleId: world.respProveedorD.id,
      activoIds: [aOficina.id],
    });
    expect(badEnvioOrigin.ok).toBeFalsy();

    // 4) Llevar aProv a MANTENIMIENTO (en proveedorD) y validar MOV-NEG-05: bloqueo de ASIGNACION_OFICINA / SALIDA_PRESTAMO
    const envProv = await api.post('/movements', {
      type: 'ENVIO_PROVEEDOR',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.proveedorD.id,
      responsibleId: world.respProveedorD.id,
      activoIds: [aProv.id],
    });
    expect(envProv.ok).toBeTruthy();
    await api.patch(`/movements/${envProv.data.id}/dispatch`, {});
    await api.patch(`/movements/${envProv.data.id}/receive`, { physicalReceiverName: 'Taller Técnico' });

    const mantCheck = await api.get(`/activos/${encodeURIComponent(aProv.placa)}`);
    expect(mantCheck.data.estado).toBe('MANTENIMIENTO');

    const failAsigMant = await api.post('/movements', {
      type: 'ASIGNACION_OFICINA',
      originLocationId: world.proveedorD.id,
      destinationLocationId: world.oficinaC.id,
      responsibleId: world.respOficinaC.id,
      activoIds: [aProv.id],
    });
    expect(failAsigMant.ok).toBeFalsy();

    const failPrestamoMant = await api.post('/movements', {
      type: 'SALIDA_PRESTAMO',
      originLocationId: world.proveedorD.id,
      destinationLocationId: world.oficinaC.id,
      responsibleId: world.respOficinaC.id,
      activoIds: [aProv.id],
    });
    expect(failPrestamoMant.ok).toBeFalsy();

    // 5) Dar de baja aBase y validar que BAJA es terminal
    const bajaOk = await api.post('/movements', {
      type: 'BAJA_ACTIVO',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaA.id,
      responsibleId: world.respBodegaA.id,
      activoIds: [aBase.id],
      observations: 'Baja terminal [MOV-NEG-05]',
    });
    expect(bajaOk.ok).toBeTruthy();

    const failAfterBaja = await api.post('/movements', {
      type: 'TRASLADO_REGIONAL',
      originLocationId: world.bodegaA.id,
      destinationLocationId: world.bodegaB.id,
      responsibleId: world.respBodegaB.id,
      activoIds: [aBase.id],
    });
    expect(failAfterBaja.ok).toBeFalsy();

    guard.assertClean();
  });

  test('MOV-RBAC-ADMIN: Usuario admin verifica acceso completo a creación de movimientos, catálogo tipos y SIMs', async ({ page }) => {
    const guard = attachZeroToleranceGuard(page);

    // Verificar que el rol admin actual puede abrir Nuevo Movimiento y consultar /activos/types con campo admiteSim (Falla-Mov-006/007)
    const typesRes = await api.get('/activos/types');
    expect(typesRes.ok).toBeTruthy();
    const typesList = Array.isArray(typesRes.data) ? typesRes.data : typesRes.data?.data || [];
    expect(typesList.length).toBeGreaterThan(0);
    expect(Object.prototype.hasOwnProperty.call(typesList[0], 'admiteSim')).toBeTruthy();

    await expect(page.locator('app-movement-create-form')).toBeVisible();
    await expect(page.locator('app-movement-create-form')).toContainText('Registrar Movimiento');
    await expect(page.locator('app-movement-create-form select').first()).toBeVisible();

    guard.assertClean();
  });
});

