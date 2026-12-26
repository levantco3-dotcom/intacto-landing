/* Eventos de Meta en dos vías con el mismo event_id: Pixel (navegador) + Conversions API
   (servidor, mismo dominio, no lo bloquean los bloqueadores). Orden de carga en cada página:
   atribucion.js -> meta-track.js -> meta-pixel-base.js */
(function () {
  var ENDPOINT = '/api/meta-event';
  var CONTENT_ID = '51505106354422'; // igual que META_CONTENT_ID del servidor
  var P = { name: 'Sistema Día Uno', price: 109900, currency: 'COP' };

  function cookie(n) { var m = document.cookie.match(new RegExp('(?:^|; )' + n + '=([^;]*)')); return m ? decodeURIComponent(m[1]) : ''; }
  function setCookie(n, v, dias) { document.cookie = n + '=' + encodeURIComponent(v) + '; max-age=' + dias * 86400 + '; path=/; SameSite=Lax'; }
  function rnd() {
    try { var a = new Uint32Array(2); crypto.getRandomValues(a); return a[0].toString(36) + a[1].toString(36); }
    catch (e) { return Math.random().toString(36).slice(2) + Date.now().toString(36); }
  }

  // Identificador propio del visitante (external_id): une sus eventos aunque el Pixel esté bloqueado.
  var xid;
  try { xid = localStorage.getItem('intacto_xid'); if (!xid) { xid = 'xid.' + rnd(); localStorage.setItem('intacto_xid', xid); } }
  catch (e) { xid = 'xid.' + rnd(); }
  window.intactoXid = xid;

  window.intactoContents = function () {
    return { content_ids: [CONTENT_ID], content_type: 'product', content_name: P.name,
      contents: [{ id: CONTENT_ID, quantity: 1, item_price: P.price }], value: P.price, currency: P.currency, num_items: 1 };
  };

  // Si el Pixel está bloqueado no crea la cookie _fbp: se crea una con el formato oficial.
  // Se espera un momento para no pisar la que crea el Pixel cuando sí carga.
  var listo = false, cola = [];
  function asegurarFbp() { if (!cookie('_fbp')) setCookie('_fbp', 'fb.1.' + Date.now() + '.' + Math.floor(Math.random() * 1e10), 90); }
  function vaciar() { asegurarFbp(); listo = true; var q = cola; cola = []; q.forEach(enviar); }
  setTimeout(vaciar, 1500);
  window.addEventListener('pagehide', vaciar);

  function enviar(e) {
    var atr = typeof window.intactoAtribucion === 'function' ? window.intactoAtribucion() : {};
    atr.fbp = cookie('_fbp') || atr.fbp; // lee la cookie al enviar, no antes
    var cuerpo = JSON.stringify({ eventName: e.name, eventId: e.id, ts: e.ts, eventSourceUrl: e.url, externalId: xid, user: e.user || undefined, atribucion: atr });
    try { fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: cuerpo, keepalive: true }).catch(function () {}); } catch (err) {}
  }

  // intactoTrack('ViewContent', window.intactoContents()) | user opcional: {email, telefono, nombre, apellidos, ciudad, departamento}
  window.intactoTrack = function (name, params, user, opts) {
    var id = name.toLowerCase() + '.' + Date.now() + '.' + rnd();
    if (typeof fbq === 'function') { try { fbq('track', name, params || {}, { eventID: id }); } catch (e) {} }
    var ev = { name: name, id: id, ts: Math.floor(Date.now() / 1000), url: location.href, user: user };
    if (listo || cookie('_fbp') || (opts && opts.immediate)) { asegurarFbp(); enviar(ev); } else { cola.push(ev); }
    return id;
  };

  // AddToCart: primer toque a cualquier botón de compra (data-comprar), una vez por visita.
  var yaAgregado = false;
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('[data-comprar]') : null;
    if (!a || yaAgregado) return;
    yaAgregado = true;
    window.intactoTrack('AddToCart', window.intactoContents(), null, { immediate: true });
  }, true);
})();
