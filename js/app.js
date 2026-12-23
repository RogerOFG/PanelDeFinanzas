// Cada pantalla es una página con su propia dirección (#/deudas/5): el botón Atrás del celular
// vuelve a la anterior en vez de cerrar la app, y al recargar se queda en la misma.
// El método de la vista recibe el elemento donde dibujar y las partes variables de la dirección.
// Devuelve `false` si lo que se pide ya no existe, o un texto para cambiar el título.
const PAGINAS = [
  ['/', 'Resumen', DashboardView, 'resumen'],
  ['/cuentas', 'Cuentas', CuentasView, 'lista'],
  ['/cuentas/:id', 'Cuenta', CuentasView, 'detalle'],
  ['/transacciones', 'Transacciones', TransaccionesView, 'lista'],
  ['/transacciones/:id', 'Movimiento', TransaccionesView, 'detalle'],
  ['/metas', 'Metas de Ahorro', MetasView, 'lista'],
  ['/metas/:id', 'Meta', MetasView, 'detalle'],
  ['/prestamos', 'Préstamos', PrestamosView, 'lista'],
  ['/prestamos/:id', 'Préstamo', PrestamosView, 'detalle'],
  ['/deudas', 'Deudas y Suscripciones', DeudasView, 'lista'],
  ['/deudas/:id', 'Suscripción', DeudasView, 'detalle'],
  ['/deudas/:id/pagos', 'Historial de pagos', DeudasView, 'pagos'],
  ['/deudas/:id/miembros', 'Miembros', DeudasView, 'miembros'],
  ['/deudas/:id/miembros/:miembro', 'Miembro', DeudasView, 'miembro'],
  ['/tarjetas', 'Tarjetas de Crédito', TarjetasView, 'lista'],
  ['/tarjetas/:id', 'Tarjeta', TarjetasView, 'detalle'],
  ['/tarjetas/:id/pagos', 'Historial de pagos', TarjetasView, 'pagos'],
  ['/tarjetas/:id/compras/:compra', 'Compra', TarjetasView, 'compra'],
  ['/historial', 'Historial mensual', HistorialView, 'lista'],
  ['/historial/:mes', 'Historial mensual', HistorialView, 'detalle'],
  ['/mas', 'Más opciones', MasView, 'lista'],
  ['/ajustes', 'Ajustes', AjustesView, 'pagina'],
  ['/notificaciones', 'Notificaciones', NotificacionesView, 'lista']
];

const App = {
  entrada: null,    // entrada del historial del navegador en la que estamos: { i: posición, modal }
  scroll: {},       // altura a la que quedó cada página, para volver al mismo punto
  huboToque: false, // ¿tocó la pantalla desde la última vez que volvió atrás?

  async init() {
    this.conectar();
    this.mostrar(); // mientras no hay datos dibuja el esqueleto
    try {
      await Storage.recargar();
    } catch (e) {
      if (Auth.currentUser) this.mostrarErrorCarga(e);
      return;
    }
    this.mostrar({ animar: true });
    setTimeout(() => NotificacionesView.avisar(), 600);
    ExchangeRate.refreshIfNeeded();
  },

  conectar() {
    if (this._conectada) return; // init() se repite al reintentar o al volver a iniciar sesión
    this._conectada = true;
    history.scrollRestoration = 'manual';
    this.entrada = history.state;
    window.addEventListener('popstate', () => this.alVolver());
    document.addEventListener('click', (e) => {
      if (!e.isTrusted) return;
      this.huboToque = true;
      this.armar();
    }, true);
    // Los enlaces son direcciones reales (se pueden abrir en otra pestaña); aquí solo se evita recargar.
    document.addEventListener('click', (e) => {
      const enlace = e.target.closest('a[href^="#/"]');
      if (!enlace || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      this.ir(enlace.getAttribute('href').slice(1));
    });
    document.getElementById('volver-btn').onclick = () => this.volver();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && Auth.currentUser && Storage.desactualizado()) this.recargar();
    });
    navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data?.ir) this.ir(e.data.ir); });
  },

  ruta() {
    return location.hash.slice(1) || '/';
  },

  buscar(ruta) {
    const partes = ruta.split('/');
    for (const [modelo, titulo, vista, metodo] of PAGINAS) {
      const piezas = modelo.split('/');
      if (piezas.length !== partes.length || !piezas.every((p, i) => p[0] === ':' || p === partes[i])) continue;
      return { titulo, dibujar: (el) => vista[metodo](el, ...partes.filter((_, i) => piezas[i][0] === ':')) };
    }
    return null;
  },

  // Página de la que cuelga otra: /tarjetas/2/compras/9 → /tarjetas/2.
  padre(ruta) {
    do {
      ruta = ruta.slice(0, ruta.lastIndexOf('/')) || '/';
    } while (!this.buscar(ruta));
    return ruta;
  },

  escribir(metodo, entrada, ruta) {
    history[metodo](entrada, '', '#' + ruta);
    this.entrada = entrada;
  },

  // Con el primer toque deja debajo una entrada de reserva y las páginas de las que cuelga la actual:
  // así Atrás siempre tiene a dónde ir, y para salir hay que pulsarlo dos veces en el Resumen.
  // Tiene que ser en un toque: Chrome se salta al volver las entradas que la app agrega por su cuenta.
  armar() {
    if (this.entrada?.i > 0) return;
    const cadena = [];
    for (let r = this.ruta(); r !== '/'; r = this.padre(r)) cadena.unshift(r);
    this.escribir('replaceState', { i: 0 }, '/');
    ['/', ...cadena].forEach((r, n) => this.escribir('pushState', { i: n + 1 }, r));
  },

  ir(ruta) {
    if (document.querySelector('.modal')) UI.closeModal();
    if (ruta === this.ruta()) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    const { i = 0, modal } = this.entrada || {};
    this.scroll[modal ? i - 1 : i] = window.scrollY;
    // La entrada que dejó una ventana ya cerrada se aprovecha para la página nueva.
    if (modal || !this.huboToque) this.escribir('replaceState', { i }, ruta);
    else this.escribir('pushState', { i: i + 1 }, ruta);
    this.mostrar({ animar: true });
  },

  volver() {
    history.go(this.entrada?.modal ? -2 : -1);
  },

  // Una ventana ocupa una entrada propia, para que Atrás la cierre y se quede en la página.
  entradaModal() {
    const { i = 0, modal } = this.entrada || {};
    if (!modal && this.huboToque) this.escribir('pushState', { i: i + 1, modal: true }, this.ruta());
  },

  alVolver() {
    const antes = this.entrada || { i: 0 };
    if (!history.state) history.replaceState({ i: antes.i + 1 }, ''); // dirección escrita a mano
    const ahora = this.entrada = history.state;
    this.huboToque = false;
    this.scroll[antes.modal ? antes.i - 1 : antes.i] = window.scrollY;

    const abierta = !!document.querySelector('.modal');
    const mismaPagina = antes.modal && ahora.i === antes.i - 1;
    if (abierta) UI.closeModal();
    if (mismaPagina && abierta) return;
    if (mismaPagina) { history.back(); return; } // la ventana ya se había cerrado: Atrás es para la página

    this.mostrar({ y: this.scroll[ahora.i] });
    if (ahora.i === 0) UI.toast('Pulsa atrás otra vez para salir');
  },

  // Dibuja la página de la dirección actual desde el principio, o a la altura `y` si se está volviendo.
  mostrar({ animar, y = 0 } = {}) {
    this.dibujar();
    if (animar) animateCounters(document.getElementById('pagina'));
    window.scrollTo(0, y);
    document.getElementById('view-title').focus({ preventScroll: true });
  },

  // Vuelve a dibujar la página actual con los datos nuevos, sin moverla ni animarla.
  redibujar() {
    const y = window.scrollY;
    this.dibujar();
    window.scrollTo(0, y);
  },

  dibujar() {
    const ruta = this.ruta();
    const pagina = this.buscar(ruta);
    const el = document.getElementById('pagina');
    let titulo = pagina?.titulo || 'FinBot';
    if (!Storage._ready) {
      el.innerHTML = this.esqueleto();
    } else {
      const r = pagina ? pagina.dibujar(el) : false;
      if (r === false) {
        titulo = 'No encontrado';
        el.innerHTML = `<div class="empty-state card"><p>Esto ya no existe o fue eliminado.</p><a class="btn" href="#${escapeHtml(this.padre(ruta))}">Volver</a></div>`;
      } else if (r) titulo = r;
      NotificacionesView.actualizarPunto();
    }

    document.getElementById('view-title').textContent = titulo;
    document.title = `${titulo} — FinBot`;
    document.getElementById('volver-btn').hidden = ruta === '/';
    document.querySelector('.topbar .brand-icon').hidden = ruta !== '/';
    const seccion = ruta.split('/')[1];
    const enMas = MasView.SECCIONES.some(s => s.ruta === '/' + seccion);
    document.querySelectorAll('.nav-btn').forEach(a => {
      const activa = a.getAttribute('href') === (enMas ? '#/mas' : '#/' + seccion);
      a.classList.toggle('active', activa);
      if (activa) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
  },

  // Al volver a la app: trae los datos y actualiza la página. Sin conexión se queda con los que hay.
  async recargar() {
    const otroDia = Storage._cargado.dia !== todayISO();
    try {
      await Storage.recargar();
    } catch (e) {
      return;
    }
    this.redibujar();
    if (otroDia) NotificacionesView.avisar();
  },

  mostrarErrorCarga(e) {
    const el = document.getElementById('pagina');
    el.innerHTML = `
      <div class="empty-state card">
        <p><strong>No se pudieron cargar tus datos</strong></p>
        <p>${escapeHtml(e.message)}</p>
        <button class="btn" id="reintentar-carga">Reintentar</button>
      </div>`;
    el.querySelector('#reintentar-carga').onclick = () => this.init();
  },

  esqueleto() {
    const fila = `
      <div class="tx-item">
        <div class="skeleton" style="width:38px;height:38px;border-radius:11px;flex-shrink:0;"></div>
        <div class="tx-body">
          <div class="skeleton skeleton-line" style="width:60%;margin-bottom:6px;"></div>
          <div class="skeleton skeleton-line" style="width:40%;"></div>
        </div>
        <div class="skeleton skeleton-line" style="width:60px;"></div>
      </div>`;
    return `
      <div class="card seccion">
        <div class="skeleton skeleton-line" style="width:110px;margin-bottom:14px;"></div>
        <div class="skeleton skeleton-line xl" style="width:65%;margin-bottom:14px;"></div>
        <div class="skeleton skeleton-line" style="width:140px;"></div>
      </div>
      <div class="tx-list">${fila.repeat(6)}</div>`;
  }
};

document.addEventListener('DOMContentLoaded', () => {
  Auth.init(() => App.init());
});
