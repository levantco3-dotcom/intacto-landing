'use strict';
// Envío de eventos a la Conversions API de Meta. Un solo lugar para todos los eventos
// (PageView, ViewContent, AddToCart, InitiateCheckout, AddPaymentInfo y Purchase).
// Nunca debe tumbar el flujo del cliente: los errores se registran y se ignoran.
const crypto = require('crypto');

const GRAPH_VERSION = 'v21.0';
const PIXEL_ID = () => process.env.META_PIXEL_ID || '2177392419686177';
// Mismo id de contenido en navegador y servidor. Verificar que coincide con la variante del kit.
const CONTENT_ID = process.env.META_CONTENT_ID || '51505106354422';
const PRODUCT = { name: 'Sistema Día Uno', price: 109900, currency: 'COP' };

const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');
const plain = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const hashPlain = (v) => { const n = plain(v); return n ? sha(n) : undefined; };
const hashEmail = (v) => { const n = String(v || '').trim().toLowerCase(); return n ? sha(n) : undefined; };
// Meta pide el teléfono con código de país: en Colombia 10 dígitos -> 57 + 10 dígitos.
const hashPhone = (v) => {
  const d = String(v || '').replace(/\D+/g, '');
  if (!d) return undefined;
  return sha(d.length === 10 ? '57' + d : d);
};

function productCustomData(extra) {
  return Object.assign({
    content_ids: [CONTENT_ID],
    content_type: 'product',
    content_name: PRODUCT.name,
    contents: [{ id: CONTENT_ID, quantity: 1, item_price: PRODUCT.price }],
    value: PRODUCT.price,
    currency: PRODUCT.currency,
    num_items: 1
  }, extra || {});
}

// ev: { eventName, eventId, eventTime?, eventSourceUrl, customData?, user?: {email, telefono, nombre,
//        apellidos, ciudad, departamento, externalId, fbp, fbc, clientIp, clientUserAgent} }
async function sendMetaEvent(ev) {
  const token = process.env.META_CAPI_ACCESS_TOKEN;
  if (!token) { console.error('Meta CAPI: falta META_CAPI_ACCESS_TOKEN, se omite ' + ev.eventName); return false; }
  const u = ev.user || {};
  const user_data = {
    em: hashEmail(u.email),
    ph: hashPhone(u.telefono),
    fn: hashPlain(u.nombre),
    ln: hashPlain(u.apellidos),
    ct: hashPlain(u.ciudad),
    st: hashPlain(u.departamento),
    country: sha('co'),
    external_id: u.externalId ? sha(String(u.externalId)) : undefined,
    client_ip_address: u.clientIp || undefined,
    client_user_agent: u.clientUserAgent || undefined,
    fbp: u.fbp || undefined,
    fbc: u.fbc || undefined
  };
  Object.keys(user_data).forEach((k) => user_data[k] === undefined && delete user_data[k]);

  const payload = {
    event_name: ev.eventName,
    event_time: ev.eventTime || Math.floor(Date.now() / 1000),
    event_id: ev.eventId,
    event_source_url: ev.eventSourceUrl,
    action_source: 'website',
    user_data
  };
  if (ev.customData && Object.keys(ev.customData).length) payload.custom_data = ev.customData;

  const body = { data: [payload] };
  if (process.env.META_TEST_EVENT_CODE) body.test_event_code = process.env.META_TEST_EVENT_CODE;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const r = await fetch(
      `https://graph.facebook.com/${GRAPH_VERSION}/${PIXEL_ID()}/events?access_token=${encodeURIComponent(token)}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: controller.signal }
    );
    if (!r.ok) { console.error('Meta CAPI: error', ev.eventName, await r.text().catch(() => r.status)); return false; }
    return true;
  } catch (err) {
    console.error('Meta CAPI: no se pudo enviar ' + ev.eventName, err.message || err);
    return false;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { sendMetaEvent, productCustomData, CONTENT_ID, PRODUCT };
