/* Página de producto (réplica de estructura): galería, voces, fuentes, comparador, explorador y barra de compra. */
(function () {
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var play = function (v) { var p = v.play(); if (p && p.catch) p.catch(function () {}); };

  /* ---- Galería ---- */
  var pista = $('#pista'), minis = $('#minis'), laminas = pista.children, activa = 0, enPantalla = true;
  $$('.lamina', pista).forEach(function (lamina, i) {
    var b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-label', 'Ver ' + (i + 1) + ' de ' + laminas.length);
    b.setAttribute('aria-current', i === 0);
    var im = lamina.querySelector('img'), vd = lamina.querySelector('video');
    var origen = im ? im.getAttribute('src') : vd ? vd.getAttribute('poster') : null;
    if (origen) { var img = document.createElement('img'); img.src = origen; img.alt = ''; b.appendChild(img); }
    b.onclick = function () { pista.scrollTo({ left: i * pista.clientWidth, behavior: 'smooth' }); };
    minis.appendChild(b);
  });
  $('#flecha-ant').onclick = function () { pista.scrollBy({ left: -pista.clientWidth, behavior: 'smooth' }); };
  $('#flecha-sig').onclick = function () { pista.scrollBy({ left: pista.clientWidth, behavior: 'smooth' }); };
  function revisarVideo() {
    $$('video', pista).forEach(function (v) {
      if (enPantalla && laminas[activa].contains(v)) play(v); else v.pause();
    });
  }
  pista.addEventListener('scroll', function () {
    var n = Math.round(pista.scrollLeft / pista.clientWidth);
    if (n === activa) return;
    activa = n;
    $$('button', minis).forEach(function (b, i) { b.setAttribute('aria-current', i === activa); });
    revisarVideo();
  }, { passive: true });
  if ('IntersectionObserver' in window) new IntersectionObserver(function (e) { enPantalla = e[0].isIntersecting; revisarVideo(); }, { threshold: 0.4 }).observe(pista);
  $$('.sonido').forEach(function (s) {
    var v = s.parentNode.querySelector('video');
    s.onclick = function () {
      v.muted = !v.muted;
      if (!v.muted) v.currentTime = 0;
      s.textContent = v.muted ? 'Activar sonido' : 'Silenciar';
      s.setAttribute('aria-pressed', !v.muted);
      revisarVideo();
    };
  });

  /* ---- Tira corta de fuentes ---- */
  var mt = $('#mini-tira'), mts = $('#mini-sig');
  if (mt && mts) mts.onclick = function () {
    var fin = mt.scrollLeft + mt.clientWidth >= mt.scrollWidth - 4;
    mt.scrollTo({ left: fin ? 0 : mt.scrollLeft + mt.clientWidth * 0.86, behavior: 'smooth' });
  };

  /* tocar la tarjeta abre el estudio, igual que "Ver fuente" */
  $$('.mini-card[role=button]').forEach(function (t) {
    var b = t.querySelector('button[data-fuente]'); if (!b) return;
    t.addEventListener('click', function (e) { if (e.target.closest('button')) return; b.click(); });
    t.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); b.click(); } });
  });

  /* ---- Voces: el video del centro es el grande y el único que corre ---- */
  var riel = $('#voces-riel'), visor = $('#visor');
  if (riel) {
    var tarjetas = $$('.voz', riel), centro = -1, sonando = false;
    var btnSonido = $('#voces-sonido');
    var marcar = function () {
      var c = riel.getBoundingClientRect(); var mid = c.left + c.width / 2, mejor = 0, d = 1e9;
      tarjetas.forEach(function (t, i) {
        var r = t.getBoundingClientRect(), dd = Math.abs(r.left + r.width / 2 - mid);
        if (dd < d) { d = dd; mejor = i; }
      });
      if (mejor === centro) return;
      centro = mejor;
      tarjetas.forEach(function (t, i) {
        var v = t.querySelector('video'), on = i === centro;
        t.classList.toggle('es-centro', on);
        if (on) play(v); else { v.pause(); if (!v.muted) { v.muted = true; } }
      });
      sonando = false; btnSonido.setAttribute('aria-pressed', 'false'); btnSonido.setAttribute('aria-label', 'Activar sonido');
      tarjetas.forEach(function (t) { t.querySelector('video').muted = true; });
    };
    riel.addEventListener('scroll', function () { window.requestAnimationFrame(marcar); }, { passive: true });
    var ir = function (n) {
      n = (n + tarjetas.length) % tarjetas.length;
      var t = tarjetas[n];
      riel.scrollTo({ left: t.offsetLeft - (riel.clientWidth - t.offsetWidth) / 2, behavior: 'smooth' });
    };
    $('#voces-ant').onclick = function () { ir(centro - 1); };
    $('#voces-sig').onclick = function () { ir(centro + 1); };
    btnSonido.onclick = function () {
      var v = tarjetas[centro].querySelector('video');
      sonando = !sonando; v.muted = !sonando;
      if (sonando) { v.currentTime = 0; play(v); }
      btnSonido.setAttribute('aria-pressed', sonando);
      btnSonido.setAttribute('aria-label', sonando ? 'Silenciar' : 'Activar sonido');
    };
    // al iniciar, el del medio queda centrado
    window.addEventListener('load', function () { ir(1); setTimeout(marcar, 60); });
    ir(1); marcar();
    var vistoV = 'IntersectionObserver' in window ? new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        var v = tarjetas[centro] && tarjetas[centro].querySelector('video'); if (!v) return;
        if (e.isIntersecting) play(v); else { v.pause(); v.muted = true; }
      });
    }, { threshold: 0.3 }) : null;
    if (vistoV) vistoV.observe(riel);

    if (visor && visor.showModal) {
      var vv = visor.querySelector('video');
      riel.addEventListener('click', function (e) {
        var b = e.target.closest('.voz__abrir'); if (!b) return;
        var t = b.parentNode, v = t.querySelector('video');
        if (!t.classList.contains('es-centro')) { ir(tarjetas.indexOf(t)); return; }
        vv.src = v.getAttribute('src'); vv.poster = v.getAttribute('poster') || ''; vv.muted = false;
        v.pause(); visor.showModal(); play(vv);
      });
      visor.addEventListener('click', function (e) { if (e.target === visor || e.target.classList.contains('visor__cerrar')) visor.close(); });
      visor.addEventListener('close', function () { vv.pause(); vv.removeAttribute('src'); vv.load(); if (tarjetas[centro]) play(tarjetas[centro].querySelector('video')); });
    }
  }

  /* ---- Antes y después de la clienta: corren al verse ---- */
  if ('IntersectionObserver' in window) {
    /* Los pares antes/después arrancan juntos desde el segundo 0, para que la pose coincida. */
    var vb = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        var vs = e.target.tagName === 'VIDEO' ? [e.target] : [].slice.call(e.target.querySelectorAll('video'));
        if (e.isIntersecting) {
          if (vs.length > 1) vs.forEach(function (v) { try { v.currentTime = 0; } catch (err) {} });
          vs.forEach(play);
        } else vs.forEach(function (v) { v.pause(); });
      });
    }, { threshold: 0.4 });
    $$('.ba__par').forEach(function (par) { vb.observe(par); });
    $$('.ba__video video').forEach(function (v) { if (!v.closest('.ba__par')) vb.observe(v); });
  }

  /* ---- Autoridad ---- */
  var fuentes = $('#fuentes'), puntos = $('#fuentes-puntos');
  if (fuentes && puntos) fuentes.addEventListener('scroll', function () {
    var w = fuentes.children[0].offsetWidth + 12;
    var n = Math.min(puntos.children.length - 1, Math.round(fuentes.scrollLeft / w));
    $$('span', puntos).forEach(function (d, i) { d.setAttribute('aria-current', i === n); });
  }, { passive: true });
  var hoja = $('#hoja');
  if (hoja && hoja.showModal) {
    var cuerpo = $('#hoja-cuerpo'), original = $('#hoja-original');
    $$('[data-fuente]').forEach(function (a) {
      a.addEventListener('click', function () {
        var pl = document.getElementById('fuente-' + a.getAttribute('data-fuente')); if (!pl) return;
        cuerpo.innerHTML = ''; cuerpo.appendChild(pl.content.cloneNode(true));
        original.href = a.getAttribute('data-url'); hoja.showModal(); hoja.scrollTop = 0;
      });
    });
    hoja.addEventListener('click', function (e) { if (e.target === hoja || e.target.classList.contains('hoja__cerrar')) hoja.close(); });
  }

  /* ---- Explorador de piezas ---- */
  var lista = $('#expl-lista'), punt = $$('.punto'), et = $('#punto-et');
  if (lista) {
    var nombres = $$('details', lista).map(function (d) { return d.querySelector('summary').textContent.trim().replace(/[+–]$/, ''); });
    var activarPieza = function (i) {
      punt.forEach(function (p) { p.setAttribute('aria-pressed', p.getAttribute('data-i') === String(i)); });
      et.textContent = nombres[i] || '';
    };
    punt.forEach(function (p) {
      p.addEventListener('click', function () {
        var i = +p.getAttribute('data-i'), d = $$('details', lista)[i];
        $$('details', lista).forEach(function (x) { x.open = x === d; });
        activarPieza(i);
      });
    });
    $$('details', lista).forEach(function (d, i) { d.addEventListener('toggle', function () { if (d.open) activarPieza(i); }); });
    activarPieza(0);
  }

  /* ---- Lupa, comparador, barra ---- */
  var lupa = $('#lupa');
  if (lupa && lupa.showModal) {
    var li = lupa.querySelector('img');
    $$('.caso-mini').forEach(function (b) {
      b.addEventListener('click', function () { li.src = b.getAttribute('data-grande'); li.alt = b.getAttribute('data-alt') || ''; lupa.showModal(); });
    });
    lupa.addEventListener('click', function (e) { if (e.target === lupa || e.target === li || e.target.classList.contains('visor__cerrar')) lupa.close(); });
    lupa.addEventListener('close', function () { li.removeAttribute('src'); });
  }
  var rango = $('#rango'), desl = $('#deslizador');
  function ponerCorte(v) {
    v = Math.max(0, Math.min(100, v));
    desl.style.setProperty('--corte', v + '%');
    rango.value = v;
  }
  rango.addEventListener('input', function () { ponerCorte(+rango.value); });
  /* Se mueve con el dedo en cualquier parte de la imagen; el scroll vertical sigue libre. */
  (function () {
    var activo = false, moviendo = false, x0 = 0, y0 = 0, id = null;
    function desdeX(x) { var r = desl.getBoundingClientRect(); ponerCorte((x - r.left) / r.width * 100); }
    function tocar() { desl.classList.add('tocado'); }
    desl.addEventListener('pointerdown', function (e) {
      activo = true; moviendo = false; x0 = e.clientX; y0 = e.clientY; id = e.pointerId; tocar();
    });
    desl.addEventListener('pointermove', function (e) {
      if (!activo || e.pointerId !== id) return;
      if (!moviendo) {
        var dx = Math.abs(e.clientX - x0), dy = Math.abs(e.clientY - y0);
        if (dx < 4 && dy < 4) return;
        if (dy > dx) { activo = false; return; }
        moviendo = true; desl.classList.add('arrastrando');
        try { desl.setPointerCapture(id); } catch (err) {}
      }
      desdeX(e.clientX);
    });
    function soltar(e) {
      if (!activo || e.pointerId !== id) return;
      if (!moviendo && e.type === 'pointerup') desdeX(e.clientX);
      activo = false; moviendo = false; desl.classList.remove('arrastrando');
    }
    desl.addEventListener('pointerup', soltar);
    desl.addEventListener('pointercancel', soltar);
    /* Una sola vez, al verlo: se mueve solo para mostrar que se desliza. */
    if ('IntersectionObserver' in window && !(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) {
      var visto = new IntersectionObserver(function (es) {
        if (!es[0].isIntersecting) return;
        visto.disconnect();
        if (desl.classList.contains('tocado')) return;
        var t0 = null, dur = 1600;
        function paso(t) {
          if (desl.classList.contains('tocado')) return;
          if (t0 === null) t0 = t;
          var k = Math.min(1, (t - t0) / dur);
          ponerCorte(50 + 28 * Math.sin(k * Math.PI * 2));
          if (k < 1) requestAnimationFrame(paso); else ponerCorte(50);
        }
        requestAnimationFrame(paso);
      }, { threshold: 0.6 });
      visto.observe(desl);
    }
  })();

  var barra = $('#barra'), primer = $('.compra .boton');
  function revisarBarra() {
    var r = primer.getBoundingClientRect();
    barra.classList.toggle('visible', r.bottom < 0 || r.top > window.innerHeight);
  }
  window.addEventListener('scroll', revisarBarra, { passive: true });
  window.addEventListener('resize', revisarBarra);
  revisarBarra();

  fetch('/api/get-inventory').then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(function (d) {
    if (typeof d.available !== 'number' || d.available < 1) return;
    var s = $('#stock'); s.textContent = 'Quedan ' + d.available + ' unidades del primer lote'; s.hidden = false;
  }).catch(function () {});

  if (typeof trackFbq === 'function' && typeof INTACTO_PRODUCT !== 'undefined') {
    trackFbq('ViewContent', { content_name: INTACTO_PRODUCT.contentName, content_type: INTACTO_PRODUCT.contentType, value: INTACTO_PRODUCT.value, currency: INTACTO_PRODUCT.currency });
  }
})();
