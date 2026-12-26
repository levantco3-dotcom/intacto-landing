'use strict';
// Eventos del navegador reenviados por el servidor (Conversions API), en el mismo dominio:
// los bloqueadores no lo detienen como al Pixel. Comparte event_id con el Pixel para deduplicar.
const { sendMetaEvent, productCustomData } = require('./_lib/meta-capi');
const { sanitizeAttribution, clientInfo } = require('./_lib/atribucion');

const ALLOWED = ['PageView', 'ViewContent', 'AddToCart', 'InitiateCheckout', 'AddPaymentInfo'];
const BOT = /bot|crawler|spider|facebookexternalhit|headless|lighthouse/i;
const txt = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n || 100) : undefined);

module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.status(405).end(); return; }
  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = null; } }
  if (!b || ALLOWED.indexOf(b.eventName) === -1 || typeof b.eventId !== 'string' || b.eventId.length < 8 || b.eventId.length > 100) {
    res.status(400).end();
    return;
  }
  const info = clientInfo(req);
  if (BOT.test(info.clientUserAgent || '')) { res.status(204).end(); return; }

  // Dedupe por reintentos del mismo event_id (si el KV no está disponible, sigue sin él).
  try {
    const kv = require('./_lib/kv');
    if (kv.kvSetNX && !(await kv.kvSetNX('meta:evt:' + b.eventId, '1', 3600))) { res.status(204).end(); return; }
  } catch (e) { /* sin KV: no pasa nada */ }

  const attr = sanitizeAttribution(b);
  const p = b.user && typeof b.user === 'object' ? b.user : {};
  const now = Math.floor(Date.now() / 1000);
  const ts = Number(b.ts);
  const eventTime = ts > now - 6 * 86400 && ts <= now ? ts : now;

  await sendMetaEvent({
    eventName: b.eventName,
    eventId: b.eventId,
    eventTime,
    eventSourceUrl: txt(b.eventSourceUrl, 300),
    // Los datos del producto los pone el servidor: el navegador no manda valores.
    customData: b.eventName === 'PageView' ? undefined : productCustomData(),
    user: {
      email: txt(p.email), telefono: txt(p.telefono, 20), nombre: txt(p.nombre), apellidos: txt(p.apellidos),
      ciudad: txt(p.ciudad), departamento: txt(p.departamento),
      externalId: txt(b.externalId, 80),
      fbp: attr.fbp, fbc: attr.fbc,
      clientIp: info.clientIp, clientUserAgent: info.clientUserAgent
    }
  });
  res.status(204).end();
};
