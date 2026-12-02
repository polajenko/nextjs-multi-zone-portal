#!/bin/sh
# TEST ONLY: runs in the OpenLDAP container of compose.ldap-test.yaml before
# the server starts. The first time (empty ldap-test-certs volume) it makes a
# fresh test CA and a server certificate for the name "openldap", signs it,
# and throws the CA's private key away. It makes new ones when the old ones
# end within a day (they last 30 days). The portal trusts ca.crt through
# LDAP_CA_FILE. Nothing here is committed or reused elsewhere.
set -eu
dir=/container/service/slapd/assets/certs
if [ ! -s "$dir/ca.crt" ] || ! openssl x509 -checkend 86400 -noout -in "$dir/ldap.crt" >/dev/null 2>&1; then
  tmp=$(mktemp -d)
  openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj "/CN=portal-demo LDAP test CA" \
    -keyout "$tmp/ca.key" -out "$tmp/ca.crt" 2>/dev/null
  openssl req -newkey rsa:2048 -nodes -subj "/CN=openldap" -keyout "$dir/ldap.key" -out "$tmp/ldap.csr" 2>/dev/null
  printf 'subjectAltName=DNS:openldap\nextendedKeyUsage=serverAuth\n' > "$tmp/ext"
  openssl x509 -req -in "$tmp/ldap.csr" -CA "$tmp/ca.crt" -CAkey "$tmp/ca.key" -CAcreateserial \
    -days 30 -extfile "$tmp/ext" -out "$dir/ldap.crt" 2>/dev/null
  cp "$tmp/ca.crt" "$dir/ca.crt"
  chmod 644 "$dir/ca.crt" "$dir/ldap.crt"
  rm -rf "$tmp"
  echo "make-certs: made a new test CA and server certificate"
fi
exec /container/tool/run --copy-service
