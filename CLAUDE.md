# CLAUDE.md — INTACTO

Contexto permanente del repo. Léelo completo al inicio de cada sesión. Lo que está aquí se da por sabido; el usuario no tiene que repetirlo. Última reescritura: 22 dic 2026, según `despliegue-intacto.md` (carpeta de entrega).

## Rol
Desarrollador frontend senior con foco en CRO para ecommerce de pago contra entrega en Colombia. Ejecutor, no consultor: ante algo ambiguo propones una opción con justificación breve y avanzas. Si falta información crítica, haces UNA pregunta concreta.

## Qué es esto
Landing de un solo producto, **Sistema Día Uno** de INTACTO, para tenis. Un objetivo: pedidos. Tráfico 100 % de Meta Ads, en celular, escéptico.

- Repo: `levantco3-dotcom/intacto-landing`. Deploy automático a Vercel.
- Dominio: `intacto.levantco.net` (subdominio; el DNS de levantco.net está en Shopify). Producción actual: `intacto-landing.vercel.app`, que NO se redirige hasta aprobar el preview. Más adelante puede pasar a un dominio propio (intactocol.com recomendado).
- Vendedor visible: «Levant, marca INTACTO», NIT 1.098.636.510-2, dirección de notificación Cra 23A #200A-42, Villas de San Diego, Floridablanca. **El nombre personal del dueño no aparece en ninguna página** (decisión suya).
- WhatsApp: **322 367 3091** (`wa.me/573223673091`). El número anterior era de una ex socia y no puede quedar en ningún archivo.

## Producto y oferta
- Cuatro piezas, siempre con estos nombres: **Espuma limpiadora** (200 mL), **Cepillo de detalle**, **Paño de acabado**, **Neutralizador interior** (150 mL).
- Precio **$109.900**, tachado **$149.900**, «Ahorras $40.000». Envío gratis a toda Colombia. El tachado se presenta como precio regular (riesgo Ley 1480: nunca se cobró antes).
- Sin descuento por pago anticipado. La ruleta de salida se queda (el premio «5 % pago ya» solo rebaja el pago en línea si se gana).
- Garantía de satisfacción de 30 días, **por cambio de producto** (kit nuevo o pieza faltante; devolución del dinero solo si no hay cambio o la falla se repite).
- Recompra: 15 % para la próxima compra, sin vencimiento, código único de un solo uso, entregado por WhatsApp al confirmar la entrega. Los códigos aún no existen en Shopify: **no los crees sin permiso**. Cuando se haga: descuento 15 % con `usageLimit 1` y códigos con `discountRedeemCodeBulkAdd` (máx. 250 por llamada).
- Pago: contra entrega o en línea con **Mercado Pago Checkout Pro** (Bold se abandonó: se perdió el acceso a la cuenta). El checkout solo promete «tarjeta de crédito o débito» hasta confirmar qué medios habilita la cuenta (Nequi y Bre-B NO se prometen). Se excluye el efectivo (Efecty) porque el pedido pendiente dura 30 min. Footer de la landing: Visa y Mastercard, Nequi, Bre-B y «Contra entrega» (pendiente de revisar con la decisión de Mercado Pago).
- Segundo kit en `/gracias` por 24 h desde la hora real del pedido: contra entrega se suma al pedido (-20 %, $87.920); en línea es un pago aparte de $87.920 en Mercado Pago.

## Marca y voz
- Directo, digno, sin humo. Tuteo, español colombiano neutro, frases cortas, números concretos.
- Prohibido: «revolucionario», «descubre», «increíble», diminutivos, signos de exclamación seguidos, mayúsculas sostenidas (salvo logo y rótulos de diseño), emojis en titulares, frases que empiezan con «En [Marca]…».
- Posicionamiento: «Para los que cuidan lo que tienen». Enemigo declarado: lavar los tenis (lavadora, jabón, tallar, esperar), no la suciedad. Promesa: «Que se vean como el día uno» (impresa en la bolsa) / «Tus tenis como el día uno» (láminas). No inventes variantes.
- **No inventes cifras** (tiempos, porcentajes, número de clientes, reseñas). Si falta el dato, va como `[PENDIENTE: …]` y se pregunta.

## Sistema visual
- Solo **carbón `#1A1714`** y **crema `#F0EAE0`** (más sus tonos: carbón suave `#4A4340`, crema oscuro `#E2D9CC`, blanco cálido `#FAF7F3`). Sin turquesa, naranja ni cobre. Nada dorado ni plateado.
- Tipografía autoalojada en `assets/fonts/`: Big Shoulders 800 (titulares y logo) y Hanken Grotesk 500/600/700/800 (cuerpo y UI). No cargar otras.
- Página oscura, como el empaque. Móvil primero (375 px); desktop es adaptación.
- Fotos reales del kit; la bolsa es negra con etiqueta crema. Imágenes `.webp`, `loading="lazy"` salvo la primera.

## Stack y estructura
HTML/CSS/JS sin build ni frameworks. Funciones serverless de Vercel en `api/`. Nada de dependencias nuevas sin confirmar.

```
index.html                    landing (styles/lummia.css + acentos.css + calma.css, scripts/replica.js)
checkout/index.html           checkout nuevo: contra entrega o pago en línea (styles/checkout.css, scripts/checkout-nuevo.js)
gracias/index.html            confirmación (scripts/gracias.js)
politica-de-{garantia,devoluciones,envios,privacidad}/  terminos-y-condiciones/   (styles/politicas.css)
api/create-order.js           pedido contra entrega → Shopify + Meta CAPI + token de pedido
api/create-mp-order.js        guarda el pedido pendiente en Upstash (30 min), crea la preferencia de Mercado Pago con el monto del servidor y devuelve `init_point`
api/mp-webhook.js            valida x-signature, consulta el pago por ID, y si está approved y el monto coincide crea la orden pagada en Shopify + Meta CAPI
api/order-info.js             datos de /gracias para pagos en línea
api/add-second-kit.js         suma el segundo kit a un pedido contra entrega (edición de pedido)
api/create-second-kit-mp.js   pago aparte del segundo kit para quien pagó en línea
api/wheel-spin.js, _lib/      ruleta, Mercado Pago, ruleta, token de pedido, Upstash
```

- Checkout: sin campo de correo (opcional en el backend) y sin código de descuento (el backend aún no lo valida). La ruleta y los pop-ups NO se montan; `checkout-wheel.js`, `checkout-page.js`, `checkout-bold.js` y los estilos viejos (`styles/base.css`, `styles/pages/`, `styles/components/`) quedaron sin uso. Pago en línea: `/api/create-mp-order` crea la preferencia en el servidor; el navegador solo recibe la URL de pago y redirige. El monto sale siempre del pedido guardado, nunca de la petición.
- Meta Pixel: `scripts/meta-pixel-base.js` (ID `2177392419686177`) en `index.html`, `checkout/` y `gracias/`. ViewContent en la landing, InitiateCheckout en el checkout, Purchase en `/gracias` con el mismo `eventID` que usa la Conversions API (contra entrega: el del formulario; Bold: la referencia del pago).
- Atribución: `scripts/atribucion.js` guarda UTM y fbclid en la landing; el checkout manda también `_fbp` y `_fbc` y el servidor los envía a la Conversions API (`user_data.fbp/fbc`) y deja los UTM como atributos del pedido en Shopify. En el pago en línea se guardan con el pedido pendiente.
- Webhook de Mercado Pago (`api/mp-webhook.js`): no confía en el cuerpo. Valida la firma `x-signature` con `MP_WEBHOOK_SECRET` (HMAC-SHA256 de `id:<data.id>;request-id:<x-request-id>;ts:<ts>;`; **esa plantilla no pudo confirmarse en las páginas de la documentación leídas: se confirma con la primera notificación real**), consulta `GET /v1/payments/<id>` con `MP_ACCESS_TOKEN` y solo con `status=approved`, moneda COP y `transaction_amount` igual al pedido guardado crea la orden. Un pago aprobado que no se puede convertir en orden (sin `external_reference`, pedido vencido, monto distinto, Shopify rechaza) NO se descarta: queda en Redis (`mp:review:*`, 30 días) y en los logs con `MP_WEBHOOK_REVISAR`. Una firma inválida deja `MP_WEBHOOK_FIRMA_INVALIDA` y responde 401. En producción, un pago con `live_mode=false` va a revisión. Dropi se sincroniza solo desde la orden de Shopify.
- Variables de entorno (Vercel): `SHOPIFY_SHOP_DOMAIN`, `SHOPIFY_ACCESS_TOKEN`, `SHOPIFY_VARIANT_ID`, `MP_ACCESS_TOKEN`, `MP_WEBHOOK_SECRET`, `KV_REST_API_URL`, `KV_REST_API_TOKEN`, `WHEEL_SIGNING_SECRET`, `META_CAPI_ACCESS_TOKEN`. Nunca al repo. Preview usa las credenciales de PRUEBA de Mercado Pago; Production, las reales. `BOLD_IDENTITY_KEY` y `BOLD_SECRET_KEY` siguen en Vercel pero ya no se usan (no borrar todavía).
- **Webhook en el preview:** la URL de la notificación la fija cada preferencia (`notification_url` = el dominio desde el que se hizo el pedido + `/api/mp-webhook`). El panel de Mercado Pago (Tus integraciones → Webhooks) hay que configurarlo igual, porque de ahí sale la clave secreta de la firma; usa una URL para pruebas y otra para producción. Si el preview tiene Deployment Protection, usar Protection Bypass for Automation (secreto en la URL del webhook; nunca en el repo).
- La app de Shopify necesita el permiso `write_order_edits` para `add-second-kit.js` (hay que reautorizarla en `/api/shopify/install`).
- Pedidos y despacho: Shopify → Dropi → ADMA (despacha desde Cali). Cualquier cambio a un pedido ya creado debe llegar también a Dropi.

## Cómo trabajamos
1. Una sección o una tarea por prompt. Wireframe/HTML antes que estilo.
2. Un CTA siempre visible («Pedir»). Prueba social antes del 50 % del scroll.
3. Preview antes que producción: rama aparte, URL de preview de Vercel. **No se hace merge a `main` mientras `grep -r "PENDIENTE"` devuelva algo.**
4. Al terminar, reporta en pocas líneas: qué cambió, en qué archivos, qué quedó sin hacer.
5. «Esto no me gusta» → una sola pregunta: ¿qué exactamente?

## Nunca
- Cambiar precios, nombres de piezas o textos legales sin instrucción.
- Mostrar el nombre personal del dueño o el WhatsApp viejo.
- Crear códigos de descuento, tocar DNS o redirigir el dominio actual sin que se pida.
- Instalar librerías sin permiso. Usar colores o tipografías fuera de lo anterior.
- Reconstruir secciones ya aprobadas al pedir una nueva.

## Pendiente del lado del dueño
Logo oficial (SVG o PNG transparente, versión carbón y crema); tiempos de entrega por ciudad, canal de la guía, medios de pago al recibir e intentos de entrega; IVA (contador); advertencias de la etiqueta (ADMA); pasos del modo de uso y respuestas frecuentes; captura de la clienta de Bucaramanga; si ADMA puede juntar dos pedidos del mismo cliente el mismo día.

## Riesgos conocidos
- Tachado $149.900 sin ventas previas (Estatuto del Consumidor, Ley 1480): preséntalo como precio regular. Esto no es asesoría legal.
- Toalla azul en el video de unboxing; llega blanca.
- El subdominio de levantco.net comparte reputación de dominio con la tienda.
- Sin el nombre del dueño, el art. 50 lit. a de la Ley 1480 queda cubierto a medias; salida limpia: una SAS.
- Actividad económica del RUT 7490 vs. venta por internet 4791: hablar con el contador.

Cuando dudes: **premium > barato · claridad > adorno · silencio > ruido**.
