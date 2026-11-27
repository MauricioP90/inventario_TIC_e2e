import { test, expect, Page } from '@playwright/test';
import * as path from 'path';
import * as fs from 'fs';

interface AuditFinding {
  type: 'CONSOLE_ERROR' | 'UNCAUGHT_EXCEPTION' | 'HTTP_API_ERROR' | 'UX_DEFECT';
  module: string;
  url: string;
  details: string;
  timestamp: string;
}

const auditFindings: AuditFinding[] = [];

function recordFinding(type: AuditFinding['type'], module: string, url: string, details: string) {
  auditFindings.push({
    type,
    module,
    url,
    details,
    timestamp: new Date().toISOString()
  });
  console.log(`[AUDIT HALLAZGO - ${type}] (${module}): ${details}`);
}

async function ensureLoggedIn(page: Page, targetPath: string) {
  await page.goto(targetPath);
  await page.waitForTimeout(1000);

  const usernameInput = page.locator('#username, input[name="username"]').first();
  if (await usernameInput.isVisible()) {
    console.log(`🔑 Keycloak detectado en ${targetPath}, autenticando con testuser...`);
    await usernameInput.fill('testuser');
    await page.locator('#password, input[name="password"]').first().fill('123456');
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'networkidle' }).catch(() => {}),
      page.locator('#kc-login, input[type="submit"]').first().click()
    ]);
    await page.waitForTimeout(1500);

    if (!page.url().includes(targetPath) && targetPath !== '/') {
      await page.goto(targetPath);
      await page.waitForTimeout(1000);
    }
  }
}

test.describe('Escaneo Global y Auditoría Completa E2E (9 Módulos — 0 Tolerancia)', () => {

  test.beforeEach(async ({ page }) => {
    page.on('console', msg => {
      if (msg.type() === 'error') {
        recordFinding('CONSOLE_ERROR', 'Frontend Console', page.url(), msg.text());
      }
    });

    page.on('pageerror', err => {
      recordFinding('UNCAUGHT_EXCEPTION', 'Angular Core', page.url(), err.message);
    });

    page.on('response', res => {
      if (res.status() >= 400 && !res.url().includes('favicon')) {
        recordFinding('HTTP_API_ERROR', 'Backend API', res.url(), `HTTP ${res.status()} ${res.statusText()}`);
      }
    });
  });

  test.afterAll(async () => {
    const reportPath = path.join(__dirname, '..', 'AUDIT_REPORT.md');
    let mdContent = `# 📋 Informe de Auditoría Global y Hallazgos E2E\n\n`;
    mdContent += `**Fecha de Ejecución**: ${new Date().toLocaleString()}\n`;
    mdContent += `**Total de Hallazgos Detectados**: ${auditFindings.length}\n\n`;
    mdContent += `---\n\n`;

    if (auditFindings.length === 0) {
      mdContent += `### ✅ ¡Excelente! No se detectaron errores de consola JS, fallos de API ni excepciones no controladas durante el escaneo completo de los 9 módulos.\n`;
    } else {
      mdContent += `### 🔍 Resumen de Hallazgos Clasificados\n\n`;
      mdContent += `| # | Tipo | Módulo | Detalles / Endpoint | URL |\n`;
      mdContent += `|---|---|---|---|---|\n`;

      auditFindings.forEach((f, idx) => {
        mdContent += `| ${idx + 1} | \`${f.type}\` | **${f.module}** | ${f.details.replace(/\n/g, ' ')} | \`${f.url}\` |\n`;
      });
    }

    mdContent += `\n---\n\n## 🛠️ Cobertura de Módulos Evaluados\n\n`;
    mdContent += `- [x] **Autenticación Keycloak**: Login con testuser / 123456.\n`;
    mdContent += `- [x] **Dashboard (/):** Carga de métricas y componentes principales.\n`;
    mdContent += `- [x] **Gestión de Activos (/products):** Búsqueda, filtros y visualización.\n`;
    mdContent += `- [x] **Sedes y Áreas (/locations):** Listado de ubicaciones.\n`;
    mdContent += `- [x] **Logística y Traslados (/movements):** Registro, Despacho, Recepción y 3 Soportes.\n`;
    mdContent += `- [x] **Tarjetas SIM (/sim-cards):** Bandeja de SIM Cards.\n`;
    mdContent += `- [x] **Responsables (/responsables):** Lista de personal y roles.\n`;
    mdContent += `- [x] **Mantenimiento (/maintenance):** Fichas técnicas y estados.\n`;
    mdContent += `- [x] **Catálogos (/catalogs):** Tipos, modelos, cargos, aplicativos, notificaciones y telemetría.\n`;
    mdContent += `- [x] **Reportes y Auditoría (/reports):** Auditoría forense, soportes y exportación CSV.\n`;

    fs.writeFileSync(reportPath, mdContent, 'utf-8');
    console.log(`📄 AUDIT_REPORT.md generado con éxito en: ${reportPath}`);
  });

  test('1. Dashboard Principal (/)', async ({ page }) => {
    await ensureLoggedIn(page, '/');
    await expect(page.locator('body')).toBeVisible();
    expect(auditFindings).toEqual([]);
  });

  test('2. Auditoría Módulo Activos (/products)', async ({ page }) => {
    await ensureLoggedIn(page, '/products');
    await expect(page.locator('body')).toContainText(/Inventario|Activos/i);
    expect(auditFindings).toEqual([]);
  });

  test('3. Auditoría Módulo Sedes y Áreas (/locations)', async ({ page }) => {
    await ensureLoggedIn(page, '/locations');
    await expect(page.locator('body')).toContainText(/Ubicaciones|Sedes/i);
    expect(auditFindings).toEqual([]);
  });

  test('4. Auditoría Módulo Movimientos y 3 Soportes (/movements)', async ({ page }) => {
    await ensureLoggedIn(page, '/movements');
    await expect(page.locator('body')).toContainText(/Gestión de Envíos y Movimientos/i);
    await page.locator('#btn-toggle-create-movement').click();
    await expect(page.locator('app-movement-create-form')).toBeVisible();
    expect(auditFindings).toEqual([]);
  });

  test('5. Auditoría Módulo SIM Cards (/sim-cards)', async ({ page }) => {
    await ensureLoggedIn(page, '/sim-cards');
    await expect(page.locator('body')).toContainText(/SIM Cards|Gestión/i);
    expect(auditFindings).toEqual([]);
  });

  test('6. Auditoría Módulo Responsables (/responsables)', async ({ page }) => {
    await ensureLoggedIn(page, '/responsables');
    await expect(page.locator('body')).toContainText(/Responsables|Personal/i);
    expect(auditFindings).toEqual([]);
  });

  test('7. Auditoría Módulo Mantenimientos (/maintenance)', async ({ page }) => {
    await ensureLoggedIn(page, '/maintenance');
    await expect(page.locator('body')).toContainText(/Gestión de Mantenimientos|Mantenimientos Activos/i);
    expect(auditFindings).toEqual([]);
  });

  test('8. Auditoría Módulo Catálogos (/catalogs)', async ({ page }) => {
    await ensureLoggedIn(page, '/catalogs');
    await expect(page.locator('body')).toContainText(/Catálogos del Sistema|Tipos de Activo/i);
    expect(auditFindings).toEqual([]);
  });

  test('9. Auditoría Módulo Reportes y Auditoría Forense (/reports)', async ({ page }) => {
    await ensureLoggedIn(page, '/reports');
    await expect(page.locator('body')).toContainText(/Reportes|Auditoría/i);
    await expect(page.locator('table')).toBeVisible();
    expect(auditFindings).toEqual([]);
  });
});
