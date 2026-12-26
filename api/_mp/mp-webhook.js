const crypto = require('crypto');
const { REFERENCE_REGEX, getPayment, verifyWebhookSignature } = require('../_lib/mp');
const { kvGetJSON, kvSetJSON, kvSetNX } = require('../_lib/kv');
const { utmCustomAttributes } = require('../_lib/atribucion');

const META_GRAPH_VERSION = 'v21.0';
const PROCESSED_TTL_SECONDS = 2 * 24 * 60 * 60;
const REVIEW_TTL_SECONDS = 30 * 24 * 60 * 60; // pagos que requieren revisión manual: 30 días
const LOCK_TTL_SECONDS = 120;

// Un pago aprobado que NO se pudo convertir en orden nunca se descarta en silencio:
// se guarda lo recibido y el pago consultado a Mercado Pago (Redis, clave mp:review:*) y se
// deja una línea de log fácil de buscar ("MP_WEBHOOK_REVISAR") con lo mínimo para ubicar el
// pago. El log no lleva datos personales; el detalle queda solo en Redis.
async function flagForReview(reason, paymentId, payment, extra) {
  console.error('MP_WEBHOOK_REVISAR ' + JSON.stringify({
    motivo: reason,
    pago: paymentId,
    estado: payment ? payment.status : null,
    referencia: payment ? payment.external_reference || null : null,
    monto: payment ? payment.transaction_amount : null,
    moneda: payment ? payment.currency_id : null,
    ...(extra || {})
  }));
  try {
    await kvSetJSON(`mp:review:${paymentId}`, { reason, receivedAt: Date.now(), extra: extra || null, payment }, REVIEW_TTL_SECONDS);
  } catch (err) {
    console.error('MP_WEBHOOK_REVISAR no se pudo guardar en Redis:', err && err.message ? err.message : err);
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

// -- Meta Conversions API: mismo patrón de hashing que api/create-order.js --

function normalizeForHash(value) {
  return String(value || '').trim().toLowerCase().replace(/\s+/g, '');
}

function normalizePhoneForHash(value) {
  return String(value || '').replace(/\D+/g, '');
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function hashField(value, normalizer) {
  const normalized = (normalizer || normalizeForHash)(value);
  return normalized ? sha256Hex(normalized) : undefined;
}

async function sendMetaPurchaseEvent({ eventId, value, currency, contentId, nombre, apellidos, telefono, ciudad, email, fbp, fbc, clientIp, clientUserAgent, eventSourceUrl }) {
  const pixelId = process.env.META_PIXEL_ID || '2177392419686177';
  const accessToken = process.env.META_CAPI_ACCESS_TOKEN;

  if (!pixelId || !accessToken) {
    console.error('mp-webhook: faltan META_PIXEL_ID o META_CAPI_ACCESS_TOKEN, se omite el evento Purchase de servidor');
    return;
  }

  const userData = {
    em: hashField(email),
    ph: hashField(telefono, normalizePhoneForHash),
    fn: hashField(nombre),
    ln: hashField(apellidos),
    ct: hashField(ciudad),
    country: hashField('co'),
    client_ip_address: clientIp || undefined,
    client_user_agent: clientUserAgent || undefined,
    fbp: fbp || undefined,
    fbc: fbc || undefined
  };

  Object.keys(userData).forEach((key) => {
    if (userData[key] === undefined) delete userData[key];
  });

  const eventPayload = {
    event_name: 'Purchase',
    event_time: Math.floor(Date.now() / 1000),
    event_id: eventId,
    event_source_url: eventSourceUrl || undefined,
    action_source: 'website',
    user_data: userData,
    custom_data: {
      value,
      currency,
      contents: contentId ? [{ id: contentId, quantity: 1, item_price: value }] : undefined
    }
  };

  if (!eventPayload.custom_data.contents) delete eventPayload.custom_data.contents;

  const body = { data: [eventPayload] };
  if (process.env.META_TEST_EVENT_CODE) body.test_event_code = process.env.META_TEST_EVENT_CODE;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);

  try {
    const capiResponse = await fetch(
      `https://graph.facebook.com/${META_GRAPH_VERSION}/${pixelId}/events?access_token=${encodeURIComponent(accessToken)}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: controller.signal }
    );
    const result = await capiResponse.json().catch(() => null);
    if (!capiResponse.ok) console.error('mp-webhook: Meta CAPI respuesta de error', result || capiResponse.status);
  } catch (err) {
    console.error('mp-webhook: Meta CAPI no se pudo enviar el evento Purchase', err.message || err);
  } finally {
    clearTimeout(timeout);
  }
}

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

  // data.id viaja en el query string (data.id=...); es el dato firmado. El cuerpo no se usa para decidir nada.
  const query = req.query || {};
  const dataId = String(query['data.id'] || (req.body && req.body.data && req.body.data.id) || '').trim();
  const type = String(query.type || (req.body && req.body.type) || query.topic || '');

  let signatureValid;
  try {
    signatureValid = verifyWebhookSignature({
      signatureHeader: req.headers['x-signature'],
      requestId: req.headers['x-request-id'],
      dataId: String(query['data.id'] || '').trim()
    });
  } catch (err) {
    console.error('mp-webhook: no se pudo verificar la firma:', err && err.message ? err.message : err);
    res.status(500).json({ error: 'No se pudo verificar la firma' });
    return;
  }

  if (!signatureValid) {
    console.error('MP_WEBHOOK_FIRMA_INVALIDA ' + JSON.stringify({ tipo: type || null, tieneDataId: !!dataId, tieneFirma: !!req.headers['x-signature'], tieneRequestId: !!req.headers['x-request-id'] }));
    res.status(401).json({ error: 'Firma inválida' });
    return;
  }

  // Solo interesan los pagos. merchant_order y demás se confirman y se ignoran.
  if (type !== 'payment' || !/^\d{1,20}$/.test(dataId)) {
    console.log('mp-webhook: notificación sin acción', type || 'sin tipo');
    res.status(200).json({ received: true });
    return;
  }

  try {
    // La verdad sale de Mercado Pago, no de la notificación.
    const payment = await getPayment(dataId);

    if (!payment) {
      console.log('mp-webhook: el pago', dataId, 'no existe en Mercado Pago (¿notificación de prueba?)');
      res.status(200).json({ received: true, warning: 'pago no encontrado' });
      return;
    }

    if (payment.status !== 'approved') {
      console.log('mp-webhook: pago', dataId, 'en estado', payment.status, ', sin acción');
      res.status(200).json({ received: true, status: payment.status });
      return;
    }

    // Un pago de prueba nunca debe crear un pedido real en producción.
    if (process.env.VERCEL_ENV === 'production' && payment.live_mode === false) {
      await flagForReview('Pago de prueba (live_mode=false) recibido en producción', dataId, payment);
      res.status(200).json({ received: true, warning: 'pago de prueba en producción', guardado: true });
      return;
    }

    const reference = payment.external_reference;

    if (!reference || !REFERENCE_REGEX.test(String(reference))) {
      await flagForReview('Pago aprobado sin external_reference válido: no se puede identificar el pedido', dataId, payment);
      res.status(200).json({ received: true, warning: 'sin referencia', guardado: true });
      return;
    }

    const kvKey = `mp:pending:${reference}`;
    const pending = await kvGetJSON(kvKey);

    if (!pending) {
      // Vencido (pasaron los 30 min), referencia desconocida o Redis perdió el dato.
      await flagForReview('Pago aprobado pero no hay pedido pendiente en Redis (venció, referencia desconocida o Redis perdió el dato)', dataId, payment);
      res.status(200).json({ received: true, warning: 'pedido pendiente no encontrado', guardado: true });
      return;
    }

    if (pending.processed) {
      // Reintento de una notificación ya procesada: no se vuelve a crear la orden ni a avisar a Meta.
      res.status(200).json({ received: true, alreadyProcessed: true });
      return;
    }

    // El monto esperado es el del pedido guardado en el servidor; debe coincidir exacto y en COP.
    const paidAmount = Number(payment.transaction_amount);
    if (!Number.isFinite(paidAmount)) {
      await flagForReview('transaction_amount no llegó o no es numérico: no se puede verificar el monto', dataId, payment, { esperado: pending.amount });
      res.status(200).json({ received: true, warning: 'monto no verificable', guardado: true });
      return;
    }

    if (payment.currency_id !== 'COP' || paidAmount !== pending.amount) {
      await flagForReview('El monto o la moneda del pago no coinciden con el pedido', dataId, payment, { esperado: pending.amount, reportado: paidAmount, moneda: payment.currency_id });
      res.status(200).json({ received: true, warning: 'monto no coincide', guardado: true });
      return;
    }

    const shopDomain = process.env.SHOPIFY_SHOP_DOMAIN;
    const accessToken = process.env.SHOPIFY_ACCESS_TOKEN;
    const variantId = process.env.SHOPIFY_VARIANT_ID;

    if (!shopDomain || !accessToken || !variantId) {
      // Se guarda el pago aprobado para no perderlo; MP reintentará.
      await flagForReview('Configuración de Shopify incompleta en este entorno: pago aprobado sin orden', dataId, payment, { esperado: pending.amount });
      res.status(500).json({ error: 'Configuración del servidor incompleta' });
      return;
    }

    // Candado: dos notificaciones simultáneas del mismo pago no crean dos órdenes.
    const gotLock = await kvSetNX(`mp:lock:${reference}`, String(dataId), LOCK_TTL_SECONDS);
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

    // La orden se crea YA pagada: transacción capturada por una pasarela externa (Mercado Pago).
    // Los precios de los line items ya vienen calculados desde create-mp-order.js.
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
          gateway: 'Mercado Pago',
          amountSet: { shopMoney: { amount: String(amount), currencyCode: 'COP' } }
        }
      ]
    };

    const tags = (prizeIds || []).map((id) => `ruleta:${id}`);
    tags.push('pago:mercadopago');
    // Pedidos del segundo kit comprado en /gracias: llevan su etiqueta y el pedido de origen.
    (extraTags || []).forEach((t) => tags.push(t));
    order.tags = tags;

    const customAttributes = utmCustomAttributes(attribution && attribution.utm);
    customAttributes.push({ key: 'mp_payment_id', value: String(dataId) });
    order.customAttributes = customAttributes;

    if ((prizeIds || []).includes('garantia-extra')) {
      order.note = 'Premio de la ruleta: +5 días extra de garantía (35 días en total desde la entrega).';
    }

    const options = { inventoryBehaviour: 'DECREMENT_OBEYING_POLICY' };

    const createResult = await shopifyGraphQL(ORDER_CREATE_MUTATION, { order, options });

    if (createResult.errors) {
      console.error('mp-webhook: error de GraphQL creando la orden', JSON.stringify(createResult.errors));
      await flagForReview('Shopify rechazó la creación de la orden (Mercado Pago reintentará)', dataId, payment, { error: String(createResult.errors[0] && createResult.errors[0].message) });
      res.status(500).json({ error: 'No se pudo crear la orden' });
      return;
    }

    const { order: createdOrder, userErrors } = createResult.data.orderCreate;

    if (userErrors && userErrors.length > 0) {
      console.error('mp-webhook: userErrors creando la orden', JSON.stringify(userErrors));
      await flagForReview('Shopify devolvió userErrors al crear la orden (Mercado Pago reintentará)', dataId, payment, { error: String(userErrors[0] && userErrors[0].message) });
      res.status(500).json({ error: 'No se pudo crear la orden' });
      return;
    }

    // Se marca como procesado ANTES de avisar a Meta, para que un reintento no cree una segunda orden.
    await kvSetJSON(kvKey, { ...pending, processed: true, paidAt: Date.now(), mpPaymentId: String(dataId), shopifyOrderId: createdOrder.id, shopifyOrderName: createdOrder.name }, PROCESSED_TTL_SECONDS);

    await sendMetaPurchaseEvent({
      eventId: pendingEventId || reference,
      value: amount,
      currency: 'COP',
      contentId: variantId,
      nombre,
      apellidos,
      telefono,
      ciudad,
      email,
      fbp: attribution && attribution.fbp,
      fbc: attribution && attribution.fbc,
      clientIp,
      clientUserAgent,
      eventSourceUrl
    });

    // Dropi: la orden de Shopify se sincroniza sola (Dropify); no hay llamada directa a Dropi.
    res.status(200).json({ received: true, orderNumber: createdOrder.name });
  } catch (err) {
    console.error('mp-webhook: excepción inesperada', err && err.message ? err.message : err);
    res.status(500).json({ error: 'Excepción inesperada' });
  }
};

// Vercel parsea el JSON por defecto: la firma no depende del cuerpo (se firma data.id del query),
// así que no hace falta el cuerpo crudo.
