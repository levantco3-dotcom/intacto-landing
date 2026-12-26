const crypto = require('crypto');

// Wompi (Colombia): Web Checkout por redirección, consulta de transacciones y eventos.
// Variables: WOMPI_PUBLIC_KEY, WOMPI_PRIVATE_KEY, WOMPI_INTEGRITY_SECRET, WOMPI_EVENTS_SECRET.
// Nunca se imprimen ni se escriben en el código.

const REFERENCE_REGEX = /^[a-f0-9]{32}$/;
const CHECKOUT_URL = 'https://checkout.wompi.co/p/';

function env(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Falta ${name} en las variables de entorno`);
  return value;
}

function sha256Hex(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

// Sandbox o producción lo decide la llave privada (pub_test_/prv_test_ = sandbox, prod = producción).
function isSandbox() {
  return env('WOMPI_PRIVATE_KEY').startsWith('prv_test_');
}

function apiBase() {
  return isSandbox() ? 'https://sandbox.wompi.co/v1' : 'https://production.wompi.co/v1';
}

// Dominio público desde el que se atendió la petición (el preview o el dominio real).
function baseUrlFrom(req) {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (!/^[a-z0-9.-]+(:\d+)?$/i.test(host)) throw new Error('Host inválido');
  return `https://${host}`;
}

// Firma de integridad: SHA256 de "<referencia><monto en centavos><moneda>[<expiración>]<secreto de integridad>", en hexadecimal.
function integritySignature({ reference, amountInCents, currency, expirationTime }) {
  return sha256Hex(`${reference}${amountInCents}${currency}${expirationTime || ''}${env('WOMPI_INTEGRITY_SECRET')}`);
}

// URL del Web Checkout. El monto y la referencia salen del servidor; la firma impide que se alteren.
function buildCheckoutUrl({ reference, amountCop, baseUrl, ttlSeconds }) {
  const publicKey = env('WOMPI_PUBLIC_KEY');
  if (publicKey.startsWith('pub_test_') !== isSandbox()) {
    throw new Error('WOMPI_PUBLIC_KEY y WOMPI_PRIVATE_KEY son de ambientes distintos');
  }
  const amountInCents = String(Math.round(amountCop * 100));
  // DIAGNÓSTICO TEMPORAL (se quita): solo categorías, nunca valores.
  (function () {
    const cat = (v) => ({ prefijo: String(v || '').split('_').slice(0, 2).join('_') + '_', largo: String(v || '').length, espacios: /s/.test(String(v || '')), comillas: /["']/.test(String(v || '')) });
    console.log('WOMPI_DIAG ' + JSON.stringify({ pub: cat(process.env.WOMPI_PUBLIC_KEY), priv: cat(process.env.WOMPI_PRIVATE_KEY), integ: cat(process.env.WOMPI_INTEGRITY_SECRET), events: cat(process.env.WOMPI_EVENTS_SECRET) }));
  })();
  // PRUEBA: sin expiration-time para aislar el error «La firma es inválida» de sandbox.
  const expirationTime = undefined;
  const params = new URLSearchParams({
    'public-key': publicKey,
    currency: 'COP',
    'amount-in-cents': amountInCents,
    reference,
    'signature:integrity': integritySignature({ reference, amountInCents, currency: 'COP', expirationTime }),
    'redirect-url': `${baseUrl}/gracias/?pago=wompi&ref=${reference}`
  });
  if (expirationTime) params.set('expiration-time', expirationTime);
  return `${CHECKOUT_URL}?${params.toString()}`;
}

// Consulta la transacción con la llave privada. Devuelve null si no existe (404); lanza en otros errores.
async function getTransaction(transactionId) {
  const response = await fetch(`${apiBase()}/transactions/${encodeURIComponent(transactionId)}`, {
    headers: { Authorization: `Bearer ${env('WOMPI_PRIVATE_KEY')}` }
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Wompi respondió HTTP ${response.status} al consultar la transacción`);
  const body = await response.json();
  return body && body.data ? body.data : null;
}

// Checksum del evento: SHA256 de los valores de signature.properties (tomados de event.data, en ese
// orden) + timestamp + secreto de eventos. Se compara contra X-Event-Checksum o signature.checksum.
function verifyEventChecksum(event, headerChecksum) {
  const sig = event && event.signature;
  const received = String(headerChecksum || (sig && sig.checksum) || '');
  if (!sig || !Array.isArray(sig.properties) || sig.properties.length === 0 || !received || event.timestamp === undefined) return false;

  let concatenated = '';
  for (const path of sig.properties) {
    let value = event.data;
    for (const key of String(path).split('.')) value = value && typeof value === 'object' ? value[key] : undefined;
    if (value === undefined || value === null || typeof value === 'object') return false;
    concatenated += String(value);
  }
  concatenated += String(event.timestamp) + env('WOMPI_EVENTS_SECRET');

  const expected = Buffer.from(sha256Hex(concatenated).toUpperCase());
  const got = Buffer.from(received.toUpperCase());
  return expected.length === got.length && crypto.timingSafeEqual(expected, got);
}

module.exports = { REFERENCE_REGEX, isSandbox, baseUrlFrom, buildCheckoutUrl, getTransaction, integritySignature, verifyEventChecksum };
