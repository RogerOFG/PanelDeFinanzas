const DeudasView = {
  filtro: 'todos',

  iconoDeuda(d) {
    if (d.tipo === 'deuda') return { icon: ICON_DEUDA, color: 'var(--danger)' };
    return CATEGORIAS_SUSCRIPCION[d.categoria] || CATEGORIAS_SUSCRIPCION.otros;
  },

  // ---- Vencimientos ----

  // Vencimiento más reciente que ya ocurrió (hoy incluido), se haya pagado o no.
  ultimoVencimiento(diaPago) {
    const hoy = new Date();
    const esteMes = dateToISOLocal(fechaDiaMes(hoy.getFullYear(), hoy.getMonth(), diaPago));
    return esteMes <= todayISO() ? esteMes : dateToISOLocal(fechaDiaMes(hoy.getFullYear(), hoy.getMonth() - 1, diaPago));
  },

  // Vencimiento que viene (hoy incluido), se haya pagado o no.
  proximoPago(diaPago) {
    const hoy = new Date();
    const esteMes = dateToISOLocal(fechaDiaMes(hoy.getFullYear(), hoy.getMonth(), diaPago));
    return esteMes >= todayISO() ? esteMes : dateToISOLocal(fechaDiaMes(hoy.getFullYear(), hoy.getMonth() + 1, diaPago));
  },

  // Asigna cada pago (en orden) al vencimiento más reciente <= su fecha si aún no está
  // cubierto (pago a tiempo o tarde); si ya lo está, es un adelanto del siguiente
  // vencimiento sin cubrir. Avanza por (año, mes) lógicos para no saltar meses cortos.
  // Con `cuota` > 0, un pago de varias cuotas (ej. octubre y noviembre juntos) cubre
  // tantos vencimientos consecutivos como alcance su monto.
  vencimientosCubiertos(pagos, diaPago, cuota) {
    const cubiertos = new Set();
    const venc = (i) => dateToISOLocal(fechaDiaMes(Math.floor(i / 12), i % 12, diaPago));
    pagos.filter(p => p.fecha).sort((a, b) => a.fecha.localeCompare(b.fecha)).forEach(p => {
      const f = new Date(p.fecha + 'T00:00:00');
      let idx = f.getFullYear() * 12 + f.getMonth();
      if (venc(idx) > p.fecha) idx--;
      // Primer pago del historial, a 10 días o menos del próximo vencimiento: es un adelanto de ese
      // (vence el 28 y se paga el 25), no un pago atrasado del mes anterior a llevar el registro.
      if (!cubiertos.size && Math.round((new Date(venc(idx + 1) + 'T00:00:00') - f) / 86400000) <= 10) idx++;
      // Solo meses completos (15k con cuota de 10k = 1 mes); 1% de tolerancia por redondeos.
      const veces = cuota > 0 ? Math.max(1, Math.floor(p.monto / cuota + 0.01)) : 1;
      for (let n = 0; n < veces; n++) {
        while (cubiertos.has(venc(idx))) idx++;
        cubiertos.add(venc(idx));
      }
    });
    return cubiertos;
  },

  // El próximo vencimiento que todavía no tiene pago.
  proximoSinCubrir(cubiertos, diaPago) {
    let fecha = this.proximoPago(diaPago);
    while (cubiertos.has(fecha)) {
      const f = new Date(fecha + 'T00:00:00');
      fecha = dateToISOLocal(fechaDiaMes(f.getFullYear(), f.getMonth() + 1, diaPago));
    }
    return fecha;
  },

  // Pagado si está cubierto el vencimiento que acaba de pasar (o ya se adelantó el que viene),
  // hasta que falten los días de aviso para el siguiente: ahí vuelve a estar por pagar.
  cicloCubierto(pagos, deuda, cuota) {
    const cubiertos = this.vencimientosCubiertos(pagos, deuda.diaPago, cuota);
    if (!cubiertos.has(this.ultimoVencimiento(deuda.diaPago)) && !cubiertos.has(this.proximoPago(deuda.diaPago))) return false;
    return daysUntil(this.proximoSinCubrir(cubiertos, deuda.diaPago)) > (deuda.recordatorioDias ?? 3);
  },

  // ---- Deudas y suscripciones ----

  // Con monto variable cada pago cubre un mes, sea de cuánto sea.
  cuotaDeuda(deuda) {
    return deuda.tipoPago === 'variable' ? 0 : Number(deuda.monto) || 0;
  },

  cubiertosDeuda(deuda) {
    return this.vencimientosCubiertos(deuda.historialPagos, deuda.diaPago, this.cuotaDeuda(deuda));
  },

  // Deuda con un total que ya se pagó completo: no vuelve a vencer ni suma al mes.
  saldada(d) {
    return d.tipo === 'deuda' && d.montoTotal > 0 && d.montoPagado >= d.montoTotal;
  },

  pagadoEsteCiclo(deuda) {
    return this.saldada(deuda) || this.cicloCubierto(deuda.historialPagos, deuda, this.cuotaDeuda(deuda));
  },

  estaAtrasado(d) {
    if (!d.activa || this.pagadoEsteCiclo(d)) return false;
    const ultimo = this.ultimoVencimiento(d.diaPago);
    // Un vencimiento anterior a la creación de la deuda no cuenta como atraso.
    if (d.creadoEn && ultimo < d.creadoEn) return false;
    return ultimo < todayISO() && !this.cubiertosDeuda(d).has(ultimo);
  },

  // Fecha que hay que atender: el vencimiento atrasado o, si está al día, el próximo sin pagar.
  vencimientoPendiente(d) {
    return this.estaAtrasado(d) ? this.ultimoVencimiento(d.diaPago) : this.proximoSinCubrir(this.cubiertosDeuda(d), d.diaPago);
  },

  estadoDeuda(d) {
    if (!d.activa) return { label: 'Inactiva', cls: 'tipo' };
    if (this.saldada(d)) return { label: 'Saldada', cls: 'pos' };
    if (this.pagadoEsteCiclo(d)) return { label: 'Pagado', cls: 'pos' };
    const dias = daysUntil(this.vencimientoPendiente(d));
    if (dias > (d.recordatorioDias ?? 3)) return { label: 'Al día', cls: 'tipo' };
    return { label: mayuscula(cuandoVence(dias)), cls: dias < 0 ? 'neg' : 'warn' };
  },

  // ---- Miembros ----

  miembrosDe(deudaId) {
    return Storage.get('miembros').filter(m => String(m.deudaId) === String(deudaId));
  },

  totalPagadoMiembro(miembro) {
    return miembro.pagos.reduce((s, p) => s + p.monto, 0);
  },

  // Cuántos vencimientos (creadoEn <= d <= hoy) han ocurrido desde que se agregó el
  // miembro — para acumular la deuda en vez de "olvidarla" cada mes.
  ciclosTranscurridosMiembro(miembro, deuda) {
    if (!miembro.creadoEn) return 1;
    const c = new Date(miembro.creadoEn + 'T00:00:00');
    let idx = c.getFullYear() * 12 + c.getMonth();
    const venc = (i) => dateToISOLocal(fechaDiaMes(Math.floor(i / 12), i % 12, deuda.diaPago));
    if (venc(idx) < miembro.creadoEn) idx++;
    let count = 0;
    while (venc(idx) <= todayISO()) { count++; idx++; }
    return count;
  },

  // Lo que debe de los meses que ya vencieron; negativo si pagó por adelantado.
  debeMiembro(miembro, deuda) {
    return Math.round((this.ciclosTranscurridosMiembro(miembro, deuda) * miembro.montoMensual - this.totalPagadoMiembro(miembro)) * 100) / 100;
  },

  // Pagado solo si cubrió el ciclo y no arrastra saldo pendiente de meses anteriores.
  pagadoEsteCicloMiembro(miembro, deuda) {
    return this.debeMiembro(miembro, deuda) <= 0 && this.cicloCubierto(miembro.pagos, deuda, miembro.montoMensual);
  },

  // Lo que debe hoy un miembro (deuda acumulada) o, si está al día, una cuota.
  montoSugeridoMiembro(miembro, deuda) {
    return Math.max(0, this.debeMiembro(miembro, deuda)) || miembro.montoMensual;
  },

  // Si solo debe la cuota que vence hoy, todavía no está atrasado.
  atrasadoMiembro(miembro, deuda) {
    const debe = this.debeMiembro(miembro, deuda);
    return debe > miembro.montoMensual || (debe > 0 && this.ultimoVencimiento(deuda.diaPago) < todayISO());
  },

  estadoMiembro(miembro, deuda) {
    if (!miembro.activo) return { label: 'Inactivo', cls: 'tipo' };
    const debe = this.debeMiembro(miembro, deuda);
    if (debe > 0) {
      const meses = Math.ceil(debe / miembro.montoMensual - 0.01);
      return { label: `Debe ${formatMoney(debe, deuda.moneda)}`, meses: meses > 1 ? ` · ${meses} meses` : '', cls: this.atrasadoMiembro(miembro, deuda) ? 'neg' : 'warn' };
    }
    return this.pagadoEsteCicloMiembro(miembro, deuda) ? { label: 'Al día', cls: 'pos' } : { label: 'Pendiente', cls: 'warn' };
  },

  // Miembros por cobrar: cuando la deuda está por vencer o vencida, y también si ya la pagaste tú.
  miembrosPendientes() {
    return Storage.get('deudas').filter(d => d.activa).flatMap(d => {
      if (!this.pagadoEsteCiclo(d) && daysUntil(this.vencimientoPendiente(d)) > (d.recordatorioDias ?? 3)) return [];
      return this.miembrosDe(d.id).filter(m => m.activo && !this.pagadoEsteCicloMiembro(m, d)).map(m => ({ miembro: m, deuda: d, vencido: this.atrasadoMiembro(m, d) }));
    });
  },

  // ---- Páginas ----

  etiquetaCategoria(d) {
    const { color } = this.iconoDeuda(d);
    return `<span class="pill" style="background:color-mix(in srgb, ${color} 16%, transparent);color:${color};">${d.tipo === 'deuda' ? 'Deuda' : (CATEGORIAS_SUSCRIPCION[d.categoria] || CATEGORIAS_SUSCRIPCION.otros).label}</span>`;
  },

  progreso(d) {
    if (!(d.montoTotal > 0)) return '';
    return `
      <div class="progress-bar"><div style="width:${Math.min(100, Math.floor((d.montoPagado / d.montoTotal) * 100))}%;"></div></div>
      <div class="debt-item-progress-row">
        <span>Pagado: <strong style="color:var(--accent);">${formatMoney(d.montoPagado, d.moneda)}</strong></span>
        <span>Pendiente: <strong style="color:var(--danger);">${formatMoney(Math.max(0, d.montoTotal - d.montoPagado), d.moneda)}</strong></span>
      </div>`;
  },

  lista(el) {
    const todas = Storage.get('deudas').slice().sort((a, b) => (b.activa - a.activa) || a.diaPago - b.diaPago);
    if (!todas.length) {
      el.innerHTML = `
        <div class="empty-state card">
          <p>No tienes deudas o suscripciones registradas.</p>
          <button class="btn" data-agregar="suscripcion">+ Agregar</button>
        </div>`;
      el.querySelector('[data-agregar]').onclick = () => this.openForm(null, 'suscripcion');
      return;
    }

    const visibles = todas.filter(d => this.filtro === 'todos' || d.tipo === this.filtro);
    const activas = visibles.filter(d => d.activa && !this.saldada(d));
    const fila = (d) => {
      const { icon, color } = this.iconoDeuda(d);
      const estado = this.estadoDeuda(d);
      const miembros = this.miembrosDe(d.id).filter(m => m.activo);
      const porPagar = d.tipo === 'deuda' && d.activa && !this.pagadoEsteCiclo(d);
      return `
        <div class="debt-item">
          <a class="debt-item-top" href="#/deudas/${d.id}">
            <div class="debt-icon" style="background:color-mix(in srgb, ${color} 16%, transparent);color:${color};">${icon}</div>
            <div class="debt-item-body">
              <div class="debt-item-name">${escapeHtml(d.nombre)} ${d.tipo === 'suscripcion' ? this.etiquetaCategoria(d) : ''}</div>
              <div class="debt-item-sub">Día ${d.diaPago} de cada mes</div>
              ${miembros.length ? `<div class="debt-item-sub">${ICON_USERS}${miembros.filter(m => this.pagadoEsteCicloMiembro(m, d)).length} de ${miembros.length} pagaron</div>` : ''}
            </div>
            <div class="debt-item-right">
              <div class="debt-item-amount">${formatMoney(d.monto, d.moneda)}<span class="text-dim" style="font-size:10.5px;font-weight:400;">/mes</span></div>
              <span class="pill ${estado.cls}" style="margin-top:6px;">${estado.label}</span>
            </div>
            <span class="fila-chevron">${ICON_CHEVRON}</span>
          </a>
          ${this.progreso(d)}
          ${porPagar ? `<button class="btn small" data-pagar="${d.id}">Pagar ahora</button>` : ''}
        </div>`;
    };
    const seccion = (tipo, titulo, vacio) => {
      if (this.filtro !== 'todos' && this.filtro !== tipo) return '';
      return `
        <div class="section-header">
          <span class="section-title">${titulo}</span>
          <button class="link-btn" data-agregar="${tipo}">+ Agregar</button>
        </div>
        <div class="debt-list">${visibles.filter(d => d.tipo === tipo).map(fila).join('') || `<div class="empty-state card">${vacio}</div>`}</div>`;
    };

    el.innerHTML = `
      <div class="hero-card-debt">
        <div class="hero-card-left">
          <div class="hero-label">${{ suscripcion: 'Total mensual en suscripciones', deuda: 'Total mensual en deudas' }[this.filtro] || 'Total mensual (activas)'}</div>
          <div class="hero-value">${contador(activas.reduce((s, d) => s + toBaseCurrency(d.monto, d.moneda), 0))}</div>
          <div class="hero-sub">${plural(activas.length, 'activa', 'activas')} este mes</div>
        </div>
        <div class="hero-icon-badge">${ICON_WALLET}</div>
      </div>

      <div class="chip-tabs">
        ${[['todos', 'Todas'], ['suscripcion', 'Suscripciones'], ['deuda', 'Deudas']].map(([valor, texto]) => `<button class="chip-tab ${this.filtro === valor ? 'active' : ''}" data-filtro="${valor}">${texto}</button>`).join('')}
      </div>
      ${seccion('suscripcion', 'Suscripciones', 'Sin suscripciones.')}
      ${seccion('deuda', 'Deudas', 'Sin deudas.')}
    `;

    el.querySelectorAll('[data-filtro]').forEach(b => { b.onclick = () => { this.filtro = b.dataset.filtro; App.redibujar(); }; });
    el.querySelectorAll('[data-agregar]').forEach(b => { b.onclick = () => this.openForm(null, b.dataset.agregar); });
    el.querySelectorAll('[data-pagar]').forEach(b => { b.onclick = () => this.openPago(Storage.find('deudas', b.dataset.pagar)); });
  },

  detalle(el, id) {
    const d = Storage.find('deudas', id);
    if (!d) return false;
    const { icon, color } = this.iconoDeuda(d);
    const estado = this.estadoDeuda(d);
    const pagada = this.pagadoEsteCiclo(d);
    const miembros = this.miembrosDe(d.id);
    const vence = this.vencimientoPendiente(d);

    el.innerHTML = `
      <div class="detail-header-card">
        <div class="detail-header-icon" style="background:color-mix(in srgb, ${color} 16%, transparent);color:${color};">${icon}</div>
        <div style="flex:1;min-width:0;">
          <div class="detail-header-name">${escapeHtml(d.nombre)}</div>
          <div class="detail-header-price">${formatMoney(d.monto, d.moneda)}<span class="text-dim" style="font-size:12px;font-weight:400;">/mes</span></div>
          <div>${this.etiquetaCategoria(d)} <span class="pill ${estado.cls}">${estado.label}</span></div>
        </div>
        <button class="icon-btn" data-editar aria-label="Editar">${ICON_EDIT}</button>
      </div>

      ${d.activa && !this.saldada(d) ? `<button class="btn ancho seccion ${pagada ? 'secondary' : ''}" data-pagar>${pagada ? 'Registrar otro pago' : 'Marcar como pagado'}</button>` : ''}

      ${d.montoTotal > 0 ? `<div class="card seccion"><p class="card-title">Progreso de pago</p>${this.progreso(d)}</div>` : ''}

      <div class="card seccion">
        ${UI.dato(ICON_CALENDAR, 'Día de pago', `${d.diaPago} de cada mes`)}
        ${d.activa && !this.saldada(d) ? UI.dato(ICON_BELL, vence < todayISO() ? 'Venció' : 'Próximo pago', formatDate(vence)) : ''}
        ${UI.dato(ICON_CLOCK, 'Último pago', formatDate(d.historialPagos.at(-1)?.fecha))}
      </div>

      ${d.tipo === 'suscripcion' ? `
        <div class="card seccion">
          <div class="section-header" style="margin-bottom:6px;">
            <span class="section-title">Miembros</span>
            <a class="link-btn" href="#/deudas/${d.id}/miembros">${miembros.length ? 'Gestionar' : 'Agregar'} ${ICON_CHEVRON}</a>
          </div>
          ${miembros.map((m, i) => this.filaMiembro(m, d, i)).join('') || '<div class="empty-state">Aún no has agregado miembros.</div>'}
        </div>` : ''}

      <div class="card seccion">
        <div class="section-header" style="margin-bottom:6px;">
          <span class="section-title">Pagos</span>
          ${d.historialPagos.length > 3 ? `<a class="link-btn" href="#/deudas/${d.id}/pagos">Ver los ${d.historialPagos.length} ${ICON_CHEVRON}</a>` : ''}
        </div>
        ${UI.filasPagos(d.historialPagos.slice(-3), d.moneda)}
      </div>
      ${UI.notas(d.notas)}

      <button class="btn secondary ancho" data-borrar>${ICON_TRASH} Eliminar</button>
    `;

    UI.conectarPagos(el, '/deudas/pagos');
    el.querySelector('[data-editar]').onclick = () => this.openForm(d.id);
    const pagar = el.querySelector('[data-pagar]');
    if (pagar) pagar.onclick = () => this.openPago(d);
    el.querySelector('[data-borrar]').onclick = () => UI.confirmAction(
      `¿Eliminar "${d.nombre}"? Se borra su historial de pagos${miembros.length ? ' y sus miembros' : ''}. Los movimientos ya registrados se conservan. Si solo quieres pausarla, edítala y desmarca "Activa".`,
      async () => {
        await Storage.enviar('DELETE', `/deudas/${d.id}`);
        return { aviso: 'Eliminada', volver: true };
      });
    return d.tipo === 'deuda' ? 'Deuda' : 'Suscripción';
  },

  pagos(el, id) {
    const d = Storage.find('deudas', id);
    if (!d) return false;
    el.innerHTML = `
      <p class="text-dim mt-0">${escapeHtml(d.nombre)} — ${plural(d.historialPagos.length, 'pago', 'pagos')}</p>
      <div class="card">${UI.filasPagos(d.historialPagos, d.moneda)}</div>
    `;
    UI.conectarPagos(el, '/deudas/pagos');
  },

  filaMiembro(m, d, i) {
    const estado = this.estadoMiembro(m, d);
    return `
      <a class="member-row" href="#/deudas/${d.id}/miembros/${m.id}">
        <div class="member-avatar" style="background:${['var(--accent)', 'var(--accent-2)', 'var(--warning)', 'var(--danger)'][i % 4]};">${escapeHtml(m.nombre.trim().split(/\s+/).slice(0, 2).map(p => p[0]).join('').toUpperCase())}</div>
        <div class="member-body">
          <div class="member-name">${escapeHtml(m.nombre)}</div>
          <div class="member-role">Cuota ${formatMoney(m.montoMensual, d.moneda)}${estado.meses || ''}</div>
        </div>
        <span class="pill ${estado.cls}">${estado.label}</span>
        <span class="fila-chevron">${ICON_CHEVRON}</span>
      </a>`;
  },

  miembros(el, id) {
    const d = Storage.find('deudas', id);
    if (!d) return false;
    const miembros = this.miembrosDe(d.id);
    const hayActivos = miembros.some(m => m.activo);

    el.innerHTML = `
      <div class="section-header">
        <div class="text-dim">${escapeHtml(d.nombre)}</div>
        <button class="btn" data-nuevo>+ Agregar miembro</button>
      </div>
      <div class="card seccion">${miembros.map((m, i) => `
        <div class="fila-elegible">
          ${hayActivos ? `<input type="checkbox" value="${m.id}" aria-label="Seleccionar a ${escapeHtml(m.nombre)}" ${!m.activo ? 'disabled' : this.pagadoEsteCicloMiembro(m, d) ? '' : 'checked'}>` : ''}
          ${this.filaMiembro(m, d, i)}
        </div>`).join('') || '<div class="empty-state">Aún no has agregado miembros.</div>'}</div>
      ${hayActivos ? '<button class="btn ancho" data-pagar></button>' : ''}
    `;

    el.querySelector('[data-nuevo]').onclick = () => this.openMiembroForm(d);
    if (!hayActivos) return;
    const pagar = el.querySelector('[data-pagar]');
    const elegidos = () => [...el.querySelectorAll('.fila-elegible input:checked')].map(c => c.value);
    const contar = () => {
      const n = elegidos().length;
      pagar.disabled = !n;
      pagar.textContent = n ? `Marcar ${n} como ${n === 1 ? 'pagado' : 'pagados'}` : 'Selecciona quiénes pagaron';
    };
    el.querySelectorAll('.fila-elegible input').forEach(c => { c.onchange = contar; });
    pagar.onclick = () => this.openPagoMasivo(d.id, { marcados: elegidos() });
    contar();
  },

  miembro(el, id, miembroId) {
    const d = Storage.find('deudas', id);
    const m = d && this.miembrosDe(d.id).find(x => String(x.id) === miembroId);
    if (!m) return false;
    const estado = this.estadoMiembro(m, d);
    const debe = this.debeMiembro(m, d);

    el.innerHTML = `
      <div class="detail-header-card">
        <div style="flex:1;min-width:0;">
          <div class="detail-header-name">${escapeHtml(m.nombre)}</div>
          <div class="detail-header-price">${formatMoney(m.montoMensual, d.moneda)}<span class="text-dim" style="font-size:12px;font-weight:400;">/mes</span></div>
          <span class="pill ${estado.cls}">${estado.label}${estado.meses || ''}</span>
        </div>
        <button class="icon-btn" data-editar aria-label="Editar miembro">${ICON_EDIT}</button>
      </div>

      ${m.activo ? `<button class="btn ancho seccion ${this.pagadoEsteCicloMiembro(m, d) ? 'secondary' : ''}" data-pagar>${this.pagadoEsteCicloMiembro(m, d) ? 'Registrar otro pago' : 'Marcar que pagó'}</button>` : ''}

      <div class="card seccion">
        ${UI.dato(ICON_USERS, 'Suscripción', `<a class="enlace" href="#/deudas/${d.id}">${escapeHtml(d.nombre)}</a>`)}
        ${UI.dato(ICON_CALENDAR, 'Día de pago', `${d.diaPago} de cada mes`)}
        ${UI.dato(ICON_STATUS, 'Ha pagado en total', formatMoney(this.totalPagadoMiembro(m), d.moneda))}
        ${debe < 0 ? UI.dato(ICON_TREND_UP, 'Pagado por adelantado', formatMoney(-debe, d.moneda)) : ''}
      </div>

      <div class="card seccion">
        <p class="card-title">Pagos</p>
        ${UI.filasPagos(m.pagos, d.moneda)}
      </div>

      <button class="btn secondary ancho" data-borrar>${ICON_TRASH} Eliminar miembro</button>
    `;

    UI.conectarPagos(el, '/miembros/pagos');
    el.querySelector('[data-editar]').onclick = () => this.openMiembroForm(d, m);
    const pagar = el.querySelector('[data-pagar]');
    if (pagar) pagar.onclick = () => this.openPagoMiembro(m, d);
    el.querySelector('[data-borrar]').onclick = () => UI.confirmAction(
      `¿Eliminar a ${m.nombre}? Se borra su registro de pagos. Los movimientos ya creados se conservan.`,
      async () => {
        await Storage.enviar('DELETE', `/miembros/${m.id}`);
        return { aviso: 'Miembro eliminado', volver: true };
      });
  },

  // ---- Formularios ----

  openPago(d) {
    UI.formulario(`Pago de ${escapeHtml(d.nombre)}`, `
      <div class="form-row">
        <label>${d.tipoPago === 'variable' ? '¿Cuánto pagaste este mes?' : 'Monto'}</label>
        ${UI.moneyInputHTML('monto', d.monto, { moneda: d.moneda, required: true })}
      </div>
      <div data-cuenta></div>
      <div class="form-row">
        <label>Fecha</label>
        <input type="date" name="fecha" value="${todayISO()}">
      </div>
    `, {
      boton: 'Registrar',
      alMontar: (form) => UI.bloqueCuenta(form.querySelector('[data-cuenta]'), { moneda: d.moneda, pregunta: '¿De qué cuenta salió el pago?' }),
      guardar: async (fd, form) => {
        const pago = { monto: parseFloat(fd.get('monto')), ...UI.leerCuenta(form) };
        await Storage.enviar('POST', `/deudas/${d.id}/pago`, pago);
        const actual = Storage.find('deudas', d.id);
        const porCobrar = this.miembrosDe(d.id).some(m => m.activo && !this.pagadoEsteCicloMiembro(m, actual));
        return { aviso: `Pago de "${d.nombre}" registrado`, luego: porCobrar && (() => this.openPagoMasivo(d.id, { fecha: pago.fecha })) };
      }
    });
  },

  // Registra el pago de varios miembros de una vez. `marcados`: ids elegidos al abrir (por defecto, los pendientes).
  openPagoMasivo(deudaId, { marcados, fecha = todayISO() } = {}) {
    const d = Storage.find('deudas', deudaId);
    const miembros = this.miembrosDe(d.id).filter(m => m.activo);

    UI.formulario('Pagos de miembros', `
      <p class="text-dim mt-0">${escapeHtml(d.nombre)}: marca quiénes te pagaron. Puedes ajustar el monto de cada uno.</p>
      ${miembros.map(m => {
        const alDia = this.pagadoEsteCicloMiembro(m, d);
        return `
          <div class="form-row fila-miembro">
            <input type="checkbox" name="sel" value="${m.id}" id="sel-${m.id}" ${(marcados ? marcados.includes(String(m.id)) : !alDia) ? 'checked' : ''}>
            <label for="sel-${m.id}">${escapeHtml(m.nombre)}${alDia ? ' <span class="pill pos">al día</span>' : ''}</label>
            ${UI.moneyInputHTML(`monto_${m.id}`, this.montoSugeridoMiembro(m, d), { moneda: d.moneda, chips: [], etiqueta: `Monto de ${m.nombre}` })}
          </div>`;
      }).join('')}
      <div data-cuenta></div>
      <div class="form-row">
        <label>Fecha</label>
        <input type="date" name="fecha" value="${fecha}">
      </div>
      <p class="nota" data-total></p>
    `, {
      boton: 'Registrar pagos',
      cancelar: 'No, cerrar',
      alMontar: (form) => {
        UI.bloqueCuenta(form.querySelector('[data-cuenta]'), { moneda: d.moneda, pregunta: '¿A qué cuenta llegaron los pagos?' });
        const total = () => {
          const pagos = this.leerPagos(form);
          const cuenta = Storage.find('cuentas', UI.leerCuenta(form).cuentaId);
          form.querySelector('[data-total]').textContent = pagos.length
            ? `${plural(pagos.length, 'pago', 'pagos')} por ${formatMoney(pagos.reduce((s, p) => s + p.monto, 0), d.moneda)}${cuenta ? `, que entran a ${cuenta.nombre}.` : ', solo como registro.'}`
            : 'No has marcado a nadie.';
          form.querySelector('[type=submit]').disabled = !pagos.length;
        };
        form.addEventListener('change', total);
        total();
      },
      guardar: async (fd, form) => {
        const pagos = this.leerPagos(form);
        const vacio = pagos.find(p => !(p.monto > 0));
        if (vacio) throw new Error(`Escribe cuánto pagó ${Storage.find('miembros', vacio.miembroId).nombre}`);
        await Storage.enviar('POST', '/miembros/pagos', { pagos, ...UI.leerCuenta(form) });
        return { aviso: plural(pagos.length, 'pago de miembro registrado', 'pagos de miembros registrados') };
      }
    });
  },

  leerPagos(form) {
    const fd = new FormData(form);
    return fd.getAll('sel').map(id => ({ miembroId: id, monto: parseFloat(fd.get(`monto_${id}`)) || 0 }));
  },

  openPagoMiembro(m, d) {
    const { label, meses } = this.estadoMiembro(m, d);
    UI.formulario(`Pago de ${escapeHtml(m.nombre)}`, `
      <p class="text-dim mt-0">${escapeHtml(d.nombre)} — cuota: ${formatMoney(m.montoMensual, d.moneda)}${meses ? ` <span class="pill neg">${label}${meses}</span>` : ''}</p>
      <div class="form-row">
        <label>¿Cuánto pagó?</label>
        ${UI.moneyInputHTML('monto', this.montoSugeridoMiembro(m, d), { moneda: d.moneda, required: true })}
      </div>
      <div data-cuenta></div>
      <div class="form-row">
        <label>Fecha</label>
        <input type="date" name="fecha" value="${todayISO()}">
      </div>
    `, {
      boton: 'Registrar pago',
      alMontar: (form) => UI.bloqueCuenta(form.querySelector('[data-cuenta]'), { moneda: d.moneda, pregunta: '¿A qué cuenta llegó el pago?' }),
      guardar: async (fd, form) => {
        await Storage.enviar('POST', `/miembros/${m.id}/pago`, { monto: parseFloat(fd.get('monto')), ...UI.leerCuenta(form) });
        return { aviso: `Pago de ${m.nombre} registrado` };
      }
    });
  },

  openMiembroForm(d, m) {
    UI.formulario(m ? 'Editar miembro' : 'Nuevo miembro', `
      <div class="form-row">
        <label>Nombre</label>
        <input type="text" name="nombre" required value="${escapeHtml(m?.nombre || '')}" placeholder="Ej: Mamá, Juan">
      </div>
      <div class="form-row">
        <label>¿Cuánto paga cada mes?</label>
        ${UI.moneyInputHTML('montoMensual', m?.montoMensual ?? '', { moneda: d.moneda, required: true })}
      </div>
      <div class="form-row checkbox-row">
        <input type="checkbox" name="activo" id="miembro-activo" ${m?.activo !== false ? 'checked' : ''}>
        <label for="miembro-activo" style="margin:0;">Activo</label>
      </div>
    `, {
      boton: m ? 'Guardar' : 'Agregar',
      guardar: async (fd) => {
        const data = {
          deudaId: d.id,
          nombre: fd.get('nombre').trim(),
          montoMensual: parseFloat(fd.get('montoMensual')),
          activo: fd.get('activo') === 'on',
          notas: m?.notas
        };
        await Storage.enviar(m ? 'PUT' : 'POST', `/miembros${m ? `/${m.id}` : ''}`, data);
        return { aviso: m ? 'Miembro actualizado' : 'Miembro agregado' };
      }
    });
  },

  openForm(id, tipoInicial) {
    const deuda = id ? Storage.find('deudas', id) : null;
    const tipo = deuda?.tipo || tipoInicial;
    UI.formulario(`${deuda ? 'Editar' : 'Nueva'} ${tipo === 'deuda' ? 'deuda' : 'suscripción'}`, `
      <div class="form-row">
        <label>Nombre</label>
        <input type="text" name="nombre" required value="${escapeHtml(deuda?.nombre || '')}" placeholder="Ej: Netflix, cuota de la moto">
      </div>
      <div class="form-row inline">
        <div>
          <label>Tipo</label>
          ${UI.selectHTML('tipo', [{ value: 'suscripcion', label: 'Suscripción' }, { value: 'deuda', label: 'Deuda' }], tipo)}
        </div>
        <div>
          <label>Moneda</label>
          ${UI.selectHTML('moneda', [{ value: 'COP', label: 'COP' }, { value: 'USD', label: 'USD' }], deuda?.moneda || 'COP', { bloqueado: !!deuda?.historialPagos.length })}
        </div>
      </div>
      <div class="form-row" data-solo="suscripcion">
        <label>Categoría</label>
        ${UI.selectHTML('categoria', Object.entries(CATEGORIAS_SUSCRIPCION).map(([value, c]) => ({ value, label: c.label })), deuda?.categoria || 'otros')}
      </div>
      <div class="form-row">
        <label>¿Cómo se paga cada mes?</label>
        ${UI.selectHTML('tipoPago', [
          { value: 'fijo', label: 'Monto fijo (siempre lo mismo)' },
          { value: 'variable', label: 'Monto variable (lo escribo cada vez)' }
        ], deuda?.tipoPago || 'fijo')}
      </div>
      <div class="form-row">
        <label data-rotulo-monto>Monto mensual</label>
        ${UI.moneyInputHTML('monto', deuda?.monto ?? '', { moneda: deuda?.moneda, required: true })}
      </div>
      <div class="form-row">
        <label>Día de pago (1-31; en meses cortos cuenta el último día)</label>
        <input type="number" name="diaPago" min="1" max="31" required value="${deuda?.diaPago ?? 1}">
      </div>
      <div class="form-row" data-solo="deuda">
        <label>Monto total adeudado (opcional)</label>
        ${UI.moneyInputHTML('montoTotal', deuda?.montoTotal ?? '', { moneda: deuda?.moneda })}
      </div>
      <div class="form-row">
        <label>Avisar con cuántos días de anticipación</label>
        <input type="number" name="recordatorioDias" min="0" max="15" value="${deuda?.recordatorioDias ?? 3}">
      </div>
      <div class="form-row checkbox-row">
        <input type="checkbox" name="activa" id="deuda-activa" ${deuda?.activa !== false ? 'checked' : ''}>
        <label for="deuda-activa" style="margin:0;">Activa</label>
      </div>
      <div class="form-row">
        <label>Notas</label>
        <textarea name="notas" rows="2">${escapeHtml(deuda?.notas || '')}</textarea>
      </div>
    `, {
      boton: deuda ? 'Guardar' : 'Crear',
      alMontar: (form) => {
        const actualizar = () => {
          form.querySelectorAll('[data-solo]').forEach(f => { f.hidden = f.dataset.solo !== form.elements.tipo.value; });
          form.querySelector('[data-rotulo-monto]').textContent = form.elements.tipoPago.value === 'variable' ? 'Monto aproximado del mes' : 'Monto mensual';
        };
        form.addEventListener('change', actualizar);
        actualizar();
      },
      guardar: async (fd) => {
        const esDeuda = fd.get('tipo') === 'deuda';
        const data = {
          nombre: fd.get('nombre').trim(),
          tipo: fd.get('tipo'),
          categoria: esDeuda ? null : fd.get('categoria'),
          moneda: fd.get('moneda'),
          monto: parseFloat(fd.get('monto')),
          tipoPago: fd.get('tipoPago'),
          montoTotal: esDeuda ? parseFloat(fd.get('montoTotal')) || null : null,
          diaPago: parseInt(fd.get('diaPago')),
          recordatorioDias: parseInt(fd.get('recordatorioDias')) || 0,
          activa: fd.get('activa') === 'on',
          notas: fd.get('notas').trim()
        };
        if (deuda) {
          await Storage.enviar('PUT', `/deudas/${deuda.id}`, data);
          return { aviso: 'Cambios guardados' };
        }
        const creada = await Storage.enviar('POST', '/deudas', data);
        return { aviso: esDeuda ? 'Deuda creada' : 'Suscripción creada', ir: `/deudas/${creada.id}` };
      }
    });
  }
};
