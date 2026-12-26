const crypto = require('crypto');
const { verifyToken } = require('./_lib/wheel-token');
const { kvSetJSON } = require('./_lib/kv');
const { sanitizeAttribution, clientInfo } = require('./_lib/atribucion');
const { baseUrlFrom, buildCheckoutUrl } = require('./_lib/wompi');

const KIT_PRICE_COP = 109900;
const SECOND_KIT_PRICE_COP = 76930; // $109.900 con 30% off de la ruleta
const PENDING_TTL_SECONDS = 30 * 60; // 30 minutos para completar el pago (la preferencia vence igual)
const PHONE_REGEX = /^\d{10}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).json({ success: false, error: 'Método no permitido' });
    return;
  }

  const {
    nombre,
    apellidos,
    telefono,
    direccion,
    direccion2,
    departamento,
    ciudad,
    email,
    wheelTokens,
    wantsSecondKit
  } = req.body || {};

  // El correo y las indicaciones (direccion2) son opcionales desde el checkout nuevo.
  if (!nombre || !apellidos || !telefono || !direccion || !departamento || !ciudad) {
    res.status(400).json({ success: false, error: 'Faltan datos del formulario' });
    return;
  }

  if (!PHONE_REGEX.test(telefono)) {
    res.status(400).json({ success: false, error: 'El WhatsApp debe tener exactamente 10 dígitos, sin indicativo' });
    return;
  }

  if (email && !EMAIL_REGEX.test(email)) {
    res.status(400).json({ success: false, error: 'El correo electrónico no es válido' });
    return;
  }

  if (!process.env.WOMPI_PUBLIC_KEY || !process.env.WOMPI_INTEGRITY_SECRET || !process.env.KV_REST_API_URL || !process.env.KV_REST_API_TOKEN) {
    res.status(500).json({ success: false, error: 'Configuración del servidor incompleta' });
    return;
  }

  // Mismo criterio que create-order.js: el premio nunca se confía a lo que
  // mande el cliente, cada token se vuelve a verificar acá.
  const prizeIds = Array.isArray(wheelTokens)
    ? Array.from(new Set(wheelTokens.map((t) => verifyToken(t)).filter(Boolean)))
    : [];

  const wonSecondKitDiscount = prizeIds.includes('segundo-kit-30') && wantsSecondKit === true;

  // Sin descuento automático por pagar en línea: el precio es el mismo que contra
  // entrega. Solo el premio "5% off pago ya" de la ruleta, si el cliente lo ganó
  // (token verificado arriba), rebaja el pago en línea.
  const onlineDiscountRate = prizeIds.includes('prepago-5') ? 0.05 : 0;
  const onlineFactor = 1 - onlineDiscountRate;

  const kitPrice = Math.round(KIT_PRICE_COP * onlineFactor);
  const secondKitPrice = wonSecondKitDiscount ? Math.round(SECOND_KIT_PRICE_COP * onlineFactor) : 0;
  const amount = kitPrice + secondKitPrice;

  // La orden en Shopify NO se crea acá. Solo se guarda temporalmente en
  // Redis (Upstash) lo necesario para crearla cuando llegue la
  // confirmación real de Wompi por evento — así nunca aparece un pedido
  // en Shopify (ni su notificación de venta) mientras el cliente todavía
  // no pagó nada.
  const reference = crypto.randomBytes(16).toString('hex'); // 32 chars hex; es la referencia de la transacción en Wompi

  const attribution = sanitizeAttribution(req.body);
  const { clientIp, clientUserAgent } = clientInfo(req);

  const pendingOrder = {
    nombre,
    apellidos,
    telefono,
    direccion,
    direccion2,
    departamento,
    ciudad,
    email,
    prizeIds,
    wonSecondKitDiscount,
    kitPrice,
    secondKitPrice,
    amount,
    // La referencia hace de event_id: el navegador (gracias) y la Conversions
    // API del webhook mandan la Purchase con el mismo id y Meta deduplica.
    eventId: reference,
    // Para la Conversions API del webhook (el navegador ya no está presente):
    attribution,
    externalId: typeof req.body.externalId === 'string' ? req.body.externalId.slice(0, 80) : undefined,
    clientIp,
    clientUserAgent,
    eventSourceUrl: typeof req.body.eventSourceUrl === 'string' ? req.body.eventSourceUrl.slice(0, 300) : undefined,
    processed: false,
    createdAt: Date.now()
  };

  try {
    await kvSetJSON(`wompi:pending:${reference}`, pendingOrder, PENDING_TTL_SECONDS);

    // La URL del Web Checkout se arma aquí con el monto del servidor y se firma; el navegador solo redirige.
    const checkoutUrl = buildCheckoutUrl({
      reference,
      amountCop: amount,
      baseUrl: baseUrlFrom(req),
      ttlSeconds: PENDING_TTL_SECONDS
    });

    res.status(200).json({ success: true, orderId: reference, checkoutUrl });
  } catch (err) {
    console.error('create-wompi-order: excepción inesperada', err && err.message ? err.message : err);
    res.status(500).json({ success: false, error: 'No se pudo preparar el pago' });
  }
};
