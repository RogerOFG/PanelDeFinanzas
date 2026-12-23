const DashboardView = {
  resumen(el) {
    const cuentas = Storage.get('cuentas');
    const enCuentas = cuentas.reduce((s, c) => s + toBaseCurrency(c.saldo, c.moneda), 0);
    // Lo aportado a una meta ya salió de su cuenta, pero sigue siendo dinero propio.
    const enMetas = Storage.get('metas').reduce((s, m) => s + toBaseCurrency(m.montoApartado, m.moneda), 0);

    const mesActual = todayISO().slice(0, 7);
    const mes = HistorialView.agruparPorMes().find(m => m.ym === mesActual) || { ingresos: 0, gastos: 0 };
    const balance = mes.ingresos - mes.gastos;

    const prestamos = Storage.get('prestamos').filter(p => !p.completado);
    const pendiente = (tipo) => prestamos.filter(p => p.tipo === tipo).reduce((s, p) => s + toBaseCurrency(p.monto - p.montoPagado, p.moneda), 0);

    const nombre = (Auth.currentUser?.name || '').split(' ')[0];
    const fecha = new Date().toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' });

    el.innerHTML = `
      <div class="dashboard-greeting">
        <div class="dashboard-greeting-hello">${nombre ? `Hola, ${escapeHtml(nombre)}` : 'Hola'}</div>
        <div class="dashboard-greeting-date">${mayuscula(fecha)}</div>
      </div>
      <div class="hero-card">
        <div class="hero-glow"></div>
        <div class="hero-label">Patrimonio total</div>
        <div class="hero-value">${contador(enCuentas + enMetas)}</div>
        ${enMetas > 0 ? `<div class="hero-nota">Incluye ${formatMoney(enMetas, 'COP')} apartados en metas</div>` : ''}
        <a class="hero-trend ${balance >= 0 ? 'pos' : 'neg'}" href="#/historial/${mesActual}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="${balance >= 0 ? 'M18 15l-6-6-6 6' : 'M6 9l6 6 6-6'}"/></svg>
          ${balance >= 0 ? '+' : '-'}${contador(Math.abs(balance))} este mes
        </a>
        <div class="quick-actions">
          <button class="quick-action send" data-nuevo="gasto">${ICON_TIPO.gasto}Gasto</button>
          <button class="quick-action add" data-nuevo="ingreso">${ICON_TIPO.ingreso}Ingreso</button>
          <a class="quick-action history" href="#/historial">${ICON_NOTE}Historial</a>
        </div>
      </div>

      <div class="mini-stats">
        <div class="mini-stat">
          <div class="mini-stat-label">Ingresos del mes</div>
          <div class="mini-stat-value pos">${contador(mes.ingresos)}</div>
        </div>
        <div class="mini-stat">
          <div class="mini-stat-label">Gastos del mes</div>
          <div class="mini-stat-value neg">${contador(mes.gastos)}</div>
        </div>
      </div>

      <div class="section-header">
        <span class="section-title">Cuentas</span>
        <a class="link-btn" href="#/cuentas">Ver todas</a>
      </div>
      <div class="accounts-scroll">${cuentas.slice(0, 8).map(c => `
        <a class="account-mini" href="#/cuentas/${c.id}">
          ${CuentasView.icono(c)}
          <div class="account-mini-name">${escapeHtml(c.nombre)}</div>
          <div class="account-mini-currency">${c.moneda}</div>
          <div class="account-mini-balance">${contador(c.saldo, c.moneda)}</div>
        </a>`).join('') || '<div class="empty-state card" style="width:100%;">Aún no tienes cuentas registradas.</div>'}</div>

      <div class="section-header">
        <span class="section-title">Movimientos recientes</span>
        <a class="link-btn" href="#/transacciones">Ver todos</a>
      </div>
      <div class="tx-list seccion">${TransaccionesView.recientes().slice(0, 4).map(t => UI.filaTx(t)).join('') || '<div class="empty-state">Sin movimientos aún.</div>'}</div>

      <div class="section-header">
        <span class="section-title">Próximos pagos</span>
        <a class="link-btn" href="#/deudas">Ver todas</a>
      </div>
      <div class="tx-list seccion">${this.proximosPagos().map(p => `
        <a class="tx-item" href="#${p.ruta}">
          <div class="tx-icon" style="background:color-mix(in srgb, ${p.color} 16%, transparent);color:${p.color};">${p.icono}</div>
          <div class="tx-body">
            <div class="tx-title">${escapeHtml(p.nombre)}</div>
            <div class="tx-sub">${p.sub}</div>
          </div>
          <div style="text-align:right;flex-shrink:0;">
            <div class="tx-amount">${formatMoney(p.monto, p.moneda)}</div>
            <span class="pill ${p.dias < 0 ? 'neg' : p.dias <= 3 ? 'warn' : 'tipo'}" style="margin-top:4px;">${p.estado}</span>
          </div>
        </a>`).join('') || '<div class="empty-state">Sin pagos programados.</div>'}</div>

      <div class="mini-stats" style="margin-bottom:0;">
        <a class="mini-stat" href="#/prestamos">
          <div class="mini-stat-label">Me deben</div>
          <div class="mini-stat-value" style="color:var(--accent-2);">${contador(pendiente('dado'))}</div>
        </a>
        <a class="mini-stat" href="#/prestamos">
          <div class="mini-stat-label">Debo</div>
          <div class="mini-stat-value neg">${contador(pendiente('recibido'))}</div>
        </a>
      </div>
    `;

    el.querySelectorAll('[data-nuevo]').forEach(b => { b.onclick = () => TransaccionesView.openForm(null, { tipo: b.dataset.nuevo }); });
  },

  // Los cuatro pagos que vencen primero, entre deudas, suscripciones y tarjetas.
  proximosPagos() {
    const deudas = Storage.get('deudas').filter(d => d.activa && !DeudasView.saldada(d)).map(d => {
      const { icon, color } = DeudasView.iconoDeuda(d);
      const fecha = DeudasView.vencimientoPendiente(d);
      return { ruta: `/deudas/${d.id}`, nombre: d.nombre, monto: d.monto, moneda: d.moneda, icono: icon, color, fecha, sub: formatDateCorta(fecha) };
    });
    const tarjetas = TarjetasView.porPagar().map(t => {
      const { vence, corte, porPagar } = t.extracto;
      return { ruta: `/tarjetas/${t.id}`, nombre: t.nombre, monto: porPagar, moneda: t.moneda, icono: ICON_CARD, color: 'var(--accent-2)', fecha: vence || corte, sub: `Extracto del ${formatDateCorta(corte)}`, sinFecha: !vence };
    });
    return [...deudas, ...tarjetas].sort((a, b) => a.fecha.localeCompare(b.fecha)).slice(0, 4).map(p => {
      const dias = p.sinFecha ? 0 : daysUntil(p.fecha);
      return { ...p, dias, estado: p.sinFecha ? 'Por pagar' : dias < 0 ? mayuscula(cuandoVence(dias)) : dias === 0 ? 'Hoy' : dias === 1 ? 'Mañana' : `En ${dias} días` };
    });
  }
};
