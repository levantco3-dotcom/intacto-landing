// Página de gracias: pinta nombre, pedido y forma de pago reales, dispara la
// Purchase del Pixel una sola vez, cuenta las 24 h de la oferta desde la hora
// real del pedido y maneja el segundo kit (contra entrega: se suma al pedido;
// pago en línea: pago aparte de $87.920 en Wompi).
(function () {
  var SECOND_KIT_PRICE = 87920;
  var WINDOW_MS = 24 * 60 * 60 * 1000;
  var q = new URLSearchParams(location.search);
  var $ = function (id) { return document.getElementById(id); };
  var money = function (n) { return '$' + Math.round(n).toLocaleString('es-CO'); };
  var safe = function (fn) { try { return fn(); } catch (e) { return null; } };

  var state = null; // { pago, pedido, nombre, createdAt, value, eventId, hasSecondKit, token }
  var tickTimer = null;

  function decodeToken(token) {
    return safe(function () {
      var part = token.split('.')[0].replace(/-/g, '+').replace(/_/g, '/');
      var bytes = Uint8Array.from(atob(part), function (c) { return c.charCodeAt(0); });
      return JSON.parse(new TextDecoder().decode(bytes));
    });
  }

  function setNotice(text) {
    var el = $('aviso');
    el.textContent = text || '';
    el.hidden = !text;
  }

  function firePurchase() {
    if (!state || !state.pedido || typeof trackFbq !== 'function' || typeof window.intactoContents !== 'function') return;
    var key = 'intacto_purchase_' + state.pedido;
    if (safe(function () { return localStorage.getItem(key); })) return;
    // El event_id viene del servidor (mismo de la Conversions API): no pasa por intactoTrack.
    trackFbq('Purchase', Object.assign({}, window.intactoContents(), { value: state.value, order_id: state.pedido }), { eventID: state.eventId });
    safe(function () { localStorage.setItem(key, '1'); });
  }

  function startClock() {
    var clock = $('reloj');
    var addBtn = $('sumar');
    var payLink = $('pagar2');
    var end = state.createdAt + WINDOW_MS;

    function tick() {
      var s = Math.max(0, Math.floor((end - Date.now()) / 1000));
      var h = ('0' + Math.floor(s / 3600)).slice(-2);
      var m = ('0' + Math.floor((s % 3600) / 60)).slice(-2);
      var x = ('0' + (s % 60)).slice(-2);
      clock.textContent = s ? 'Termina en ' + h + ':' + m + ':' + x : 'La oferta terminó';
      if (!s) {
        clearInterval(tickTimer);
        if (!addBtn.disabled) { addBtn.disabled = true; addBtn.textContent = 'Oferta terminada'; }
        payLink.setAttribute('aria-disabled', 'true');
        payLink.textContent = 'Oferta terminada';
      }
    }
    tick();
    tickTimer = setInterval(tick, 1000);
  }

  function render() {
    document.body.setAttribute('data-pago', state.pago);
    $('nombre').textContent = state.nombre || '';
    $('pedido').textContent = state.pedido;
    $('valor').textContent = money(state.value);
    $('valor-cod').textContent = money(state.value);
    $('wa').href = 'https://wa.me/573223673091?text=' + encodeURIComponent('Hola, hice el pedido ' + state.pedido);

    var offer = $('oferta');
    if (state.hasSecondKit) {
      offer.hidden = true;
      $('oferta-sub').hidden = true;
    } else {
      startClock();
    }

    var key = 'intacto_segundo_' + state.pedido;
    if (state.pago === 'cod' && safe(function () { return localStorage.getItem(key); })) markAdded();

    firePurchase();
  }

  function markAdded() {
    var btn = $('sumar');
    btn.setAttribute('aria-pressed', 'true');
    btn.disabled = true;
    btn.textContent = 'Sumado a tu pedido ✓';
    if (!btn.dataset.counted) {
      btn.dataset.counted = '1';
      var total = state.value + SECOND_KIT_PRICE;
      $('valor-cod').textContent = money(total);
    }
  }

  function showNoOrder(message) {
    $('detalle').hidden = true;
    $('seccion-sigue').hidden = true;
    $('oferta').hidden = true;
    $('oferta-sub').hidden = true;
    $('titulo').textContent = message.titulo;
    $('subtitulo').textContent = message.texto;
    $('subtitulo').hidden = false;
  }

  // ---- Contra entrega: el token viene en la URL --------------------------
  function initCod() {
    var data = decodeToken(q.get('t') || '');
    if (!data || !data.pedido || data.pago !== 'cod') {
      showNoOrder({ titulo: 'Gracias', texto: 'No encontramos los datos de tu pedido en esta página. Si acabas de comprar, escríbenos por WhatsApp.' });
      return;
    }
    state = {
      pago: 'cod', pedido: data.pedido, nombre: data.nombre, createdAt: data.createdAt,
      value: data.value, eventId: data.eventId, hasSecondKit: !!data.hasSecondKit, token: q.get('t')
    };
    render();
  }

  // ---- Pago en línea: Wompi devuelve a la página con nuestra referencia y el id de la transacción ----
  function initOnline() {
    // Si Wompi pegara su ?id= sin separar el query, la referencia llegaría con basura: son 32 caracteres.
    var ref = (q.get('ref') || '').slice(0, 32);
    var txId = q.get('id') || (/[?&]id=([A-Za-z0-9_-]+)/.exec(q.get('ref') || '') || [])[1] || '';

    if (!ref) {
      showNoOrder({ titulo: 'Gracias', texto: 'No encontramos los datos de tu pedido en esta página. Si acabas de pagar, escríbenos por WhatsApp.' });
      return;
    }


    var tries = 0;
    $('titulo').textContent = 'Confirmando tu pago';
    $('detalle').hidden = true;
    $('seccion-sigue').hidden = true;
    $('oferta').hidden = true;
    $('oferta-sub').hidden = true;

    function poll() {
      tries += 1;
      fetch('/api/order-info?ref=' + encodeURIComponent(ref) + (txId ? '&tx=' + encodeURIComponent(txId) : ''))
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (d) {
          if (d && d.confirmed && d.pedido) {
            state = {
              pago: 'online', pedido: d.pedido, nombre: d.nombre, createdAt: d.createdAt,
              value: d.value, eventId: d.eventId, hasSecondKit: !!d.hasSecondKit, token: d.token
            };
            $('detalle').hidden = false;
            $('seccion-sigue').hidden = false;
            $('oferta').hidden = false;
            $('oferta-sub').hidden = false;
            $('titulo').innerHTML = '';
            $('titulo').appendChild(document.createTextNode('Gracias, '));
            var span = document.createElement('span');
            span.id = 'nombre';
            $('titulo').appendChild(span);
            $('titulo').appendChild(document.createTextNode('.'));
            render();
            return;
          }
          if (d && d.failed) {
            showNoOrder({ titulo: 'El pago no se completó', texto: 'No se cobró nada. Puedes intentarlo de nuevo desde el pedido o elegir contra entrega.' });
            $('reintentar').hidden = false;
            return;
          }
          if (tries < 24) { setTimeout(poll, 2500); return; }
          showNoOrder({ titulo: 'Estamos confirmando tu pago', texto: 'Está tardando más de lo normal. Si el pago fue aprobado, te escribimos por WhatsApp con tu número de pedido.' });
        })
        .catch(function () {
          if (tries < 24) setTimeout(poll, 2500);
        });
    }
    poll();
  }

  // ---- Segundo kit ----------------------------------------------------------
  function post(url, body) {
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, data: j }; }); });
  }

  $('sumar').addEventListener('click', function () {
    if (!state || state.pago !== 'cod') return;
    var btn = this;
    btn.disabled = true;
    btn.textContent = 'Sumando…';
    setNotice('');
    post('/api/add-second-kit', { token: state.token })
      .then(function (res) {
        if (res.ok && res.data.success) {
          safe(function () { localStorage.setItem('intacto_segundo_' + state.pedido, '1'); });
          markAdded();
        } else {
          btn.disabled = false;
          btn.textContent = 'Sumar a mi pedido';
          setNotice(res.data.error || 'No pudimos sumarlo. Escríbenos por WhatsApp.');
        }
      })
      .catch(function () {
        btn.disabled = false;
        btn.textContent = 'Sumar a mi pedido';
        setNotice('No pudimos sumarlo. Escríbenos por WhatsApp.');
      });
  });

  $('pagar2').addEventListener('click', function (e) {
    e.preventDefault();
    if (!state || state.pago !== 'online' || this.getAttribute('aria-disabled') === 'true') return;

    var link = this;
    var label = link.textContent;
    link.setAttribute('aria-disabled', 'true');
    link.textContent = 'Preparando pago…';
    setNotice('');

    function fail(message) {
      link.removeAttribute('aria-disabled');
      link.textContent = label;
      setNotice(message || 'No pudimos preparar el pago. Escríbenos por WhatsApp.');
    }

    // El servidor arma la URL firmada con $87.920; el navegador solo redirige a Wompi.
    post('/api/create-second-kit-wompi', { token: state.token })
      .then(function (res) {
        if (!res.ok || !res.data.success || !res.data.checkoutUrl) throw new Error(res.data && res.data.error);
        location.href = res.data.checkoutUrl;
      })
      .catch(function (err) { fail(err && err.message); });
  });

  if (q.get('pago') === 'wompi' || q.get('ref')) initOnline();
  else initCod();
})();
