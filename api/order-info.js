const { signOrder } = require('./_lib/order-token');
const { kvGetJSON } = require('./_lib/kv');

// Datos que muestra /gracias: nombre, número de pedido, forma de pago y hora
// real del pedido. Para contra entrega no hace falta (la página lee el token
// que le dio create-order); esto existe para el pago en línea, donde el cliente vuelve de
// la pasarela con solo la referencia y el pedido se crea por webhook.
module.exports = async (req, res) => {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Método no permitido' });
    return;
  }

  const ref = String((req.query && req.query.ref) || '');
  if (!/^[a-f0-9]{32}$/.test(ref)) {
    res.status(400).json({ error: 'Referencia inválida' });
    return;
  }

  try {
    const pending = await kvGetJSON(`mp:pending:${ref}`);
    if (!pending) {
      res.status(404).json({ error: 'Pedido no encontrado' });
      return;
    }

    res.setHeader('Cache-Control', 'no-store');

    // Mientras el webhook de Mercado Pago no haya creado la orden, el pago no está confirmado.
    if (!pending.processed) {
      res.status(200).json({ confirmed: false });
      return;
    }

    const createdAt = pending.paidAt || pending.createdAt;
    const secondKitOnly = !!pending.secondKitOnly;

    const token = signOrder({
      pago: 'online',
      pedido: pending.shopifyOrderName,
      ref,
      nombre: pending.nombre,
      createdAt,
      value: pending.amount,
      eventId: pending.eventId || ref,
      hasSecondKit: !!pending.wonSecondKitDiscount || secondKitOnly
    });

    res.status(200).json({
      confirmed: true,
      pago: 'online',
      nombre: pending.nombre,
      pedido: pending.shopifyOrderName,
      createdAt,
      value: pending.amount,
      eventId: pending.eventId || ref,
      hasSecondKit: !!pending.wonSecondKitDiscount || secondKitOnly,
      token
    });
  } catch (err) {
    console.error('order-info: excepción inesperada', err && err.message ? err.message : err);
    res.status(500).json({ error: 'No se pudo consultar el pedido' });
  }
};
