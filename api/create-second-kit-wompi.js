const crypto = require('crypto');
const { verifyOrder, withinSecondKitWindow } = require('./_lib/order-token');
const { kvGetJSON, kvSetJSON } = require('./_lib/kv');
const { baseUrlFrom, buildCheckoutUrl } = require('./_lib/wompi');

// Segundo kit para quien pagó en línea: un pago aparte de $87.920 (20 % sobre
// $109.900) con la misma dirección del pedido original. Al aprobarse, el
// evento de Wompi crea una orden nueva con la etiqueta del segundo kit y el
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

  if (!process.env.WOMPI_PUBLIC_KEY || !process.env.WOMPI_INTEGRITY_SECRET || !process.env.KV_REST_API_URL || !process.env.KV_REST_API_TOKEN) {
    res.status(500).json({ success: false, error: 'Configuración del servidor incompleta' });
    return;
  }

  try {
    const original = await kvGetJSON(`wompi:pending:${payload.ref}`);

    if (!original || !original.processed) {
      res.status(404).json({ success: false, error: 'No encontramos tu pedido' });
      return;
    }

    if (original.secondKitRef) {
      const previous = await kvGetJSON(`wompi:pending:${original.secondKitRef}`);
      if (previous && previous.processed) {
        res.status(409).json({ success: false, error: 'Ya pagaste el segundo kit' });
        return;
      }
    }

    const reference = crypto.randomBytes(16).toString('hex');

    await kvSetJSON(`wompi:pending:${reference}`, {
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
      externalId: original.externalId,
      clientIp: original.clientIp,
      clientUserAgent: original.clientUserAgent,
      processed: false,
      createdAt: Date.now()
    }, PENDING_TTL_SECONDS);

    // Se recuerda en el pedido original para no ofrecer el pago dos veces.
    await kvSetJSON(`wompi:pending:${payload.ref}`, { ...original, secondKitRef: reference }, 2 * 24 * 60 * 60);

    const checkoutUrl = buildCheckoutUrl({
      reference,
      amountCop: SECOND_KIT_ONLINE_PRICE_COP,
      baseUrl: baseUrlFrom(req),
      ttlSeconds: PENDING_TTL_SECONDS
    });

    res.status(200).json({ success: true, orderId: reference, checkoutUrl });
  } catch (err) {
    console.error('create-second-kit-wompi: excepción inesperada', err && err.message ? err.message : err);
    res.status(500).json({ success: false, error: 'No se pudo preparar el pago' });
  }
};
