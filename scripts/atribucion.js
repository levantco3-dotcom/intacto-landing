// Atribución de Meta: guarda los UTM y el fbclid del anuncio (la landing es la
// primera página que ve el visitante) y los entrega al checkout, que los manda
// al servidor junto con las cookies _fbp y _fbc del Pixel para la Conversions API.
// No dispara ningún evento ni cambia el Pixel.
(function () {
  var KEY = 'intacto_utm';
  var CAMPOS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid'];

  function leerCookie(nombre) {
    var m = document.cookie.match(new RegExp('(?:^|; )' + nombre + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]) : '';
  }

  function guardar() {
    var q = new URLSearchParams(location.search), nuevo = {}, hay = false;
    CAMPOS.forEach(function (c) { var v = q.get(c); if (v) { nuevo[c] = v.slice(0, 200); hay = true; } });
    // Un anuncio nuevo reemplaza al anterior; sin parámetros se conserva lo guardado.
    if (hay) { nuevo.visto = Date.now(); try { sessionStorage.setItem(KEY, JSON.stringify(nuevo)); } catch (e) {} }
  }

  function guardado() {
    try { return JSON.parse(sessionStorage.getItem(KEY)) || {}; } catch (e) { return {}; }
  }

  // Devuelve { fbp, fbc, utm } para mandar al backend. Los campos vacíos se omiten.
  window.intactoAtribucion = function () {
    var g = guardado(), utm = {};
    CAMPOS.forEach(function (c) { if (g[c]) utm[c] = g[c]; });
    // _fbc lo crea el Pixel al ver el fbclid; si no existe, se arma con el formato oficial.
    var fbc = leerCookie('_fbc');
    if (!fbc && g.fbclid) fbc = 'fb.1.' + (g.visto || Date.now()) + '.' + g.fbclid;
    var salida = { utm: utm };
    var fbp = leerCookie('_fbp');
    if (fbp) salida.fbp = fbp;
    if (fbc) salida.fbc = fbc;
    return salida;
  };

  guardar();
})();
