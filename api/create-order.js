const crypto = require('crypto');
const { verifyToken } = require('./_lib/wheel-token');
const { signOrder } = require('./_lib/order-token');
const { sanitizeAttribution, utmCustomAttributes } = require('./_lib/atribucion');

const KIT_PRICE_COP = 109900; // precio vigente; el tachado ($149.900) vive en compare_at_price de la variante
const SECOND_KIT_PRICE_COP = '76930'; // $109.900 con 30% off de la ruleta, como string per MoneyBagInput
const PHONE_REGEX = /^\d{10}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const ORDER_CREATE_MUTATION = `
  mutation orderCreate($order: OrderCreateOrderInput!, $options: OrderCreateOptionsInput) {
    orderCreate(order: $order, options: $options) {
      order {
        id
        name
        createdAt
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const META_GRAPH_VERSION = 'v21.0';

// -- Meta Conversions API: utilidades de hashing --------------------------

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

// -- Meta Conversions API: envío del evento Purchase -----------------------
// Nunca debe bloquear ni tumbar la creación de la orden: cualquier error se
// registra en consola del servidor y se ignora para la respuesta al cliente.
async function sendMetaPurchaseEvent({
  eventId,
  eventSourceUrl,
  value,
  currency,
  contentId,
  nombre,
  apellidos,
  telefono,
  ciudad,
  email,
  clientIp,
  clientUserAgent,
  fbp,
  fbc
}) {
  // El Pixel ID no es secreto (ya va expuesto en el snippet del cliente), así
  // que se puede fijar como fallback aquí; META_PIXEL_ID en el entorno lo
  // sobreescribe si se define.
  const pixelId = process.env.META_PIXEL_ID || '2177392419686177';
  const accessToken = process.env.META_CAPI_ACCESS_TOKEN;

  if (!pixelId || !accessToken) {
    console.error('Meta CAPI: faltan META_PIXEL_ID o META_CAPI_ACCESS_TOKEN, se omite el evento Purchase de servidor');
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
    event_source_url: eventSourceUrl,
    action_source: 'website',
    user_data: userData,
    custom_data: {
      value,
      currency,
      contents: contentId ? [{ id: contentId, quantity: 1, item_price: value }] : undefined
    }
  };

  if (!eventPayload.custom_data.contents) delete eventPayload.custom_data.contents;

  const body = {
    data: [eventPayload]
  };

  // Para pruebas en Meta Events Manager → Test Events, define
  // META_TEST_EVENT_CODE como variable de entorno opcional; si no existe
  // simplemente no se manda.
  if (process.env.META_TEST_EVENT_CODE) {
    body.test_event_code = process.env.META_TEST_EVENT_CODE;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);

  try {
    const capiResponse = await fetch(
      `https://graph.facebook.com/${META_GRAPH_VERSION}/${pixelId}/events?access_token=${encodeURIComponent(accessToken)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal
      }
    );

    const result = await capiResponse.json().catch(() => null);

    if (!capiResponse.ok) {
      console.error('Meta CAPI: respuesta de error', result || capiResponse.status);
    }
  } catch (err) {
    console.error('Meta CAPI: no se pudo enviar el evento Purchase', err.message || err);
  } finally {
    clearTimeout(timeout);
  }
}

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
    eventId,
    eventSourceUrl,
    wheelTokens,
    wantsSecondKit
  } = req.body || {};

  // El premio nunca se confía a lo que mande el cliente: cada token se
  // vuelve a verificar acá. Los inválidos/vencidos/manipulados se descartan
  // en silencio (como si no hubiera ganado ese giro).
  const attribution = sanitizeAttribution(req.body);

  const prizeIds = Array.isArray(wheelTokens)
    ? Array.from(new Set(wheelTokens.map((t) => verifyToken(t)).filter(Boolean)))
    : [];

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

  const shopDomain = process.env.SHOPIFY_SHOP_DOMAIN;
  const accessToken = process.env.SHOPIFY_ACCESS_TOKEN;
  const variantId = process.env.SHOPIFY_VARIANT_ID;

  if (!shopDomain || !accessToken || !variantId) {
    res.status(500).json({ success: false, error: 'Configuración del servidor incompleta' });
    return;
  }

  const lineItems = [
    {
      variantId: `gid://shopify/ProductVariant/${variantId}`,
      quantity: 1,
      // El precio lo fija el servidor, no la variante de Shopify (que puede tener otro precio).
      priceSet: { shopMoney: { amount: String(KIT_PRICE_COP), currencyCode: 'COP' } }
    }
  ];

  // "30% en tu segundo kit": se agrega como line item aparte (cantidad 1,
  // precio ya rebajado) en vez de quantity:2, para no depender de si
  // priceSet en Shopify representa precio unitario o precio de línea —
  // con quantity:1 en ambos line items la ambigüedad no importa.
  const wonSecondKitDiscount = prizeIds.includes('segundo-kit-30') && wantsSecondKit === true;
  if (wonSecondKitDiscount) {
    lineItems.push({
      variantId: `gid://shopify/ProductVariant/${variantId}`,
      quantity: 1,
      priceSet: {
        shopMoney: { amount: SECOND_KIT_PRICE_COP, currencyCode: 'COP' }
      }
    });
  }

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
    financialStatus: 'PENDING'
  };

  const customAttributes = utmCustomAttributes(attribution.utm);
  if (customAttributes.length > 0) order.customAttributes = customAttributes;

  if (prizeIds.length > 0) {
    order.tags = prizeIds.map((id) => `ruleta:${id}`);
  }

  if (prizeIds.includes('garantia-extra')) {
    order.note = 'Premio de la ruleta: +5 días extra de garantía (35 días en total desde la entrega).';
  }

  // inventoryBehaviour vive en OrderCreateOptionsInput (argumento "options",
  // hermano de "order" en la mutación) — NO es un campo de
  // OrderCreateOrderInput. Sin esto, Shopify usa BYPASS por default y el
  // pedido nunca descuenta inventario, sin importar el financialStatus.
  // DECREMENT_OBEYING_POLICY aplica el descuento respetando la política de
  // "seguir vendiendo sin stock" que tenga configurada cada variante —
  // independiente de si el pago es COD (PENDING) o anticipado.
  const options = {
    inventoryBehaviour: 'DECREMENT_OBEYING_POLICY'
  };

  try {
    const shopifyResponse = await fetch(`https://${shopDomain}/admin/api/2025-01/graphql.json`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Access-Token': accessToken
      },
      body: JSON.stringify({
        query: ORDER_CREATE_MUTATION,
        variables: { order, options }
      })
    });

    const result = await shopifyResponse.json();

    if (result.errors) {
      console.error('create-order: error de GraphQL de Shopify', JSON.stringify(result.errors));
      res.status(502).json({ success: false, error: result.errors[0].message });
      return;
    }

    const { order: createdOrder, userErrors } = result.data.orderCreate;

    if (userErrors && userErrors.length > 0) {
      console.error('create-order: userErrors de orderCreate', JSON.stringify(userErrors));
      res.status(422).json({ success: false, error: userErrors[0].message });
      return;
    }

    // La orden ya se confirmó en Shopify en este punto: recién aquí, nunca
    // antes, se dispara la Purchase de Meta CAPI. Si falla, no afecta la
    // orden ni la respuesta al cliente (ver try/catch interno de la función).
    const forwardedFor = req.headers['x-forwarded-for'];
    const clientIp = Array.isArray(forwardedFor)
      ? forwardedFor[0]
      : (forwardedFor || '').split(',')[0].trim() || req.socket.remoteAddress;

    const orderValue = wonSecondKitDiscount ? KIT_PRICE_COP + Number(SECOND_KIT_PRICE_COP) : KIT_PRICE_COP;

    await sendMetaPurchaseEvent({
      eventId,
      eventSourceUrl,
      value: orderValue,
      currency: 'COP',
      contentId: variantId,
      nombre,
      apellidos,
      telefono,
      ciudad,
      email,
      clientIp,
      clientUserAgent: req.headers['user-agent'],
      fbp: attribution.fbp,
      fbc: attribution.fbc
    });

    // Token firmado para la página de gracias: nombre, pedido, forma de pago
    // y hora real del pedido (reloj de 24 h), sin exponer nada editable.
    const token = signOrder({
      pago: 'cod',
      pedido: createdOrder.name,
      orderGid: createdOrder.id,
      nombre,
      createdAt: Date.parse(createdOrder.createdAt) || Date.now(),
      value: orderValue,
      eventId,
      hasSecondKit: wonSecondKitDiscount
    });

    res.status(200).json({ success: true, orderNumber: createdOrder.name, token });
  } catch (err) {
    console.error('create-order: excepción inesperada', err && err.message ? err.message : err);
    res.status(500).json({ success: false, error: 'No se pudo crear la orden' });
  }
};
