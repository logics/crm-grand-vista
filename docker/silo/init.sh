#!/bin/sh
# Inicialização do emulador de R2 (Silo): cria os buckets e aplica o CORS.
# Idempotente — `mc mb --ignore-existing` e `mc cors set` podem rodar de novo.
# Roda dentro da própria imagem do Silo, que traz o `mc`.
set -eu

mc alias set local "$SILO_ENDPOINT" "$SILO_ROOT_USER" "$SILO_ROOT_PASSWORD" >/dev/null

# Origens do front em desenvolvimento (5173) e do E2E (5174). Métodos e headers
# são os que o envio direto por URL assinada usa; `ETag` precisa ser exposto
# para o navegador lê-lo na resposta do PUT.
cat > /tmp/cors.xml <<'XML'
<CORSConfiguration>
  <CORSRule>
    <AllowedOrigin>http://localhost:5173</AllowedOrigin>
    <AllowedOrigin>http://localhost:5174</AllowedOrigin>
    <AllowedMethod>PUT</AllowedMethod>
    <AllowedMethod>GET</AllowedMethod>
    <AllowedMethod>HEAD</AllowedMethod>
    <AllowedHeader>content-type</AllowedHeader>
    <AllowedHeader>content-length</AllowedHeader>
    <AllowedHeader>cache-control</AllowedHeader>
    <AllowedHeader>if-none-match</AllowedHeader>
    <ExposeHeader>ETag</ExposeHeader>
    <MaxAgeSeconds>3600</MaxAgeSeconds>
  </CORSRule>
</CORSConfiguration>
XML

for bucket in crm-dev crm-test; do
  mc mb --ignore-existing "local/$bucket"
  mc cors set "local/$bucket" /tmp/cors.xml
done
