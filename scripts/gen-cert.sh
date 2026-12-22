#!/usr/bin/env bash
# Generate a self-signed certificate for LAN HTTPS access (camera requires a secure context).
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CERT_DIR="${CERT_DIR:-$ROOT_DIR/.runtime/certs}"
mkdir -p "$CERT_DIR"

LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
if [ -z "$LAN_IP" ]; then
  LAN_IP="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src"){print $(i+1); exit}}' || true)"
fi
if [ -z "$LAN_IP" ]; then LAN_IP="127.0.0.1"; fi
HOST_NAME="$(hostname 2>/dev/null || echo recomputer)"
SAN="DNS:localhost,DNS:${HOST_NAME},IP:127.0.0.1,IP:${LAN_IP}"

if [ -s "$CERT_DIR/cert.pem" ] && [ -s "$CERT_DIR/key.pem" ]; then
  echo "[cert] reusing $CERT_DIR/cert.pem (SAN: $SAN)"
  exit 0
fi

if ! command -v openssl >/dev/null 2>&1; then
  echo "[cert] openssl not found; install openssl or provide CERT_FILE/KEY_FILE manually." >&2
  exit 1
fi

openssl req -x509 -newkey rsa:2048 -sha256 -days 825 -nodes \
  -keyout "$CERT_DIR/key.pem" -out "$CERT_DIR/cert.pem" \
  -subj "/CN=${LAN_IP}" \
  -addext "subjectAltName=${SAN}" >/dev/null 2>&1
chmod 600 "$CERT_DIR/key.pem"
chmod 644 "$CERT_DIR/cert.pem"
echo "[cert] generated self-signed certificate for ${SAN}"
