// Datos de atribución que manda el navegador (cookies _fbp/_fbc de Meta y UTM).
// Todo es texto del cliente: se limpia y se acota antes de usarlo.
const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid'];

function clean(value) {
  if (typeof value !== 'string') return undefined;
  const v = value.trim().slice(0, 200);
  return v && !/[\u0000-\u001f]/.test(v) ? v : undefined;
}

function sanitizeAttribution(body) {
  const src = body && typeof body.atribucion === 'object' && body.atribucion ? body.atribucion : {};
  const utm = {};
  const rawUtm = src.utm && typeof src.utm === 'object' ? src.utm : {};
  UTM_KEYS.forEach((k) => { const v = clean(rawUtm[k]); if (v) utm[k] = v; });
  const out = { utm };
  const fbp = clean(src.fbp);
  const fbc = clean(src.fbc);
  if (fbp && /^fb\.\d\.\d+\.\d+$/.test(fbp)) out.fbp = fbp;
  if (fbc && /^fb\.\d\.\d+\..+$/.test(fbc)) out.fbc = fbc;
  return out;
}

// Los UTM viajan al pedido de Shopify como atributos adicionales.
function utmCustomAttributes(utm) {
  return Object.keys(utm || {}).map((key) => ({ key, value: utm[key] }));
}

function clientInfo(req) {
  const forwardedFor = req.headers['x-forwarded-for'];
  const ip = Array.isArray(forwardedFor)
    ? forwardedFor[0]
    : (forwardedFor || '').split(',')[0].trim() || (req.socket && req.socket.remoteAddress);
  return { clientIp: ip || undefined, clientUserAgent: req.headers['user-agent'] || undefined };
}

module.exports = { sanitizeAttribution, utmCustomAttributes, clientInfo };
