# Suite Independiente de Pruebas E2E - cross_Inventory

Proyecto independiente de pruebas automatizadas **End-to-End (E2E)** construidas con **Playwright** para la aplicación `cross_Inventory`.

---

## 📋 Requisitos Previos

Antes de ejecutar las pruebas, asegúrate de que ambos servicios estén en ejecución:
- **Backend (`inventory-node`)**: `http://localhost:3000`
- **Frontend (`inventory-angular`)**: `http://localhost:4200`

---

## 🚀 Comandos para Ejecutar las Pruebas

Desde este directorio (`/home/tecnologia17/desarrollo/inventory-e2e`):

### 1. Ejecución Silenciosa (Headless Mode)
```bash
npm test
```

### 2. Ejecución Visual con Navegador (Headed Mode)
Permite observar en tiempo real cómo el navegador interactúa con la aplicación:
```bash
npm run test:headed
```

### 3. Interfaz Interactiva de Playwright (UI Mode)
Permite pausar, depurar e inspeccionar paso a paso cada selector:
```bash
npm run test:ui
```

### 4. Ver Reporte HTML de Pruebas
Visualiza capturas de pantalla, videos y tiempos de ejecución del último test:
```bash
npm run report
```

---

## 📁 Estructura del Proyecto

- **`playwright.config.ts`**: Configuración global de Playwright (URL base, viewport, timeouts, reportes).
- **`fixtures/`**: Archivos de prueba (PDFs, PNGs, JPGs) para validar cargas a MinIO/S3.
- **`tests/`**: Archivos de pruebas automatizadas (`.spec.ts`).
