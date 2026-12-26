const { REFERENCE_REGEX, isSandbox, getTransaction, verifyEventChecksum } = require('./_lib/wompi');
const { kvGetJSON, kvSetJSON, kvSetNX } = require('./_lib/kv');
const { utmCustomAttributes } = require('./_lib/atribucion');
const { sendMetaEvent, productCustomData, CONTENT_ID } = require('./_lib/meta-capi');

const PROCESSED_TTL_SECONDS = 2 * 24 * 60 * 60;
const REVIEW_TTL_SECONDS = 30 * 24 * 60 * 60; // pagos que requieren revisión manual: 30 días
const LOCK_TTL_SECONDS = 120;

// Una transacción aprobada que NO se pudo convertir en orden nunca se descarta en silencio:
// se guarda la transacción consultada a Wompi (Redis, clave wompi:review:*) y se deja una línea
// de log fácil de buscar ("WOMPI_WEBHOOK_REVISAR"). El log no lleva datos personales.
async function flagForReview(reason, transactionId, tx, extra) {
  console.error('WOMPI_WEBHOOK_REVISAR ' + JSON.stringify({
    motivo: reason,
    transaccion: transactionId,
    estado: tx ? tx.status : null,
    referencia: tx ? tx.reference || null : null,
    monto_centavos: tx ? tx.amount_in_cents : null,
    moneda: tx ? tx.currency : null,
    ...(extra || {})
  }));
  try {
    await kvSetJSON(`wompi:review:${transactionId}`, { reason, receivedAt: Date.now(), extra: extra || null, transaction: tx }, REVIEW_TTL_SECONDS);
  } catch (err) {
    console.error('WOMPI_WEBHOOK_REVISAR no se pudo guardar en Redis:', err && err.message ? err.message : err);
  }
}

const ORDER_CREATE_MUTATION = `
  mutation orderCreate($order: OrderCreateOrderInput!, $options: OrderCreateOptionsInput) {
    orderCreate(order: $order, options: $options) {
      order {
        id
        name
      }
      userErrors {
        field
        message
      }
    }
  }
`;

async function shopifyGraphQL(query, variables) {
  const shopDomain = process.env.SHOPIFY_SHOP_DOMAIN;
  const accessToken = process.env.SHOPIFY_ACCESS_TOKEN;

  const response = await fetch(`https://${shopDomain}/admin/api/2025-01/graphql.json`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Access-Token': accessToken
    },
    body: JSON.stringify({ query, variables })
  });

  return response.json();
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Método no permitido' });
    return;
  }

  const event = req.body && typeof req.body === 'object' ? req.body : null;

  let checksumValid;
  try {
    checksumValid = !!event && verifyEventChecksum(event, req.headers['x-event-checksum']);
  } catch (err) {
    console.error('wompi-webhook: no se pudo verificar el checksum:', err && err.message ? err.message : err);
    res.status(500).json({ error: 'No se pudo verificar el checksum' });
    return;
  }

  if (!checksumValid) {
    console.error('WOMPI_WEBHOOK_CHECKSUM_INVALIDO ' + JSON.stringify({ evento: event && event.event || null, tieneHeader: !!req.headers['x-event-checksum'], tieneFirma: !!(event && event.signature) }));
    res.status(401).json({ error: 'Checksum inválido' });
    return;
  }

  // Solo interesan las transacciones. Los demás eventos se confirman y se ignoran.
  const eventTx = event.data && event.data.transaction;
  const transactionId = eventTx && eventTx.id ? String(eventTx.id) : '';
  if (event.event !== 'transaction.updated' || !/^[A-Za-z0-9_-]{3,80}$/.test(transactionId)) {
    console.log('wompi-webhook: evento sin acción', event.event || 'sin tipo');
    res.status(200).json({ received: true });
    return;
  }

  try {
    // La verdad sale de Wompi (consulta con la llave privada), no del cuerpo del evento.
    const tx = await getTransaction(transactionId);

    if (!tx) {
      console.log('wompi-webhook: la transacción', transactionId, 'no existe en Wompi');
      res.status(200).json({ received: true, warning: 'transacción no encontrada' });
      return;
    }

    if (tx.status !== 'APPROVED') {
      console.log('wompi-webhook: transacción', transactionId, 'en estado', tx.status, ', sin acción');
      res.status(200).json({ received: true, status: tx.status });
      return;
    }

    // Una transacción de sandbox nunca debe crear un pedido real en producción.
    if (process.env.VERCEL_ENV === 'production' && (event.environment !== 'prod' || isSandbox())) {
      await flagForReview('Transacción de sandbox recibida en producción', transactionId, tx, { ambiente_evento: event.environment || null });
      res.status(200).json({ received: true, warning: 'sandbox en producción', guardado: true });
      return;
    }

    const reference = tx.reference;

    if (!reference || !REFERENCE_REGEX.test(String(reference))) {
      await flagForReview('Transacción aprobada sin referencia válida: no se puede identificar el pedido', transactionId, tx);
      res.status(200).json({ received: true, warning: 'sin referencia', guardado: true });
      return;
    }

    const kvKey = `wompi:pending:${reference}`;
    const pending = await kvGetJSON(kvKey);

    if (!pending) {
      // Vencido (pasaron los 30 min), referencia desconocida o Redis perdió el dato.
      await flagForReview('Transacción aprobada pero no hay pedido pendiente en Redis (venció, referencia desconocida o Redis perdió el dato)', transactionId, tx);
      res.status(200).json({ received: true, warning: 'pedido pendiente no encontrado', guardado: true });
      return;
    }

    if (pending.processed) {
      // Reintento de un evento ya procesado: no se vuelve a crear la orden ni a avisar a Meta.
      res.status(200).json({ received: true, alreadyProcessed: true });
      return;
    }

    // El monto esperado es el del pedido guardado en el servidor: exacto, en centavos y en COP.
    const expectedCents = pending.amount * 100;
    if (!Number.isInteger(tx.amount_in_cents)) {
      await flagForReview('amount_in_cents no llegó o no es entero: no se puede verificar el monto', transactionId, tx, { esperado_centavos: expectedCents });
      res.status(200).json({ received: true, warning: 'monto no verificable', guardado: true });
      return;
    }

    if (tx.currency !== 'COP' || tx.amount_in_cents !== expectedCents) {
      await flagForReview('El monto o la moneda de la transacción no coinciden con el pedido', transactionId, tx, { esperado_centavos: expectedCents, reportado_centavos: tx.amount_in_cents, moneda: tx.currency });
      res.status(200).json({ received: true, warning: 'monto no coincide', guardado: true });
      return;
    }

    const shopDomain = process.env.SHOPIFY_SHOP_DOMAIN;
    const accessToken = process.env.SHOPIFY_ACCESS_TOKEN;
    const variantId = process.env.SHOPIFY_VARIANT_ID;

    if (!shopDomain || !accessToken || !variantId) {
      // Se guarda la transacción aprobada para no perderla; Wompi reintentará.
      await flagForReview('Configuración de Shopify incompleta en este entorno: transacción aprobada sin orden', transactionId, tx, { esperado_centavos: expectedCents });
      res.status(500).json({ error: 'Configuración del servidor incompleta' });
      return;
    }

    // Candado: dos eventos simultáneos de la misma transacción no crean dos órdenes.
    const gotLock = await kvSetNX(`wompi:lock:${reference}`, transactionId, LOCK_TTL_SECONDS);
    if (!gotLock) {
      res.status(200).json({ received: true, alreadyProcessing: true });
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
      prizeIds,
      wonSecondKitDiscount,
      kitPrice,
      secondKitPrice,
      amount,
      extraTags,
      eventId: pendingEventId,
      attribution,
      externalId,
      clientIp,
      clientUserAgent,
      eventSourceUrl
    } = pending;

    const lineItems = [
      {
        variantId: `gid://shopify/ProductVariant/${variantId}`,
        quantity: 1,
        priceSet: { shopMoney: { amount: String(kitPrice), currencyCode: 'COP' } }
      }
    ];

    if (wonSecondKitDiscount) {
      lineItems.push({
        variantId: `gid://shopify/ProductVariant/${variantId}`,
        quantity: 1,
        priceSet: { shopMoney: { amount: String(secondKitPrice), currencyCode: 'COP' } }
      });
    }

    // La orden se crea YA pagada: transacción capturada por una pasarela externa (Wompi).
    const order = {
      lineItems,
      ...(email ? { email } : {}),
      shippingAddress: {
        firstName: nombre,
        lastName: apellidos,
        address1: direccion,
        ...(direccion2 ? { address2: direccion2 } : {}),
        city: ciudad,
        province: departamento,
        phone: telefono,
        countryCode: 'CO'
      },
      phone: telefono,
      financialStatus: 'PAID',
      transactions: [
        {
          kind: 'SALE',
          status: 'SUCCESS',
          gateway: 'Wompi',
          amountSet: { shopMoney: { amount: String(amount), currencyCode: 'COP' } }
        }
      ]
    };

    const tags = (prizeIds || []).map((id) => `ruleta:${id}`);
    tags.push('pago:wompi');
    (extraTags || []).forEach((t) => tags.push(t));
    // Un pedido pagado en sandbox queda marcado para que sea evidente que no es real.
    if (isSandbox()) tags.push('wompi-sandbox');
    order.tags = tags;

    const customAttributes = utmCustomAttributes(attribution && attribution.utm);
    customAttributes.push({ key: 'wompi_transaction_id', value: transactionId });
    order.customAttributes = customAttributes;

    if ((prizeIds || []).includes('garantia-extra')) {
      order.note = 'Premio de la ruleta: +5 días extra de garantía (35 días en total desde la entrega).';
    }

    const options = { inventoryBehaviour: 'DECREMENT_OBEYING_POLICY' };

    const createResult = await shopifyGraphQL(ORDER_CREATE_MUTATION, { order, options });

    if (createResult.errors) {
      console.error('wompi-webhook: error de GraphQL creando la orden', JSON.stringify(createResult.errors));
      await flagForReview('Shopify rechazó la creación de la orden (Wompi reintentará)', transactionId, tx, { error: String(createResult.errors[0] && createResult.errors[0].message) });
      res.status(500).json({ error: 'No se pudo crear la orden' });
      return;
    }

    const { order: createdOrder, userErrors } = createResult.data.orderCreate;

    if (userErrors && userErrors.length > 0) {
      console.error('wompi-webhook: userErrors creando la orden', JSON.stringify(userErrors));
      await flagForReview('Shopify devolvió userErrors al crear la orden (Wompi reintentará)', transactionId, tx, { error: String(userErrors[0] && userErrors[0].message) });
      res.status(500).json({ error: 'No se pudo crear la orden' });
      return;
    }

    // Se marca como procesado ANTES de avisar a Meta, para que un reintento no cree una segunda orden.
    await kvSetJSON(kvKey, { ...pending, processed: true, paidAt: Date.now(), wompiTransactionId: transactionId, shopifyOrderId: createdOrder.id, shopifyOrderName: createdOrder.name }, PROCESSED_TTL_SECONDS);

    const unidades = wonSecondKitDiscount ? 2 : 1;
    await sendMetaEvent({
      eventName: 'Purchase',
      eventId: pendingEventId || reference,
      eventSourceUrl,
      customData: productCustomData({
        value: amount,
        order_id: createdOrder.name,
        contents: [{ id: CONTENT_ID, quantity: unidades, item_price: Math.round(amount / unidades) }],
        num_items: unidades
      }),
      user: {
        email, telefono, nombre, apellidos, ciudad, departamento,
        externalId: externalId || telefono,
        fbp: attribution && attribution.fbp, fbc: attribution && attribution.fbc,
        clientIp, clientUserAgent
      }
    });

    // Dropi: la orden de Shopify se sincroniza sola (Dropify); no hay llamada directa a Dropi.
    res.status(200).json({ received: true, orderNumber: createdOrder.name });
  } catch (err) {
    console.error('wompi-webhook: excepción inesperada', err && err.message ? err.message : err);
    res.status(500).json({ error: 'Excepción inesperada' });
  }
};
