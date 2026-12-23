/* Checkout INTACTO: interfaz, validación y envío del pedido.
   El envío real vive en enviarPedido(): contra entrega usa /api/create-order y Bold usa
   /api/create-bold-order + /api/bold-signature (la firma y el monto los calcula el servidor). */
(function () {
  var $ = function (s) { return document.querySelector(s); };

  // Lista completa de departamentos y municipios del checkout (scripts/colombia-locations.js).
  var LISTA = window.COLOMBIA_DEPARTMENTS || [];
  var DEPTOS = {};
  LISTA.forEach(function (d) { DEPTOS[d.name] = d.cities; });
  var OTRO = 'Otro municipio';

  // Pixel: mismo evento y mismo momento que el checkout anterior (al abrir la página).
  // Va sin event_id, igual que antes: no tiene contraparte en la Conversions API.
  if (typeof trackFbq === 'function') {
    trackFbq('InitiateCheckout', {
      content_name: INTACTO_PRODUCT.contentName,
      content_type: INTACTO_PRODUCT.contentType,
      value: INTACTO_PRODUCT.value,
      currency: INTACTO_PRODUCT.currency
    });
  }

  var dep = $('#depto'), ciu = $('#ciudad'), otra = $('#otra');
  Object.keys(DEPTOS).forEach(function (d) {
    var o = document.createElement('option'); o.value = d; o.textContent = d; dep.appendChild(o);
  });
  dep.addEventListener('change', function () {
    ciu.innerHTML = '';
    var base = document.createElement('option'); base.value = ''; base.textContent = 'Selecciona tu ciudad o municipio'; ciu.appendChild(base);
    (DEPTOS[dep.value] || []).concat([OTRO]).forEach(function (c) {
      var o = document.createElement('option'); o.value = c; o.textContent = c; ciu.appendChild(o);
    });
    ciu.disabled = !dep.value;
    otra.hidden = true; otra.value = '';
    // Si el departamento no tiene municipios en la muestra, pasa directo a escribirlo.
    if (dep.value && !DEPTOS[dep.value].length) { ciu.value = OTRO; otra.hidden = false; }
    limpiar('depto'); limpiar('ciudad');
  });
  ciu.addEventListener('change', function () {
    otra.hidden = ciu.value !== OTRO;
    if (otra.hidden) otra.value = '';
    limpiar('ciudad');
  });

  // Forma de pago
  function pago() { return document.querySelector('input[name=pago]:checked').value; }
  function aplicarPago() { document.body.setAttribute('data-pago', pago()); }
  document.querySelectorAll('input[name=pago]').forEach(function (r) { r.addEventListener('change', aplicarPago); });
  var q = new URLSearchParams(location.search).get('pago');
  if (q === 'cod' || q === 'bold') { document.querySelector('input[name=pago][value=' + q + ']').checked = true; }
  aplicarPago();

  // WhatsApp: solo dígitos
  $('#wa').addEventListener('input', function (e) { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 10); limpiar('wa'); });

  // Desplegables opcionales
  function alternar(boton, panel, foco) {
    boton.addEventListener('click', function () {
      var abierto = boton.getAttribute('aria-expanded') === 'true';
      boton.setAttribute('aria-expanded', String(!abierto));
      panel.hidden = abierto;
      if (!abierto && foco) foco.focus();
    });
  }
  alternar($('.mas'), $('#notas-w'), $('#notas'));

  // Validación
  var ERR = { nombre: 'e-nombre', wa: 'e-wa', depto: 'e-depto', ciudad: 'e-ciudad', dir: 'e-dir', acepto: 'e-acepto' };
  function limpiar(id) {
    var el = document.getElementById(ERR[id]); if (el) el.textContent = '';
    var campo = (document.getElementById(id) || {}).closest ? document.getElementById(id).closest('.campo') : null;
    if (campo) campo.classList.remove('mal');
  }
  function marcar(id, msg) {
    var el = document.getElementById(ERR[id]); el.textContent = msg;
    var campo = document.getElementById(id).closest('.campo'); if (campo) campo.classList.add('mal');
  }
  ['nombre', 'dir'].forEach(function (id) { document.getElementById(id).addEventListener('input', function () { limpiar(id); }); });
  $('#acepto').addEventListener('change', function () { limpiar('acepto'); });

  function validar() {
    var primero = null;
    function falla(id, msg) { marcar(id, msg); if (!primero) primero = document.getElementById(id); }
    var nombre = $('#nombre').value.trim().replace(/\s+/g, ' ');
    if (nombre.split(' ').length < 2 || nombre.length < 5) falla('nombre', 'Escribe tu nombre y tu apellido.');
    if (!/^3\d{9}$/.test($('#wa').value)) falla('wa', 'Escribe tu celular de 10 dígitos, empieza por 3.');
    if (!dep.value) falla('depto', 'Selecciona tu departamento.');
    if (dep.value && !ciu.value) falla('ciudad', 'Selecciona tu ciudad o municipio.');
    if (ciu.value === OTRO && otra.value.trim().length < 3) falla('ciudad', 'Escribe el nombre de tu municipio.');
    if ($('#dir').value.trim().length < 8) falla('dir', 'Escribe tu dirección completa, con barrio.');
    if (!$('#acepto').checked) falla('acepto', 'Para continuar, autoriza el tratamiento de tus datos.');
    return primero;
  }

  // ---- Envío del pedido -------------------------------------------------
  function generarEventId() {
    if (window.crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    return 'evt_' + Date.now() + '_' + Math.random().toString(36).slice(2);
  }

  // Shopify pide nombre y apellido por separado: el último token es el apellido.
  function separarNombre(completo) {
    var t = completo.split(' ');
    return { nombre: t.slice(0, -1).join(' '), apellidos: t[t.length - 1] };
  }

  function post(url, body) {
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, status: r.status, data: j }; });
      });
  }

  var boton = $('#enviar');
  var etiquetasOriginales = null;
  function ocupado(on, texto) {
    boton.disabled = on;
    if (on) { etiquetasOriginales = boton.innerHTML; boton.textContent = texto; }
    else if (etiquetasOriginales) { boton.innerHTML = etiquetasOriginales; etiquetasOriginales = null; }
  }
  function falloEnvio(msg) {
    ocupado(false);
    $('#e-envio').textContent = msg || 'No pudimos procesar tu pedido. Escríbenos por WhatsApp y lo confirmamos ahí mismo.';
  }

  var boldCheckout = null; // el widget ya armado con la firma se reutiliza si el cliente vuelve a tocar el botón

  function enviarPedido(datos) {
    $('#e-envio').textContent = '';
    var partes = separarNombre(datos.nombre);
    // El backend espera el celular de 10 dígitos (sin 57), igual que el checkout anterior.
    var telefono = datos.whatsapp.replace(/^57/, '');
    var base = {
      nombre: partes.nombre,
      apellidos: partes.apellidos,
      telefono: telefono,
      direccion: datos.direccion,
      direccion2: datos.notas,
      departamento: datos.departamento,
      ciudad: datos.ciudad,
      eventSourceUrl: location.href,
      wheelTokens: [],
      atribucion: typeof window.intactoAtribucion === 'function' ? window.intactoAtribucion() : {}
    };

    if (datos.pago === 'cod') {
      ocupado(true, 'Enviando…');
      var eventId = generarEventId(); // se manda al servidor (CAPI) y vuelve en el token para la Purchase de /gracias
      post('/api/create-order', Object.assign({}, base, { eventId: eventId, eventSourceUrl: location.href }))
        .then(function (res) {
          if (res.ok && res.data.success && res.data.token) {
            location.href = '/gracias/?pago=cod&t=' + encodeURIComponent(res.data.token);
          } else {
            // Solo se muestran al cliente los errores de validación (400); los del servidor llevan el mensaje genérico.
            falloEnvio(res.status === 400 && res.data && res.data.error ? res.data.error : null);
          }
        })
        .catch(function () { falloEnvio(); });
      return;
    }

    // Bold
    if (boldCheckout) { boldCheckout.open(); return; }
    ocupado(true, 'Preparando pago…');
    post('/api/create-bold-order', base)
      .then(function (res) {
        if (!res.ok || !res.data.success) throw new Error(res.data && res.data.error);
        var o = res.data;
        // Solo se manda la referencia: el servidor firma con el monto que él guardó.
        return post('/api/bold-signature', { orderId: o.orderId }).then(function (sig) {
          if (!sig.ok || !sig.data.signature) throw new Error(sig.data && sig.data.error);
          if (typeof BoldCheckout !== 'function') throw new Error('No se pudo cargar Bold. Recarga la página e intenta de nuevo.');
          boldCheckout = new BoldCheckout({
            orderId: o.orderId,
            currency: o.currency,
            amount: String(o.amount),
            apiKey: o.apiKey,
            integritySignature: sig.data.signature,
            description: 'Sistema Día Uno',
            redirectionUrl: location.origin + '/gracias/?pago=bold',
            renderMode: 'embedded'
          });
          ocupado(false);
          boldCheckout.open();
        });
      })
      .catch(function (err) { boldCheckout = null; falloEnvio(err && err.message ? 'No pudimos preparar el pago: ' + err.message : null); });
  }

  $('#pedido').addEventListener('submit', function (e) {
    e.preventDefault();
    var malo = validar();
    if (malo) { malo.scrollIntoView({ block: 'center', behavior: 'smooth' }); try { malo.focus({ preventScroll: true }); } catch (x) {} return; }
    enviarPedido({
      pago: pago(),
      nombre: $('#nombre').value.trim().replace(/\s+/g, ' '),
      whatsapp: '57' + $('#wa').value,
      departamento: dep.value,
      ciudad: ciu.value === OTRO ? otra.value.trim() : ciu.value,
      direccion: $('#dir').value.trim(),
      notas: $('#notas').value.trim()
    });
  });
})();
