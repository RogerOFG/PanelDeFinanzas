const NotificacionesView = {
  // Pagos por atender, del más urgente al que menos. Las tarjetas aparecen desde que llega el extracto;
  // las deudas, desde los días de aviso que tenga cada una.
  pagos() {
    const deudas = Storage.get('deudas').filter(d => d.activa && !DeudasView.pagadoEsteCiclo(d)).map(d => {
      const fecha = DeudasView.vencimientoPendiente(d);
      const dias = daysUntil(fecha);
      return { clave: `deuda-${d.id}`, ruta: `/deudas/${d.id}`, nombre: d.nombre, monto: d.monto, moneda: d.moneda, fecha, dias, avisar: dias <= (d.recordatorioDias ?? 3) };
    }).filter(p => p.avisar);

    const tarjetas = TarjetasView.porPagar().map(t => {
      const { vence, corte, porPagar } = t.extracto;
      const dias = daysUntil(vence);
      // Sin día límite no se sabe cuándo vence: se avisa los primeros días después del corte.
      return { clave: `tarjeta-${t.id}`, ruta: `/tarjetas/${t.id}`, nombre: t.nombre, monto: porPagar, moneda: t.moneda, fecha: vence, corte, dias, avisar: dias === null ? daysUntil(corte) >= -3 : dias <= 3 };
    });

    return [...deudas, ...tarjetas].sort((a, b) => (a.dias ?? 99) - (b.dias ?? 99));
  },

  estado(p) {
    return p.dias === null ? `extracto del ${formatDateCorta(p.corte)} por pagar` : cuandoVence(p.dias);
  },

  actualizarPunto() {
    document.getElementById('notif-dot').hidden = !this.pagos().length && !DeudasView.miembrosPendientes().length;
  },

  lista(el) {
    const pagos = this.pagos();
    const miembros = DeudasView.miembrosPendientes();
    if (!pagos.length && !miembros.length) {
      el.innerHTML = '<div class="empty-state card">No tienes notificaciones pendientes.</div>';
      return;
    }
    const fila = ({ ruta, urgente, icono, titulo, sub }) => `
      <a class="notif-item" href="#${ruta}">
        <span class="notif-icon ${urgente ? 'danger' : 'warn'}">${icono}</span>
        <div style="flex:1;min-width:0;">
          <div class="notif-title">${titulo}</div>
          <div class="notif-sub">${sub}</div>
        </div>
        <span class="fila-chevron">${ICON_CHEVRON}</span>
      </a>`;

    el.innerHTML = `
      ${pagos.length ? `
        <p class="card-title">Pagos</p>
        <div class="card more-menu seccion">${pagos.map(p => fila({
          ruta: p.ruta, urgente: p.dias !== null && p.dias <= 0, icono: ICON_BELL,
          titulo: `${escapeHtml(p.nombre)} — ${this.estado(p)}`,
          sub: `${formatMoney(p.monto, p.moneda)}${p.fecha ? ` · ${formatDate(p.fecha)}` : ''}`
        })).join('')}</div>` : ''}
      ${miembros.length ? `
        <p class="card-title">Miembros que no han pagado</p>
        <div class="card more-menu">${miembros.map(({ miembro, deuda, vencido }) => {
          const { label, meses = '' } = DeudasView.estadoMiembro(miembro, deuda);
          return fila({
            ruta: `/deudas/${deuda.id}/miembros/${miembro.id}`, urgente: vencido, icono: ICON_ACCOUNT_TIPO.terceros,
            titulo: `${escapeHtml(miembro.nombre)}${vencido ? ' — atrasado' : ''}`,
            sub: `${escapeHtml(deuda.nombre)} · ${DeudasView.debeMiembro(miembro, deuda) > 0 ? label + meses : `cuota de ${formatMoney(miembro.montoMensual, deuda.moneda)} por cobrar`}`
          });
        }).join('')}</div>` : ''}
    `;
  },

  // Al abrir la app. Lo atrasado y los miembros quedan solo en la campana, sin mensaje deslizante.
  avisar({ soloSistema } = {}) {
    this.pagos().filter(p => p.avisar).forEach(p => {
      const texto = `${p.nombre}: ${this.estado(p)} — ${formatMoney(p.monto, p.moneda)}`;
      const atrasado = p.dias !== null && p.dias < 0;
      if (!atrasado && !soloSistema) UI.toast(texto, p.dias === 0 ? 'danger' : 'warn');
      this.notificar(p.clave, atrasado ? 'Pago atrasado' : 'Pago próximo', texto);
    });
    // Un solo aviso con todos los miembros atrasados, para no llenar la pantalla del celular.
    const atrasados = DeudasView.miembrosPendientes().filter(r => r.vencido).map(r => `${r.miembro.nombre} (${r.deuda.nombre})`);
    if (atrasados.length) this.notificar('miembros', 'Miembros con pago atrasado', atrasados.join(', '));
  },

  // Los navegadores piden que el permiso se solicite desde un toque del usuario (ver Ajustes).
  async activar() {
    if (await Notification.requestPermission() === 'granted') this.avisar({ soloSistema: true });
  },

  // `clave` identifica el aviso: se muestra como máximo una vez al día, no cada vez que se abre la app.
  notificar(clave, title, body) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const enviados = JSON.parse(localStorage.getItem('finbot_avisos') || '{}');
    if (enviados[clave] === todayISO()) return;
    localStorage.setItem('finbot_avisos', JSON.stringify({ ...enviados, [clave]: todayISO() }));
    const opciones = { body, icon: '/assets/icon-192.png', tag: clave };
    // Chrome en Android no permite `new Notification()`: solo a través del service worker.
    Promise.resolve(navigator.serviceWorker?.getRegistration())
      .then(reg => reg ? reg.showNotification(title, opciones) : new Notification(title, opciones))
      .catch(() => {});
  }
};
