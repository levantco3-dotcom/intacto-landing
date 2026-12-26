const { verifyOrder, withinSecondKitWindow } = require('./_lib/order-token');

// Segundo kit en contra entrega: se SUMA al pedido que ya existe en Shopify
// (edición de pedido) antes de que salga el despacho, con 20 % de descuento
// sobre $109.900 = $87.920. Requiere el permiso write_order_edits en la app.
const SECOND_KIT_DISCOUNT_PERCENT = 20;
const SECOND_KIT_TAG = 'segundo-kit-gracias';

async function shopifyGraphQL(query, variables) {
  const response = await fetch(`https://${process.env.SHOPIFY_SHOP_DOMAIN}/admin/api/2025-01/graphql.json`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Access-Token': process.env.SHOPIFY_ACCESS_TOKEN
    },
    body: JSON.stringify({ query, variables })
  });
  return response.json();
}

const ORDER_QUERY = `
  query orderState($id: ID!) {
    order(id: $id) {
      id
      name
      tags
      displayFulfillmentStatus
      cancelledAt
    }
  }
`;

const EDIT_BEGIN = `
  mutation begin($id: ID!) {
    orderEditBegin(id: $id) {
      calculatedOrder { id }
      userErrors { field message }
    }
  }
`;

const EDIT_ADD_VARIANT = `
  mutation addVariant($id: ID!, $variantId: ID!) {
    orderEditAddVariant(id: $id, variantId: $variantId, quantity: 1, allowDuplicates: true) {
      calculatedLineItem { id }
      userErrors { field message }
    }
  }
`;

const EDIT_DISCOUNT = `
  mutation discount($id: ID!, $lineItemId: ID!, $discount: OrderEditAppliedDiscountInput!) {
    orderEditAddLineItemDiscount(id: $id, lineItemId: $lineItemId, discount: $discount) {
      calculatedLineItem { id }
      userErrors { field message }
    }
  }
`;

const EDIT_COMMIT = `
  mutation commit($id: ID!, $staffNote: String) {
    orderEditCommit(id: $id, notifyCustomer: false, staffNote: $staffNote) {
      order { id name }
      userErrors { field message }
    }
  }
`;

const TAGS_ADD = `
  mutation tags($id: ID!, $tags: [String!]!) {
    tagsAdd(id: $id, tags: $tags) {
      userErrors { field message }
    }
  }
`;

function firstError(result, path) {
  if (result.errors) return result.errors[0].message;
  const node = result.data && result.data[path];
  if (node && node.userErrors && node.userErrors.length) return node.userErrors[0].message;
  return null;
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).json({ success: false, error: 'Método no permitido' });
    return;
  }

  const payload = verifyOrder((req.body || {}).token);

  if (!payload || payload.pago !== 'cod' || !payload.orderGid) {
    res.status(400).json({ success: false, error: 'Pedido no válido' });
    return;
  }

  if (!withinSecondKitWindow(payload.createdAt)) {
    res.status(410).json({ success: false, error: 'La oferta del segundo kit terminó' });
    return;
  }

  if (payload.hasSecondKit) {
    res.status(200).json({ success: true, alreadyAdded: true });
    return;
  }

  if (!process.env.SHOPIFY_SHOP_DOMAIN || !process.env.SHOPIFY_ACCESS_TOKEN || !process.env.SHOPIFY_VARIANT_ID) {
    res.status(500).json({ success: false, error: 'Configuración del servidor incompleta' });
    return;
  }

  try {
    const state = await shopifyGraphQL(ORDER_QUERY, { id: payload.orderGid });
    const order = state.data && state.data.order;

    if (!order || order.cancelledAt) {
      res.status(404).json({ success: false, error: 'No encontramos tu pedido' });
      return;
    }

    if (order.tags.includes(SECOND_KIT_TAG)) {
      res.status(200).json({ success: true, alreadyAdded: true });
      return;
    }

    if (order.displayFulfillmentStatus !== 'UNFULFILLED') {
      res.status(409).json({ success: false, error: 'Tu pedido ya salió. Escríbenos por WhatsApp y lo resolvemos.' });
      return;
    }

    const begin = await shopifyGraphQL(EDIT_BEGIN, { id: order.id });
    const beginError = firstError(begin, 'orderEditBegin');
    if (beginError) throw new Error(`orderEditBegin: ${beginError}`);
    const calculatedOrderId = begin.data.orderEditBegin.calculatedOrder.id;

    const add = await shopifyGraphQL(EDIT_ADD_VARIANT, {
      id: calculatedOrderId,
      variantId: `gid://shopify/ProductVariant/${process.env.SHOPIFY_VARIANT_ID}`
    });
    const addError = firstError(add, 'orderEditAddVariant');
    if (addError) throw new Error(`orderEditAddVariant: ${addError}`);
    const lineItemId = add.data.orderEditAddVariant.calculatedLineItem.id;

    const discount = await shopifyGraphQL(EDIT_DISCOUNT, {
      id: calculatedOrderId,
      lineItemId,
      discount: { percentValue: SECOND_KIT_DISCOUNT_PERCENT, description: 'Segundo kit -20 %' }
    });
    const discountError = firstError(discount, 'orderEditAddLineItemDiscount');
    if (discountError) throw new Error(`orderEditAddLineItemDiscount: ${discountError}`);

    const commit = await shopifyGraphQL(EDIT_COMMIT, {
      id: calculatedOrderId,
      staffNote: 'Segundo kit sumado por el cliente desde la página de gracias (-20 %). Despachar junto con el primero.'
    });
    const commitError = firstError(commit, 'orderEditCommit');
    if (commitError) throw new Error(`orderEditCommit: ${commitError}`);

    await shopifyGraphQL(TAGS_ADD, { id: order.id, tags: [SECOND_KIT_TAG] });

    res.status(200).json({ success: true, pedido: order.name });
  } catch (err) {
    console.error('add-second-kit: no se pudo sumar el segundo kit', err && err.message ? err.message : err);
    res.status(502).json({ success: false, error: 'No pudimos sumarlo. Escríbenos por WhatsApp y lo agregamos.' });
  }
};
