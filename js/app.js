const App = {
  currentView: 'dashboard',
  moreViews: ['prestamos', 'deudas', 'tarjetas', 'historial', 'ajustes'],

  views: {
    dashboard: { title: 'Resumen', renderer: () => DashboardView.render(), skeleton: () => DashboardView.renderSkeleton() },
    cuentas: { title: 'Cuentas', renderer: () => CuentasView.render(), skeleton: () => CuentasView.renderSkeleton() },
    transacciones: { title: 'Transacciones', renderer: () => TransaccionesView.render(), skeleton: () => TransaccionesView.renderSkeleton() },
    metas: { title: 'Metas de Ahorro', renderer: () => MetasView.render(), skeleton: () => MetasView.renderSkeleton() },
    prestamos: { title: 'Préstamos', renderer: () => PrestamosView.render(), skeleton: () => PrestamosView.renderSkeleton() },
    deudas: { title: 'Deudas y Suscripciones', renderer: () => DeudasView.render(), skeleton: () => DeudasView.renderSkeleton() },
    tarjetas: { title: 'Tarjetas de Crédito', renderer: () => TarjetasView.render(), skeleton: () => TarjetasView.renderSkeleton() },
    historial: { title: 'Historial mensual', renderer: () => HistorialView.render(), skeleton: () => HistorialView.renderSkeleton() },
    ajustes: { title: 'Ajustes', renderer: () => AjustesView.render(), skeleton: () => AjustesView.renderSkeleton() }
  },

  async init() {
    const savedView = localStorage.getItem('finbot_last_view');
    this.currentView = (savedView && this.views[savedView]) ? savedView : 'dashboard';
    this.activateView(this.currentView);
    this.views[this.currentView].skeleton();

    try {
      await Storage.initFromServer();
    } catch (e) {
      if (Auth.currentUser) this.mostrarErrorCarga(e);
      return;
    }
    this.conectarNavegacion();

    this.renderCurrentView();
    setTimeout(() => DeudasView.checkReminders(), 600);
    ExchangeRate.refreshIfNeeded();
  },

  mostrarErrorCarga(e) {
    const vista = document.getElementById(`view-${this.currentView}`);
    vista.innerHTML = `
      <div class="empty-state card">
        <p><strong>No se pudieron cargar tus datos</strong></p>
        <p>${escapeHtml(e.message)}</p>
        <button class="btn" id="reintentar-carga">Reintentar</button>
      </div>`;
    vista.querySelector('#reintentar-carga').onclick = () => this.init();
  },

  conectarNavegacion() {
    if (this._conectada) return; // init() se repite al reintentar o al volver a iniciar sesión
    this._conectada = true;
    document.querySelectorAll('.nav-btn[data-view]').forEach(btn => {
      btn.addEventListener('click', () => this.navigate(btn.dataset.view));
    });
    document.getElementById('nav-more-btn').addEventListener('click', () => this.openMore());
    document.getElementById('notif-btn').addEventListener('click', () => this.openNotifications());

    // Botón Atrás del celular: mientras haya algo que cerrar (modal, detalle o sección) se
    // mantiene una entrada extra en el historial, para que Atrás lo cierre en vez de salir de la app.
    window.addEventListener('popstate', () => this.atras());
    document.addEventListener('click', () => setTimeout(() => {
      if (this.hayAtras() && !history.state?.finbot) history.pushState({ finbot: 1 }, '');
    }), true);
  },

  // Función que cierra el detalle abierto en la vista actual, o null si está en su lista.
  cerrarDetalle() {
    if (this.currentView === 'deudas' && DeudasView.detalleId) return () => { DeudasView.detalleId = null; };
    if (this.currentView === 'tarjetas' && TarjetasView.detalleId) return () => { TarjetasView.detalleId = null; };
    if (this.currentView === 'historial' && HistorialView.detalleYm) return () => { HistorialView.detalleYm = null; };
    return null;
  },

  hayAtras() {
    return !!document.querySelector('.modal') || !!this.cerrarDetalle() || this.currentView !== 'dashboard';
  },

  atras() {
    const cerrar = this.cerrarDetalle();
    if (document.querySelector('.modal')) UI.closeModal();
    else if (cerrar) { cerrar(); this.renderCurrentView(); window.scrollTo(0, 0); }
    else if (this.currentView !== 'dashboard') this.navigate('dashboard');
    else { history.back(); return; }
    if (this.hayAtras()) history.pushState({ finbot: 1 }, '');
  },

  pendingReminders() {
    const deudas = Storage.get('deudas').filter(d => d.activa && !DeudasView.pagadoEsteCiclo(d));
    return deudas.map(d => {
      const vencido = DeudasView.estaAtrasado(d);
      if (vencido) {
        const ultVenc = DeudasView.ultimoVencimiento(d.diaPago);
        return { ...d, prox: ultVenc, dias: daysUntil(ultVenc), vencido: true };
      }
      const prox = DeudasView.proximoPago(d.diaPago);
      return { ...d, prox, dias: daysUntil(prox), vencido: false };
    })
      .filter(d => d.vencido || (d.dias !== null && d.dias >= 0 && d.dias <= (d.recordatorioDias ?? 3)))
      .sort((a, b) => a.dias - b.dias);
  },

  // Los navegadores piden que el permiso se solicite desde un toque del usuario (ver Ajustes).
  async activarAvisos() {
    if (await Notification.requestPermission() === 'granted') DeudasView.checkReminders({ soloSistema: true });
  },

  // `clave` identifica el aviso: se muestra como máximo una vez al día, no cada vez que se abre la app.
  sendBrowserNotif(clave, title, body) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const enviados = JSON.parse(localStorage.getItem('finbot_avisos') || '{}');
    if (enviados[clave] === todayISO()) return;
    localStorage.setItem('finbot_avisos', JSON.stringify({ ...enviados, [clave]: todayISO() }));
    const opciones = { body, icon: '/assets/icon-192.png', tag: clave };
    // Chrome en Android no permite `new Notification()`: solo a través del service worker.
    Promise.resolve(navigator.serviceWorker?.getRegistration())
      .then(reg => reg ? reg.showNotification(title, opciones) : new Notification(title, opciones))
      .catch(() => {});
  },

  updateNotifDot() {
    const dot = document.getElementById('notif-dot');
    const hayMiembros = DeudasView.pendingMemberReminders().length > 0;
    dot.hidden = this.pendingReminders().length === 0 && !hayMiembros;
  },

  openNotifications() {
    const pendientes = this.pendingReminders();
    const miembrosPendientes = DeudasView.pendingMemberReminders();
    UI.openModal('Notificaciones', `
      <div class="more-menu">
        ${pendientes.map(d => `
          <button class="notif-item" data-ir-deuda="${d.id}">
            <span class="notif-icon ${d.vencido || d.dias === 0 ? 'danger' : 'warn'}">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8a6 6 0 00-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 01-3.4 0"/></svg>
            </span>
            <div>
              <div class="notif-title">${escapeHtml(d.nombre)}${d.vencido ? ` — atrasado ${plural(-d.dias, 'día', 'días')}` : ` vence ${d.dias === 0 ? 'hoy' : `en ${plural(d.dias, 'día', 'días')}`}`}</div>
              <div class="notif-sub">${formatMoney(d.monto, d.moneda)} · ${formatDate(d.prox)}</div>
            </div>
          </button>
        `).join('')}
        ${miembrosPendientes.map(r => `
          <button class="notif-item" data-ir-miembro="${r.miembro.id}" data-ir-deuda="${r.deuda.id}">
            <span class="notif-icon ${r.vencido || r.dias <= 0 ? 'danger' : 'warn'}">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="8" r="4"/><path d="M4 21v-1a8 8 0 0116 0v1"/></svg>
            </span>
            <div>
              <div class="notif-title">Falta marcar el pago de ${escapeHtml(r.miembro.nombre)}${r.vencido ? ' (atrasado)' : ''}</div>
              <div class="notif-sub">${escapeHtml(r.deuda.nombre)} · debe ${formatMoney(DeudasView.montoSugeridoMiembro(r.miembro, r.deuda), r.deuda.moneda)}</div>
            </div>
          </button>
        `).join('')}
        ${(pendientes.length === 0 && miembrosPendientes.length === 0) ? '<div class="empty-state">No tienes notificaciones pendientes.</div>' : ''}
      </div>
    `, {
      onMount: (root) => {
        const irADeuda = (deudaId) => {
          UI.closeModal();
          this.currentView = 'deudas';
          localStorage.setItem('finbot_last_view', 'deudas');
          DeudasView.detalleId = deudaId;
          this.activateView('deudas');
          this.renderCurrentView();
        };
        root.querySelectorAll('[data-ir-miembro]').forEach(el => {
          el.onclick = () => {
            irADeuda(el.dataset.irDeuda);
            DeudasView.openPagoMiembro(el.dataset.irMiembro);
          };
        });
        root.querySelectorAll('[data-ir-deuda]:not([data-ir-miembro])').forEach(el => {
          el.onclick = () => irADeuda(el.dataset.irDeuda);
        });
      }
    });
  },

  navigate(view) {
    this.currentView = view;
    localStorage.setItem('finbot_last_view', view);
    if (view === 'deudas' && typeof DeudasView !== 'undefined') DeudasView.detalleId = null;
    if (view === 'historial' && typeof HistorialView !== 'undefined') HistorialView.detalleYm = null;
    if (view === 'tarjetas') TarjetasView.detalleId = null;
    this.activateView(view);
    this.renderCurrentView();
  },

  activateView(view) {
    document.querySelectorAll('.nav-btn[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === view));
    document.getElementById('nav-more-btn').classList.toggle('active', this.moreViews.includes(view));
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === `view-${view}`));
    document.getElementById('view-title').textContent = this.views[view].title;
    window.scrollTo(0, 0);
  },

  openMore() {
    const icons = {
      prestamos: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 8l4 4-4 4M7 8l-4 4 4 4"/><path d="M3 12h18"/></svg>',
      deudas: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 2l4 4-4 4M3 11V9a4 4 0 014-4h14M7 22l-4-4 4-4M21 13v2a4 4 0 01-4 4H3"/></svg>',
      tarjetas: ICON_CARD,
      historial: ICON_CALENDAR,
      ajustes: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06A1.65 1.65 0 004.6 15a1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06A1.65 1.65 0 009 4.6a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06A1.65 1.65 0 0019.4 9c.13.31.2.65.2 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z"/></svg>'
    };
    UI.openModal('Más opciones', `
      <div class="more-menu">
        ${this.moreViews.map(v => `
          <button class="more-menu-item" data-view="${v}">
            <span class="more-menu-icon">${icons[v]}</span>
            <span>${this.views[v].title}</span>
          </button>
        `).join('')}
      </div>
    `, {
      onMount: (root) => {
        root.querySelectorAll('.more-menu-item').forEach(btn => {
          btn.addEventListener('click', () => {
            this.navigate(btn.dataset.view);
            UI.closeModal();
          });
        });
      }
    });
  },

  renderCurrentView() {
    this.views[this.currentView].renderer();
  }
};

// Tras cada cambio las vistas se redibujan entre sí; hacerlo con una oculta es trabajo
// perdido, porque navigate() la dibuja al entrar.
Object.entries({
  dashboard: DashboardView, cuentas: CuentasView, transacciones: TransaccionesView, metas: MetasView, prestamos: PrestamosView,
  deudas: DeudasView, tarjetas: TarjetasView, historial: HistorialView, ajustes: AjustesView
}).forEach(([nombre, vista]) => {
  const dibujar = vista.render;
  vista.render = function () { if (App.currentView === nombre) dibujar.call(this); };
});

document.addEventListener('DOMContentLoaded', () => {
  Auth.init(() => App.init());
});
