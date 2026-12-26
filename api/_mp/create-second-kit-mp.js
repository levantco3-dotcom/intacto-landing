const crypto = require('crypto');
const { verifyOrder, withinSecondKitWindow } = require('../_lib/order-token');
const { kvGetJSON, kvSetJSON } = require('../_lib/kv');
const { baseUrlFrom, createPreference } = require('../_lib/mp');

// Segundo kit para quien pagó en línea: un pago aparte de $87.920 (20 % sobre
// $109.900) con la misma dirección del pedido original. Al aprobarse, el
// webhook de Mercado Pago crea una orden nueva con la etiqueta del segundo kit y el
// pedido de origen, para despacharlas juntas.
const SECOND_KIT_ONLINE_PRICE_COP = 87920;
const PENDING_TTL_SECONDS = 30 * 60;

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).json({ success: false, error: 'Método no permitido' });
    return;
  }

  const payload = verifyOrder((req.body || {}).token);

  if (!payload || payload.pago !== 'online' || !payload.ref) {
    res.status(400).json({ success: false, error: 'Pedido no válido' });
    return;
  }

  if (!withinSecondKitWindow(payload.createdAt)) {
    res.status(410).json({ success: false, error: 'La oferta del segundo kit terminó' });
    return;
  }

  if (payload.hasSecondKit) {
    res.status(409).json({ success: false, error: 'Tu pedido ya incluye el segundo kit' });
    return;
  }

  if (!process.env.MP_ACCESS_TOKEN || !process.env.KV_REST_API_URL || !process.env.KV_REST_API_TOKEN) {
    res.status(500).json({ success: false, error: 'Configuración del servidor incompleta' });
    return;
  }

  try {
    const original = await kvGetJSON(`mp:pending:${payload.ref}`);

    if (!original || !original.processed) {
      res.status(404).json({ success: false, error: 'No encontramos tu pedido' });
      return;
    }

    if (original.secondKitRef) {
      const previous = await kvGetJSON(`mp:pending:${original.secondKitRef}`);
      if (previous && previous.processed) {
        res.status(409).json({ success: false, error: 'Ya pagaste el segundo kit' });
        return;
      }
    }

    const reference = crypto.randomBytes(16).toString('hex');

    await kvSetJSON(`mp:pending:${reference}`, {
      nombre: original.nombre,
      apellidos: original.apellidos,
      telefono: original.telefono,
      direccion: original.direccion,
      direccion2: original.direccion2,
      departamento: original.departamento,
      ciudad: original.ciudad,
      email: original.email,
      prizeIds: [],
      wonSecondKitDiscount: false,
      kitPrice: SECOND_KIT_ONLINE_PRICE_COP,
      secondKitPrice: 0,
      amount: SECOND_KIT_ONLINE_PRICE_COP,
      extraTags: ['segundo-kit-gracias', `pedido-origen:${original.shopifyOrderName}`],
      secondKitOnly: true,
      eventId: reference,
      attribution: original.attribution,
      clientIp: original.clientIp,
      clientUserAgent: original.clientUserAgent,
      processed: false,
      createdAt: Date.now()
    }, PENDING_TTL_SECONDS);

    // Se recuerda en el pedido original para no ofrecer el pago dos veces.
    await kvSetJSON(`mp:pending:${payload.ref}`, { ...original, secondKitRef: reference }, 2 * 24 * 60 * 60);

    const { initPoint } = await createPreference({
      reference,
      amount: SECOND_KIT_ONLINE_PRICE_COP,
      title: 'Segundo Sistema Día Uno',
      baseUrl: baseUrlFrom(req),
      ttlSeconds: PENDING_TTL_SECONDS
    });

    res.status(200).json({ success: true, orderId: reference, initPoint });
  } catch (err) {
    console.error('create-second-kit-mp: excepción inesperada', err && err.message ? err.message : err);
    res.status(500).json({ success: false, error: 'No se pudo preparar el pago' });
  }
};
