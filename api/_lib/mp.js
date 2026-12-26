const crypto = require('crypto');

// Mercado Pago Checkout Pro (Colombia). Sin SDK: un fetch, como el resto del proyecto.
// Variables: MP_ACCESS_TOKEN (crear preferencias y consultar pagos) y
// MP_WEBHOOK_SECRET (firma de las notificaciones). Nunca se imprimen.

const MP_API = 'https://api.mercadopago.com';
const REFERENCE_REGEX = /^[a-f0-9]{32}$/;

function getAccessToken() {
  const token = process.env.MP_ACCESS_TOKEN;
  if (!token) throw new Error('Falta MP_ACCESS_TOKEN en las variables de entorno');
  return token;
}

// Dominio público desde el que se atendió la petición (el preview o el dominio real).
function baseUrlFrom(req) {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (!/^[a-z0-9.-]+(:\d+)?$/i.test(host)) throw new Error('Host inválido');
  return `https://${host}`;
}

// Fecha ISO con el desfase de Colombia (UTC-5, sin horario de verano), como pide la API.
function colombiaIso(ms) {
  return new Date(ms - 5 * 60 * 60 * 1000).toISOString().replace('Z', '-05:00');
}

// Crea la preferencia en el servidor. El monto y la referencia salen del pedido
// guardado por el servidor: el navegador no manda ninguno de los dos.
async function createPreference({ reference, amount, title, baseUrl, ttlSeconds }) {
  const back = `${baseUrl}/gracias/?pago=mp&ref=${reference}`;
  const body = {
    items: [{ id: 'sistema-dia-uno', title, quantity: 1, unit_price: amount, currency_id: 'COP' }],
    external_reference: reference,
    back_urls: { success: back, pending: back, failure: `${baseUrl}/checkout/?pago=fallo` },
    auto_return: 'approved',
    notification_url: `${baseUrl}/api/mp-webhook`,
    statement_descriptor: 'INTACTO',
    // Sin efectivo (Efecty y similares): no se pagan dentro de los 30 min que dura el pedido pendiente.
    payment_methods: { excluded_payment_types: [{ id: 'ticket' }] },
    expires: true,
    expiration_date_from: colombiaIso(Date.now()),
    expiration_date_to: colombiaIso(Date.now() + ttlSeconds * 1000)
  };

  const response = await fetch(`${MP_API}/checkout/preferences`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${getAccessToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.init_point) {
    // Solo el estado y el código de error de MP: nada de credenciales ni datos del cliente.
    throw new Error(`Mercado Pago rechazó la preferencia (HTTP ${response.status}${data && data.error ? ', ' + data.error : ''}${data && data.message ? ', ' + data.message : ''})`);
  }
  return { preferenceId: data.id, initPoint: data.init_point };
}

// Consulta el pago por su ID: es la fuente de verdad (el cuerpo de la notificación no se usa).
// Devuelve null si el pago no existe (404); lanza si hay otro error (para que MP reintente).
async function getPayment(paymentId) {
  const response = await fetch(`${MP_API}/v1/payments/${encodeURIComponent(paymentId)}`, {
    headers: { Authorization: `Bearer ${getAccessToken()}` }
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Mercado Pago respondió HTTP ${response.status} al consultar el pago`);
  return response.json();
}

// Firma de la notificación. Header x-signature = "ts=<...>,v1=<hex>". Se firma con HMAC-SHA256
// y la clave secreta de la aplicación el texto "id:<data.id>;request-id:<x-request-id>;ts:<ts>;"
// (las partes que no lleguen se omiten). data.id sale del query string; si es alfanumérico, en minúsculas.
// OJO: esta plantilla no pudo confirmarse en las páginas de documentación leídas (ver CLAUDE.md);
// se confirma con la primera notificación real de prueba.
function verifyWebhookSignature({ signatureHeader, requestId, dataId }) {
  const secret = process.env.MP_WEBHOOK_SECRET;
  if (!secret) throw new Error('Falta MP_WEBHOOK_SECRET en las variables de entorno');
  if (!signatureHeader || typeof signatureHeader !== 'string') return false;

  let ts = null;
  let v1 = null;
  signatureHeader.split(',').forEach((part) => {
    const i = part.indexOf('=');
    if (i < 0) return;
    const key = part.slice(0, i).trim();
    const value = part.slice(i + 1).trim();
    if (key === 'ts') ts = value;
    if (key === 'v1') v1 = value;
  });
  if (!ts || !v1) return false;

  let manifest = '';
  if (dataId) manifest += `id:${/^[a-z0-9]+$/i.test(dataId) ? dataId.toLowerCase() : dataId};`;
  if (requestId) manifest += `request-id:${requestId};`;
  manifest += `ts:${ts};`;

  const expected = crypto.createHmac('sha256', secret).update(manifest).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(v1.toLowerCase());
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

module.exports = { REFERENCE_REGEX, baseUrlFrom, createPreference, getPayment, verifyWebhookSignature };
