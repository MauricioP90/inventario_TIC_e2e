#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${1:-http://127.0.0.1:3000}"
ENV_FILE="${2:-/home/tecnologia17/desarrollo/cross_Inventory/inventory-node/.env}"

echo "================================================================"
echo "🛡️  Verificación de Seguridad HTTP, RBAC y .env ($BASE_URL)"
echo "================================================================"

check_status() {
  local method="$1" path="$2" expected="$3" extra_header="${4:-}"
  local code
  if [[ -n "$extra_header" ]]; then
    code=$(curl -s -o /dev/null -w "%{http_code}" -X "$method" -H "$extra_header" "$BASE_URL$path")
  else
    code=$(curl -s -o /dev/null -w "%{http_code}" -X "$method" "$BASE_URL$path")
  fi
  if [[ "$code" == "$expected" || "$expected" == *"$code"* ]]; then
    echo "  ✅ $method $path -> HTTP $code (esperado: $expected)"
  else
    echo "  ❌ $method $path -> HTTP $code (esperado: $expected)"
    exit 1
  fi
}

echo ""
echo "1) Healthcheck + Cabeceras de Seguridad:"
HEADERS=$(curl -sI "$BASE_URL/api/health")
echo "$HEADERS" | grep -qi "x-content-type-options: nosniff" && echo "  ✅ X-Content-Type-Options: nosniff" || { echo "  ❌ Falta nosniff"; exit 1; }
echo "$HEADERS" | grep -qi "x-frame-options: SAMEORIGIN" && echo "  ✅ X-Frame-Options: SAMEORIGIN" || { echo "  ❌ Falta SAMEORIGIN"; exit 1; }
echo "$HEADERS" | grep -qi "referrer-policy:" && echo "  ✅ Referrer-Policy presente" || { echo "  ❌ Falta Referrer-Policy"; exit 1; }
echo "$HEADERS" | grep -qi "permissions-policy:" && echo "  ✅ Permissions-Policy presente" || { echo "  ❌ Falta Permissions-Policy"; exit 1; }
! echo "$HEADERS" | grep -qi "x-powered-by:" && echo "  ✅ X-Powered-By oculto" || { echo "  ❌ X-Powered-By expuesto"; exit 1; }

echo ""
echo "2) Rutas protegidas sin JWT (Fail-Closed):"
check_status GET "/api/glpi/status" "401|403"
check_status GET "/api/glpi/catalogs" "401|403"
check_status POST "/api/glpi/proposals/evaluate/1528-000001" "401|403"
check_status GET "/api/files/view?ref=facturas/no-existe.pdf" "401|403"
check_status GET "/api/areas" "401|403"
check_status GET "/api/docs/" "401|403"
check_status GET "/api-docs/" "401|403"
check_status GET "/api-docs.json" "401|403"

echo ""
echo "3) CORS no autorizado y límite JSON (> 2MB):"
check_status GET "/api/health" "403" "Origin: https://evil-domain.example.com"
TMP_JSON=$(mktemp)
trap 'rm -f "$TMP_JSON"' EXIT
python3 -c 'print("{\"x\":\"" + "A"*2500000 + "\"}")' > "$TMP_JSON"
CODE_413=$(curl -s -o /dev/null -w "%{http_code}" -X POST -H "Content-Type: application/json" --data-binary @"$TMP_JSON" "$BASE_URL/api/glpi/proposals/evaluate-batch")
if [[ "$CODE_413" == "413" ]]; then
  echo "  ✅ POST >2MB -> HTTP 413 Payload Too Large"
else
  echo "  ❌ POST >2MB devolvió HTTP $CODE_413 (esperado: 413)"
  exit 1
fi

if [[ -f "$ENV_FILE" ]]; then
  echo ""
  echo "4) Higiene de .env ($ENV_FILE):"
  grep -q "generar_un_string_aleatorio" "$ENV_FILE" && echo "  ⚠️ ALERTA: SESSION_SECRET sigue con valor placeholder" || echo "  ✅ SESSION_SECRET personalizado"
  grep -qE "^DB_LOGGING=false#" "$ENV_FILE" && echo "  ⚠️ ALERTA: DB_LOGGING=false pegado a '#' sin salto de línea" || echo "  ✅ Formato DB_LOGGING limpio"
  grep -qE "^ALLOW_INSECURE_TLS=true" "$ENV_FILE" && echo "  ⚠️ ALERTA: ALLOW_INSECURE_TLS=true activo" || echo "  ✅ ALLOW_INSECURE_TLS desactivado"
  grep -qE "^ALLOW_LEGACY_SHARED_TELEMETRY_KEY=true" "$ENV_FILE" && echo "  ⚠️ ALERTA: Clave compartida legada activa" || echo "  ✅ Telemetría en modo Fail-Closed (dtv1.)"
fi

echo ""
echo "🎉 Verificación en vivo completada sin errores."
