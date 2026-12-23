const PrestamosView = {
  filtro: 'todos',

  tipo(p) {
    return p.tipo === 'dado' ? '<span class="pill warn">Prestado a</span>' : '<span class="pill cop">Recibido de</span>';
  },

  pendiente(p) {
    return Math.max(0, p.monto - p.montoPagado);
  },

  avance(p) {
    return Math.min(100, Math.floor((p.montoPagado / p.monto) * 100));
  },

  vence(p) {
    const dias = p.fechaLimite && !p.completado ? daysUntil(p.fechaLimite) : 0;
    return `${dias < 0 ? `<span class="pill neg">Venció hace ${plural(-dias, 'día', 'días')}</span> ` : ''}${formatDate(p.fechaLimite)}`;
  },

  lista(el) {
    const filtros = { dado: p => p.tipo === 'dado', recibido: p => p.tipo === 'recibido', pendientes: p => !p.completado };
    const todos = Storage.get('prestamos');
    const prestamos = todos.filter(filtros[this.filtro] || (() => true)).sort((a, b) => (a.completado - b.completado) || b.fecha.localeCompare(a.fecha));

    el.innerHTML = `
      <div class="section-header">
        <div class="text-dim">${plural(prestamos.length, 'préstamo', 'préstamos')}</div>
        <button class="btn" data-nuevo>+ Nuevo préstamo</button>
      </div>
      ${todos.length ? `
        <div class="filters">
          ${UI.selectHTML('filtro', [
            { value: 'todos', label: 'Todos' },
            { value: 'dado', label: 'Que yo presté' },
            { value: 'recibido', label: 'Que me prestaron' },
            { value: 'pendientes', label: 'Solo pendientes' }
          ], this.filtro)}
        </div>` : ''}
      <div class="grid cols-1">${prestamos.map(p => `
        <a class="card" href="#/prestamos/${p.id}">
          <div class="account-card-top">
            ${this.tipo(p)}
            <div class="account-card-nombre">${escapeHtml(p.contraparte)}</div>
            <span class="fila-chevron">${ICON_CHEVRON}</span>
          </div>
          <div class="progress-bar"><div style="width:${this.avance(p)}%;"></div></div>
          <div class="stat-sub">Pagado: ${formatMoney(p.montoPagado, p.moneda)} de ${formatMoney(p.monto, p.moneda)}</div>
          ${p.completado ? `<div class="stat-sub"><span class="pill pos">${ICON_CHECK} Pagado por completo</span></div>`
            : `<div class="stat-sub">Pendiente: <strong>${formatMoney(this.pendiente(p), p.moneda)}</strong></div>`}
          ${p.fechaLimite && !p.completado ? `<div class="stat-sub">Vence: ${this.vence(p)}</div>` : ''}
        </a>`).join('') || `<div class="empty-state card">${todos.length ? 'No hay préstamos con este filtro.' : 'Aún no has registrado préstamos.'}</div>`}</div>
    `;

    UI.initSelects(el);
    el.querySelector('[data-nuevo]').onclick = () => this.openForm();
    const filtro = el.querySelector('input[name=filtro]');
    if (filtro) filtro.onchange = () => { this.filtro = filtro.value; App.redibujar(); };
  },

  detalle(el, id) {
    const p = Storage.find('prestamos', id);
    if (!p) return false;
    const cuenta = Storage.find('cuentas', p.cuentaId);
    const movimiento = p.transaccionId && Storage.find('transacciones', p.transaccionId);

    el.innerHTML = `
      <div class="detail-header-card">
        <div style="flex:1;min-width:0;">
          ${this.tipo(p)}
          <div class="detail-header-name" style="margin-top:8px;">${escapeHtml(p.contraparte)}</div>
          <div class="detail-header-price">${p.completado ? formatMoney(p.monto, p.moneda) : contador(this.pendiente(p), p.moneda)}</div>
          <div class="stat-sub">${p.completado ? 'Pagado por completo' : `pendiente de ${formatMoney(p.monto, p.moneda)}`}</div>
        </div>
        <button class="icon-btn" data-editar aria-label="Editar préstamo">${ICON_EDIT}</button>
      </div>

      <button class="btn ancho seccion ${p.completado ? 'secondary' : ''}" data-pagar>${p.tipo === 'dado' ? 'Registrar pago recibido' : 'Registrar pago'}</button>

      <div class="card seccion">
        <div class="progress-bar" style="margin-top:0;"><div style="width:${this.avance(p)}%;"></div></div>
        ${UI.dato(ICON_STATUS, 'Pagado', `${formatMoney(p.montoPagado, p.moneda)} (${this.avance(p)}%)`)}
        ${UI.dato(ICON_CALENDAR, 'Fecha', formatDate(p.fecha))}
        ${p.fechaLimite ? UI.dato(ICON_CLOCK, 'Vence', this.vence(p)) : ''}
        ${UI.dato(ICON_WALLET, p.tipo === 'dado' ? 'Salió de' : 'Entró a', cuenta ? `<a class="enlace" href="#/cuentas/${cuenta.id}">${escapeHtml(cuenta.nombre)}</a>` : 'Sin cuenta (solo registro)')}
        ${movimiento ? UI.dato(ICON_NOTE, 'Movimiento', `<a class="enlace" href="#/transacciones/${movimiento.id}">Ver</a>`) : ''}
      </div>

      <div class="card seccion">
        <p class="card-title">Pagos</p>
        ${UI.filasPagos(p.pagos, p.moneda)}
      </div>
      ${UI.notas(p.notas)}

      <button class="btn secondary ancho" data-borrar>${ICON_TRASH} Eliminar préstamo</button>
    `;

    UI.conectarPagos(el, '/prestamos/pagos');
    el.querySelector('[data-editar]').onclick = () => this.openForm(p.id);
    el.querySelector('[data-pagar]').onclick = () => this.openPago(p);
    el.querySelector('[data-borrar]').onclick = () => this.eliminar(p, `¿Eliminar el préstamo de ${p.contraparte}? ${this.alBorrar(p)}`);
  },

  // Qué pasa con las cuentas al eliminar un préstamo al que le falta plata.
  alBorrar(p) {
    const falta = this.pendiente(p);
    if (!falta) return 'Sus movimientos se conservan.';
    const cuenta = Storage.find('cuentas', p.cuentaId);
    if (cuenta) return `Los ${formatMoney(falta, p.moneda)} pendientes ${p.tipo === 'dado' ? 'vuelven a' : 'salen de'} ${cuenta.nombre}.`;
    // Los préstamos viejos no guardaban su cuenta: el servidor la busca entre los movimientos.
    return p.soloRegistro === null ? 'Si movió una de tus cuentas, lo pendiente se corrige en ella.' : 'Ninguna cuenta cambia.';
  },

  eliminar(p, mensaje) {
    UI.confirmAction(mensaje, async () => {
      await Storage.enviar('DELETE', `/prestamos/${p.id}`);
      return { aviso: 'Préstamo eliminado', volver: true };
    });
  },

  openForm(id) {
    const prestamo = id ? Storage.find('prestamos', id) : null;
    const cuenta = Storage.find('cuentas', prestamo?.cuentaId);
    const movioCuenta = !!(prestamo?.cuentaId || prestamo?.transaccionId);
    const tipoFijo = movioCuenta || !!prestamo?.pagos.length;

    UI.formulario(prestamo ? 'Editar préstamo' : 'Nuevo préstamo', `
      <div class="form-row">
        <label>Tipo</label>
        ${UI.selectHTML('tipo', [
          { value: 'dado', label: 'Yo presté dinero' },
          { value: 'recibido', label: 'Me prestaron dinero' }
        ], prestamo?.tipo || 'dado', { bloqueado: tipoFijo })}
        ${tipoFijo ? '<p class="nota">El tipo y la moneda no se pueden cambiar porque el préstamo ya tiene movimientos.</p>' : ''}
      </div>
      <div class="form-row">
        <label>¿A quién o de quién?</label>
        <input type="text" name="contraparte" required value="${escapeHtml(prestamo?.contraparte || '')}" placeholder="Ej: Juan, Banco X">
      </div>
      <div class="form-row">
        <label>Moneda</label>
        ${UI.selectHTML('moneda', [{ value: 'COP', label: 'COP (Pesos)' }, { value: 'USD', label: 'USD (Dólares)' }], prestamo?.moneda || 'COP', { bloqueado: tipoFijo })}
      </div>
      <div class="form-row">
        <label>Monto total</label>
        ${UI.moneyInputHTML('monto', prestamo?.monto ?? '', { moneda: prestamo?.moneda, required: true })}
        ${cuenta ? `<p class="nota">Si lo cambias, la diferencia se registra como un movimiento en ${escapeHtml(cuenta.nombre)}.</p>` : ''}
      </div>
      ${prestamo ? '' : `
        <div class="form-row">
          <label>¿Cuánto se ha pagado ya? (opcional)</label>
          ${UI.moneyInputHTML('montoPagado', '')}
        </div>
        <div data-cuenta></div>`}
      <div class="form-row inline">
        <div>
          <label>Fecha</label>
          <input type="date" name="fecha" value="${prestamo?.fecha || todayISO()}">
        </div>
        <div>
          <label>Fecha límite (opcional)</label>
          <input type="date" name="fechaLimite" value="${prestamo?.fechaLimite || ''}">
        </div>
      </div>
      <div class="form-row">
        <label>Notas</label>
        <textarea name="notas" rows="2">${escapeHtml(prestamo?.notas || '')}</textarea>
      </div>
    `, {
      boton: prestamo ? 'Guardar' : 'Crear',
      alMontar: (form) => {
        if (prestamo) return;
        const { tipo, moneda } = form.elements;
        const cuentas = () => UI.bloqueCuenta(form.querySelector('[data-cuenta]'), {
          moneda: moneda.value,
          pregunta: tipo.value === 'dado' ? '¿De qué cuenta salió?' : '¿A qué cuenta entró?',
          cuentaId: form.elements.cuentaId?.value,
          solo: form.elements.soloRegistro?.checked
        });
        tipo.addEventListener('change', cuentas);
        moneda.addEventListener('change', cuentas);
        cuentas();
      },
      guardar: async (fd, form) => {
        const data = {
          tipo: fd.get('tipo'),
          contraparte: fd.get('contraparte').trim(),
          moneda: fd.get('moneda'),
          monto: parseFloat(fd.get('monto')),
          fecha: fd.get('fecha') || todayISO(),
          fechaLimite: fd.get('fechaLimite') || null,
          notas: fd.get('notas').trim()
        };
        if (prestamo) {
          await Storage.enviar('PUT', `/prestamos/${prestamo.id}`, data);
          return { aviso: 'Préstamo actualizado' };
        }
        const creado = await Storage.enviar('POST', '/prestamos', { ...data, montoPagado: parseFloat(fd.get('montoPagado')) || 0, ...UI.leerCuenta(form) });
        return { aviso: 'Préstamo creado', ir: `/prestamos/${creado.id}` };
      }
    });
  },

  openPago(p) {
    const esDado = p.tipo === 'dado';
    UI.formulario('Registrar pago', `
      <p class="text-dim mt-0">${escapeHtml(p.contraparte)} — pendiente: ${formatMoney(this.pendiente(p), p.moneda)}</p>
      <div class="form-row">
        <label>${esDado ? '¿Cuánto te pagaron?' : '¿Cuánto pagaste?'}</label>
        ${UI.moneyInputHTML('monto', '', { moneda: p.moneda, required: true })}
      </div>
      <div data-cuenta></div>
      <div class="form-row">
        <label>Fecha</label>
        <input type="date" name="fecha" value="${todayISO()}">
      </div>
    `, {
      boton: 'Registrar',
      alMontar: (form) => UI.bloqueCuenta(form.querySelector('[data-cuenta]'), {
        moneda: p.moneda, pregunta: esDado ? '¿A qué cuenta entra?' : '¿De qué cuenta sale?', cuentaId: p.cuentaId
      }),
      guardar: async (fd, form) => {
        const r = await Storage.enviar('POST', `/prestamos/${p.id}/pago`, { monto: parseFloat(fd.get('monto')), ...UI.leerCuenta(form) });
        if (!r.completado || p.completado) return { aviso: 'Pago registrado' };
        return {
          aviso: 'Préstamo saldado por completo',
          luego: () => this.eliminar(p, 'Este préstamo ya está saldado. ¿Deseas eliminarlo del historial? Sus movimientos se conservan.')
        };
      }
    });
  }
};
