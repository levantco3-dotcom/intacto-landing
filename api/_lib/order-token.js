const crypto = require('crypto');

// Token firmado que viaja del checkout a /gracias y a los endpoints del
// segundo kit. Mismo esquema que wheel-token.js, pero con otro prefijo en
// la firma para que un token de ruleta nunca valga como token de pedido.
const ORDER_TOKEN_TTL_MS = 48 * 60 * 60 * 1000; // 2 días: cubre la ventana de 24 h de la oferta con margen
const SECOND_KIT_WINDOW_MS = 24 * 60 * 60 * 1000;

function getSecret() {
  const secret = process.env.WHEEL_SIGNING_SECRET;
  if (!secret) throw new Error('Falta WHEEL_SIGNING_SECRET en las variables de entorno');
  return secret;
}

function base64url(input) {
  return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64urlDecode(input) {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = padded.length % 4 === 0 ? '' : '='.repeat(4 - (padded.length % 4));
  return Buffer.from(padded + pad, 'base64').toString('utf8');
}

function sign(payloadPart) {
  return crypto.createHmac('sha256', getSecret()).update(`order:${payloadPart}`).digest('hex');
}

function signOrder(data) {
  const payload = { ...data, expiresAt: Date.now() + ORDER_TOKEN_TTL_MS };
  const payloadPart = base64url(JSON.stringify(payload));
  return `${payloadPart}.${sign(payloadPart)}`;
}

// Devuelve el payload si el token es válido y no venció; null en cualquier otro caso.
function verifyOrder(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [payloadPart, signature] = token.split('.');
  if (!payloadPart || !signature) return null;

  let expected;
  try {
    expected = sign(payloadPart);
  } catch (err) {
    return null;
  }

  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  let payload;
  try {
    payload = JSON.parse(base64urlDecode(payloadPart));
  } catch (err) {
    return null;
  }

  if (!payload || typeof payload.expiresAt !== 'number' || Date.now() > payload.expiresAt) return null;
  return payload;
}

// La oferta del segundo kit vale 24 h desde la hora real del pedido.
function withinSecondKitWindow(createdAt) {
  return typeof createdAt === 'number' && Date.now() - createdAt <= SECOND_KIT_WINDOW_MS;
}

module.exports = { signOrder, verifyOrder, withinSecondKitWindow, SECOND_KIT_WINDOW_MS };
