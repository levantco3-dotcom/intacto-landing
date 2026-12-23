const crypto = require('crypto');
const { verifyWebhookSignature, readRawBody } = require('./_lib/bold');
const { kvGetJSON, kvSetJSON } = require('./_lib/kv');
const { utmCustomAttributes } = require('./_lib/atribucion');

const META_GRAPH_VERSION = 'v21.0';
const PROCESSED_TTL_SECONDS = 2 * 24 * 60 * 60; // 2 días: cubre el último reintento de Bold (24h) con margen
const REVIEW_TTL_SECONDS = 30 * 24 * 60 * 60; // eventos que requieren revisión manual: 30 días

// Un pago aprobado que NO se pudo convertir en orden nunca se descarta en silencio:
// se guarda el evento completo (Redis, clave bold:review:*) y se deja una línea de log
// fácil de buscar ("BOLD_WEBHOOK_REVISAR") con lo mínimo para ubicar el pago en Bold.
// El log no lleva datos personales; el evento completo queda solo en Redis.
async function flagForReview(reason, payload, extra) {
  const data = (payload && payload.data) || {};
  const eventId = (payload && payload.id) || `sin-id-${Date.now()}`;
  console.error('BOLD_WEBHOOK_REVISAR ' + JSON.stringify({
    motivo: reason,
    evento: eventId,
    pago: (payload && payload.subject) || data.payment_id || null,
    referencia: (data.metadata && data.metadata.reference) || null,
    total: data.amount ? data.amount.total : null,
    moneda: data.amount ? data.amount.currency : null,
    ...(extra || {})
  }));
  try {
    await kvSetJSON(`bold:review:${eventId}`, { reason, receivedAt: Date.now(), extra: extra || null, payload }, REVIEW_TTL_SECONDS);
  } catch (err) {
    console.error('BOLD_WEBHOOK_REVISAR no se pudo guardar el evento en Redis:', err && err.message ? err.message : err);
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
    console.error('bold-webhook: faltan META_PIXEL_ID o META_CAPI_ACCESS_TOKEN, se omite el evento Purchase de servidor');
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
    if (!capiResponse.ok) console.error('bold-webhook: Meta CAPI respuesta de error', result || capiResponse.status);
  } catch (err) {
    console.error('bold-webhook: Meta CAPI no se pudo enviar el evento Purchase', err.message || err);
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

  let rawBody;
  try {
    rawBody = await readRawBody(req);
  } catch (err) {
    console.error('bold-webhook: no se pudo leer el body', err && err.message ? err.message : err);
    res.status(400).json({ error: 'Body inválido' });
    return;
  }

  const signatureHeader = req.headers['x-bold-signature'];

  let signatureValid;
  try {
    signatureValid = verifyWebhookSignature(rawBody, signatureHeader);
  } catch (err) {
    console.error('bold-webhook: excepción verificando firma', err && err.message ? err.message : err);
    res.status(500).json({ error: 'No se pudo verificar la firma' });
    return;
  }

  if (!signatureValid) {
    console.error('bold-webhook: firma inválida, se rechaza la petición');
    res.status(401).json({ error: 'Firma inválida' });
    return;
  }

  let payload;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch (err) {
    res.status(400).json({ error: 'JSON inválido' });
    return;
  }

  const eventType = payload && payload.type;

  if (eventType !== 'SALE_APPROVED') {
    // SALE_REJECTED / VOID_APPROVED / VOID_REJECTED: se registran, sin
    // acción automática — fuera del alcance de esta primera integración.
    console.log(`bold-webhook: evento ${eventType || 'desconocido'} recibido, sin acción`);
    res.status(200).json({ received: true });
    return;
  }

  const reference = payload.data && payload.data.metadata && payload.data.metadata.reference;

  if (!reference) {
    await flagForReview('SALE_APPROVED sin data.metadata.reference: no se puede identificar el pedido', payload);
    res.status(200).json({ received: true, warning: 'sin referencia', guardado: true });
    return;
  }

  const kvKey = `bold:pending:${reference}`;

  try {
    const pending = await kvGetJSON(kvKey);

    if (!pending) {
      // Vencido (pasaron los 30 min), referencia inválida, o Redis ya no
      // lo tiene por cualquier otra razón — no hay nada que crear.
      await flagForReview('Pago aprobado pero no hay pedido pendiente en Redis (venció, referencia inválida o Redis perdió el dato)', payload);
      res.status(200).json({ received: true, warning: 'pedido pendiente no encontrado', guardado: true });
      return;
    }

    if (pending.processed) {
      // Reintento de Bold sobre un webhook que ya procesamos: idempotente,
      // no se vuelve a crear la orden ni se reenvía el evento a Meta.
      res.status(200).json({ received: true, alreadyProcessed: true });
      return;
    }

    // El monto esperado es el del pedido guardado en el servidor. Según la documentación de
    // Bold, data.amount.total es el total procesado e INCLUYE propina e impuestos; por eso un
    // total mayor al esperado se acepta y uno menor no. Nunca se descarta en silencio:
    // si el campo no llega, llega con otro nombre/tipo o el monto no alcanza, se guarda el
    // evento completo para revisión manual y no se crea la orden.
    const paid = payload.data && payload.data.amount && typeof payload.data.amount === 'object' ? payload.data.amount : null;
    const rawTotal = paid ? paid.total : undefined;
    const paidTotal = typeof rawTotal === 'number' ? rawTotal : (typeof rawTotal === 'string' && rawTotal.trim() !== '' ? Number(rawTotal) : NaN);
    const paidCurrency = paid && paid.currency ? paid.currency : 'COP';

    if (!Number.isFinite(paidTotal)) {
      await flagForReview('data.amount.total no llegó o no es numérico: no se puede verificar el monto', payload, { esperado: pending.amount, campos_amount: paid ? Object.keys(paid) : null });
      res.status(200).json({ received: true, warning: 'monto no verificable', guardado: true });
      return;
    }

    if (paidCurrency !== 'COP' || paidTotal < pending.amount) {
      await flagForReview('El monto o la moneda reportados por Bold no coinciden con el pedido', payload, { esperado: pending.amount, reportado: paidTotal, moneda: paidCurrency });
      res.status(200).json({ received: true, warning: 'monto no coincide', guardado: true });
      return;
    }

    const shopDomain = process.env.SHOPIFY_SHOP_DOMAIN;
    const accessToken = process.env.SHOPIFY_ACCESS_TOKEN;
    const variantId = process.env.SHOPIFY_VARIANT_ID;

    if (!shopDomain || !accessToken || !variantId) {
      console.error('bold-webhook: configuración de Shopify incompleta');
      res.status(500).json({ error: 'Configuración del servidor incompleta' });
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

    // La orden se crea YA pagada: se registra la transacción como
    // capturada por la pasarela externa (Bold), que es la forma correcta
    // en Shopify de reflejar un pago que no pasó por Shopify Payments.
    // Los precios de los line items ya vienen con el descuento de Bold
    // (5%, o 10% si además ganó el premio "prepago-5" de la ruleta)
    // aplicado desde create-bold-order.js — acá no se recalcula nada.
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
          gateway: 'Bold',
          amountSet: { shopMoney: { amount: String(amount), currencyCode: 'COP' } }
        }
      ]
    };

    const tags = (prizeIds || []).map((id) => `ruleta:${id}`);
    tags.push('pago:bold');
    // Pedidos del segundo kit comprado en /gracias: llevan su etiqueta y el
    // pedido de origen para que ADMA los junte en un solo despacho.
    (extraTags || []).forEach((t) => tags.push(t));
    order.tags = tags;

    const customAttributes = utmCustomAttributes(attribution && attribution.utm);
    if (customAttributes.length > 0) order.customAttributes = customAttributes;

    if ((prizeIds || []).includes('garantia-extra')) {
      order.note = 'Premio de la ruleta: +5 días extra de garantía (35 días en total desde la entrega).';
    }

    const options = { inventoryBehaviour: 'DECREMENT_OBEYING_POLICY' };

    const createResult = await shopifyGraphQL(ORDER_CREATE_MUTATION, { order, options });

    if (createResult.errors) {
      console.error('bold-webhook: error de GraphQL creando la orden', JSON.stringify(createResult.errors));
      await flagForReview('Shopify rechazó la creación de la orden (Bold reintentará)', payload, { error: String(createResult.errors[0] && createResult.errors[0].message) });
      res.status(500).json({ error: 'No se pudo crear la orden' });
      return;
    }

    const { order: createdOrder, userErrors } = createResult.data.orderCreate;

    if (userErrors && userErrors.length > 0) {
      console.error('bold-webhook: userErrors creando la orden', JSON.stringify(userErrors));
      await flagForReview('Shopify devolvió userErrors al crear la orden (Bold reintentará)', payload, { error: String(userErrors[0] && userErrors[0].message) });
      res.status(500).json({ error: 'No se pudo crear la orden' });
      return;
    }

    // Se marca como procesado ANTES de notificar a Meta, para que un
    // reintento de Bold que llegue mientras tanto no dispare un segundo
    // intento de creación.
    await kvSetJSON(kvKey, { ...pending, processed: true, paidAt: Date.now(), shopifyOrderId: createdOrder.id, shopifyOrderName: createdOrder.name }, PROCESSED_TTL_SECONDS);

    const amountData = payload.data.amount || {};

    await sendMetaPurchaseEvent({
      eventId: pendingEventId || payload.id,
      value: amount,
      currency: amountData.currency || 'COP',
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

    res.status(200).json({ received: true, orderNumber: createdOrder.name });
  } catch (err) {
    console.error('bold-webhook: excepción inesperada', err && err.message ? err.message : err);
    res.status(500).json({ error: 'Excepción inesperada' });
  }
};

module.exports.config = {
  api: {
    bodyParser: false
  }
};
