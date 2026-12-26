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
- Pago: contra entrega o en línea con **Wompi** (Web Checkout por redirección). Bold (se perdió el acceso a la cuenta) y Mercado Pago quedan en el repo sin usarse. El checkout NO promete medios concretos (ni tarjetas, ni Nequi, ni Bre-B) hasta confirmar en sandbox cuáles muestra el Web Checkout; hoy dice «los medios que Wompi te muestre al continuar». Footer de la landing: Visa y Mastercard, Nequi, Bre-B y «Contra entrega» (pendiente de revisar con lo que se confirme).
- Segundo kit en `/gracias` por 24 h desde la hora real del pedido: contra entrega se suma al pedido (-20 %, $87.920); en línea es un pago aparte de $87.920 en Wompi.

## Marca y voz
- Directo, digno, sin humo. Tuteo, español colombiano neutro, frases cortas, números concretos.
- Prohibido: «revolucionario», «descubre», «increíble», diminutivos, signos de exclamación seguidos, mayúsculas sostenidas (salvo logo y rótulos de diseño), emojis en titulares, frases que empiezan con «En [Marca]…».
- Posicionamiento: «Para los que cuidan lo que tienen». Enemigo declarado: lavar los tenis (lavadora, jabón, tallar, esperar), no la suciedad. Promesa: «Que se vean como el día uno» (impresa en la bolsa) / «Tus tenis como el día uno» (láminas). No inventes variantes.
- **No inventes cifras** (tiempos, porcentajes, número de clientes, reseñas). Si falta el dato, va como una marca amarilla entre corchetes que empieza con la palabra «pendiente» en mayúsculas, seguida de dos puntos y de qué falta, y se pregunta.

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
api/create-wompi-order.js     guarda el pedido pendiente en Upstash (30 min) y devuelve la URL firmada del Web Checkout de Wompi (monto del servidor)
api/wompi-webhook.js          verifica el checksum, consulta la transacción y, si está APPROVED y el monto coincide, crea la orden pagada en Shopify + Meta CAPI
api/order-info.js             datos de /gracias para pagos en línea
api/add-second-kit.js         suma el segundo kit a un pedido contra entrega (edición de pedido)
api/create-second-kit-wompi.js pago aparte del segundo kit para quien pagó en línea
api/wheel-spin.js, _lib/      ruleta, Wompi, ruleta, token de pedido, Upstash
```

- Checkout: sin campo de correo (opcional en el backend) y sin código de descuento (el backend aún no lo valida). La ruleta y los pop-ups NO se montan; `checkout-wheel.js`, `checkout-page.js`, `checkout-bold.js` y los estilos viejos (`styles/base.css`, `styles/pages/`, `styles/components/`) quedaron sin uso. Pago en línea: `/api/create-wompi-order` arma en el servidor la URL del Web Checkout (llave pública, COP, monto en centavos, referencia, firma de integridad, `redirect-url` a `/gracias/?pago=wompi&ref=<ref>`); el navegador solo redirige. El monto sale siempre del pedido guardado, nunca de la petición.
- Meta Pixel: `scripts/meta-pixel-base.js` (ID `2177392419686177`) en `index.html`, `checkout/` y `gracias/`. ViewContent en la landing, InitiateCheckout en el checkout, Purchase en `/gracias` con el mismo `eventID` que usa la Conversions API (contra entrega: el del formulario; Bold: la referencia del pago).
- Atribución: `scripts/atribucion.js` guarda UTM y fbclid en la landing; el checkout manda también `_fbp` y `_fbc` y el servidor los envía a la Conversions API (`user_data.fbp/fbc`) y deja los UTM como atributos del pedido en Shopify. En el pago en línea se guardan con el pedido pendiente.
- Evento de Wompi (`api/wompi-webhook.js`, `transaction.updated`): no confía en el cuerpo. Verifica el checksum (SHA256 de los valores de `signature.properties` tomados de `data` + `timestamp` + `WOMPI_EVENTS_SECRET`, contra `X-Event-Checksum`), consulta `GET /v1/transactions/<id>` con la llave privada y solo con `status=APPROVED`, COP, referencia de 32 hex y `amount_in_cents` = monto del pedido × 100 crea la orden pagada. Todo lo que no se puede convertir en orden (sin referencia, pedido vencido, monto distinto, Shopify rechaza o sin credenciales) NO se descarta: queda en Redis (`wompi:review:*`, 30 días) y en los logs con `WOMPI_WEBHOOK_REVISAR`. Checksum inválido: 401 y `WOMPI_WEBHOOK_CHECKSUM_INVALIDO`. En producción, un evento de sandbox (`environment` ≠ `prod` o llave `prv_test_`) va a revisión; en sandbox el pedido de Shopify lleva la etiqueta `wompi-sandbox`. Dropi se sincroniza solo desde la orden de Shopify. Ejemplo de checksum de la documentación de Wompi: no se pudo reproducir (el de firma de integridad sí); se confirma con el primer evento real de sandbox.
- Variables de entorno (Vercel): `SHOPIFY_SHOP_DOMAIN`, `SHOPIFY_ACCESS_TOKEN`, `SHOPIFY_VARIANT_ID`, `WOMPI_PUBLIC_KEY`, `WOMPI_PRIVATE_KEY`, `WOMPI_INTEGRITY_SECRET`, `WOMPI_EVENTS_SECRET`, `KV_REST_API_URL`, `KV_REST_API_TOKEN`, `WHEEL_SIGNING_SECRET`, `META_CAPI_ACCESS_TOKEN`. Nunca al repo. Preview usa las llaves de sandbox de Wompi (`pub_test_`, `prv_test_`, `test_integrity_`, `test_events_`); Production, las de producción (`prod`). `BOLD_*` y `MP_*` ya no se usan (no borrar todavía).
- **URL de eventos de Wompi** (se configura en el dashboard de comercios, una por ambiente): Preview/sandbox `https://intacto-landing-git-pagina-nueva-intacto.vercel.app/api/wompi-webhook`; producción, el dominio real + `/api/wompi-webhook` después del merge. Si el preview tiene Deployment Protection, Wompi no podrá entregar eventos (usar Protection Bypass for Automation, secreto en la URL; nunca en el repo).
- **Wompi, lo comprobado en sandbox (25 dic 2026):** el Web Checkout acepta la URL firmada y muestra $109.900, un temporizador de 30 min (`expiration-time`) y estos medios: tarjeta (Mastercard, Visa, Amex), Nequi, DaviPlata, QR interoperable, transferencia Bancolombia, PSE, corresponsales Bancolombia (efectivo), Bancolombia «compra ahora, paga después» y Su+Pay. Probado de punta a punta solo con tarjeta (aprobada `4242 4242 4242 4242`, rechazada `4111 1111 1111 1111`). Wompi pide al cliente nombre, correo y celular; no hace falta mandárselos. Al volver añade `&id=<transacción>&env=test|prod` al `redirect-url`; `/gracias` usa el `id` solo para avisar rápido de un pago rechazado (`order-info?tx=`), la orden la crea únicamente el evento. **Las variables de Vercel se leen con `.trim()`:** un espacio o salto de línea pegado en `WOMPI_INTEGRITY_SECRET` dio «La firma es inválida» en el pago. El plan de Vercel permite 12 funciones: las de Mercado Pago viven en `api/_mp/` (carpeta con guion bajo, no se despliega).
- La app de Shopify necesita el permiso `write_order_edits` para `add-second-kit.js` (hay que reautorizarla en `/api/shopify/install`).
- Pedidos y despacho: Shopify → Dropi → ADMA (despacha desde Cali). Cualquier cambio a un pedido ya creado debe llegar también a Dropi.

## Cómo trabajamos
1. Una sección o una tarea por prompt. Wireframe/HTML antes que estilo.
2. Un CTA siempre visible («Pedir»). Prueba social antes del 50 % del scroll.
3. Preview antes que producción: rama aparte, URL de preview de Vercel. **No se hace merge a `main` mientras `grep -r` de esa marca (la palabra en mayúsculas) devuelva algo.**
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
