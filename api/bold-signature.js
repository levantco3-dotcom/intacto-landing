const { computeSignature } = require('./_lib/bold');
const { kvGetJSON } = require('./_lib/kv');

// La firma de integridad se calcula SOLO con datos del servidor: el cliente
// manda únicamente la referencia (orderId) y el monto y la moneda salen del
// pedido pendiente guardado en Redis por create-bold-order / create-second-kit-bold.
// Cualquier amount o currency que venga en la petición se ignora.
module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Método no permitido' });
    return;
  }

  const { orderId } = req.body || {};

  if (!orderId || typeof orderId !== 'string' || !/^[a-f0-9]{32}$/.test(orderId)) {
    res.status(400).json({ error: 'Referencia inválida' });
    return;
  }

  try {
    const pending = await kvGetJSON(`bold:pending:${orderId}`);

    // Vencido, inexistente o ya pagado: no se firma.
    if (!pending || pending.processed) {
      res.status(404).json({ error: 'Pedido no encontrado o ya procesado' });
      return;
    }

    const amount = pending.amount;
    if (!Number.isInteger(amount) || amount < 1000) {
      console.error('bold-signature: monto inválido en el pedido pendiente', orderId);
      res.status(500).json({ error: 'No se pudo generar la firma' });
      return;
    }

    const signature = computeSignature({ orderId, amount, currency: 'COP' });
    res.status(200).json({ signature });
  } catch (err) {
    console.error('bold-signature: excepción inesperada', err && err.message ? err.message : err);
    res.status(500).json({ error: 'No se pudo generar la firma' });
  }
};
