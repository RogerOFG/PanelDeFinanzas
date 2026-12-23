const MetasView = {
  // Se redondea hacia abajo: 100% solo cuando de verdad está completa.
  avance(m) {
    return Math.min(100, Math.floor((m.montoActual / m.montoObjetivo) * 100));
  },

  plazo(m) {
    const dias = daysUntil(m.fechaLimite);
    if (dias === null || m.completada) return '';
    return dias > 0 ? `${dias === 1 ? 'Queda' : 'Quedan'} ${plural(dias, 'día', 'días')}` : dias === 0 ? 'Vence hoy' : `Venció hace ${plural(-dias, 'día', 'días')}`;
  },

  lista(el) {
    const metas = Storage.get('metas');
    const tarjeta = (m) => `
      <a class="card" href="#/metas/${m.id}">
        <div class="account-card-top">
          <div class="account-card-nombre">${escapeHtml(m.nombre)}</div>
          ${m.completada ? `<span class="pill pos">${ICON_CHECK} Completada</span>` : ''}
          <span class="fila-chevron">${ICON_CHEVRON}</span>
        </div>
        <div class="progress-bar"><div style="width:${this.avance(m)}%;"></div></div>
        <div class="stat-sub">${formatMoney(m.montoActual, m.moneda)} de ${formatMoney(m.montoObjetivo, m.moneda)} (${this.avance(m)}%)</div>
        ${this.plazo(m) ? `<div class="stat-sub">${this.plazo(m)}</div>` : ''}
      </a>`;

    if (!metas.length) {
      el.innerHTML = `
        <div class="empty-state card">
          <p>Aún no tienes metas de ahorro.</p>
          <button class="btn" data-nueva>+ Crear meta</button>
        </div>`;
    } else {
      const activas = metas.filter(m => !m.completada);
      const completadas = metas.filter(m => m.completada);
      el.innerHTML = `
        <div class="section-header">
          <div class="text-dim">${plural(activas.length, 'meta activa', 'metas activas')}</div>
          <button class="btn" data-nueva>+ Nueva meta</button>
        </div>
        <div class="grid cols-1 seccion">${activas.map(tarjeta).join('')}</div>
        ${completadas.length ? `
          <div class="section-header"><span class="section-title">Completadas</span></div>
          <div class="grid cols-1">${completadas.map(tarjeta).join('')}</div>` : ''}
      `;
    }
    el.querySelector('[data-nueva]').onclick = () => this.openForm();
  },

  detalle(el, id) {
    const m = Storage.find('metas', id);
    if (!m) return false;
    const cuenta = Storage.find('cuentas', m.cuentaId);

    el.innerHTML = `
      <div class="detail-header-card">
        <div style="flex:1;min-width:0;">
          <div class="detail-header-name">${escapeHtml(m.nombre)}</div>
          <div class="detail-header-price">${contador(m.montoActual, m.moneda)}</div>
          <div class="progress-bar"><div style="width:${this.avance(m)}%;"></div></div>
          <div class="stat-sub">${this.avance(m)}% de ${formatMoney(m.montoObjetivo, m.moneda)}</div>
        </div>
        <button class="icon-btn" data-editar aria-label="Editar meta">${ICON_EDIT}</button>
      </div>

      <div class="detail-actions seccion">
        ${m.montoActual > 0 ? '<button class="btn secondary" data-mover="retirar">Retirar</button>' : ''}
        <button class="btn" data-mover="aportar">+ Aportar</button>
      </div>

      <div class="card seccion">
        ${m.completada ? UI.dato(ICON_STATUS, 'Estado', '<span class="pill pos">Completada</span>') : UI.dato(ICON_TREND_UP, 'Te falta', formatMoney(m.montoObjetivo - m.montoActual, m.moneda))}
        ${m.fechaLimite ? UI.dato(ICON_CALENDAR, 'Fecha límite', `${formatDate(m.fechaLimite)}${this.plazo(m) ? `<div class="stat-sub">${this.plazo(m)}</div>` : ''}`) : ''}
        ${UI.dato(ICON_WALLET, 'Los aportes salen de', cuenta ? `<a class="enlace" href="#/cuentas/${cuenta.id}">${escapeHtml(cuenta.nombre)}</a>` : 'Ninguna cuenta')}
        ${m.montoApartado > 0 ? UI.dato(ICON_META, 'Salió de tus cuentas', formatMoney(m.montoApartado, m.moneda)) : ''}
      </div>

      <div class="card seccion">
        <p class="card-title">Aportes y retiros</p>
        ${UI.filasPagos(m.aportes, m.moneda, 'Aún no has aportado.')}
      </div>

      <button class="btn secondary ancho" data-borrar>${ICON_TRASH} Eliminar meta</button>
    `;

    UI.conectarPagos(el, '/metas/aportes');
    el.querySelector('[data-editar]').onclick = () => this.openForm(m.id);
    el.querySelectorAll('[data-mover]').forEach(b => { b.onclick = () => this.openMover(m, b.dataset.mover === 'aportar'); });
    el.querySelector('[data-borrar]').onclick = () => this.eliminar(m);
  },

  // Aportar o retirar: primero cuánto y después se confirma con qué cuenta, por si esta vez es otra.
  openMover(m, esAporte, monto = '') {
    UI.formulario(esAporte ? 'Aportar' : 'Retirar', `
      <p class="text-dim mt-0">${escapeHtml(m.nombre)} — llevas ${formatMoney(m.montoActual, m.moneda)}</p>
      <div class="form-row">
        <label>${esAporte ? '¿Cuánto vas a aportar?' : '¿Cuánto vas a retirar?'}</label>
        ${UI.moneyInputHTML('monto', monto, { moneda: m.moneda, required: true })}
      </div>
    `, {
      boton: 'Continuar',
      guardar: (fd) => {
        const valor = parseFloat(fd.get('monto'));
        if (!esAporte && valor > m.montoActual) throw new Error(`Solo llevas ${formatMoney(m.montoActual, m.moneda)} ahorrados`);
        return { luego: () => this.openConfirmar(m, esAporte, valor) };
      }
    });
  },

  openConfirmar(m, esAporte, monto) {
    UI.formulario(esAporte ? 'Confirma el aporte' : 'Confirma el retiro', `
      <p class="mt-0">${esAporte ? 'Aportas' : 'Retiras'} <strong>${formatMoney(monto, m.moneda)}</strong>. "${escapeHtml(m.nombre)}" queda con ${formatMoney(m.montoActual + (esAporte ? monto : -monto), m.moneda)}.</p>
      <div data-cuenta></div>
      <p class="nota" data-saldo></p>
      <div class="form-row">
        <label>Fecha</label>
        <input type="date" name="fecha" value="${todayISO()}">
      </div>
    `, {
      boton: 'Confirmar',
      cancelar: 'Volver',
      alMontar: (form) => {
        form.querySelector('[data-cancelar]').onclick = () => this.openMover(m, esAporte, monto);
        UI.bloqueCuenta(form.querySelector('[data-cuenta]'), {
          moneda: m.moneda,
          pregunta: esAporte ? '¿De qué cuenta sale?' : '¿A qué cuenta vuelve?',
          cuentaId: m.cuentaId,
          // Sin cuenta vinculada la meta es solo seguimiento, y lo que nunca salió de una cuenta no vuelve a ella.
          solo: esAporte ? !m.cuentaId : !(m.montoApartado > 0)
        });
        const saldo = form.querySelector('[data-saldo]');
        const actualizar = () => {
          const { cuentaId } = UI.leerCuenta(form);
          const cuenta = cuentaId && Storage.find('cuentas', cuentaId);
          const queda = cuenta ? cuenta.saldo + (esAporte ? -monto : monto) : 0;
          saldo.textContent = cuenta ? `${cuenta.nombre} queda con ${formatMoney(queda, m.moneda)}.` : 'Ninguna cuenta cambia: solo se anota en la meta.';
          saldo.classList.toggle('alerta', queda < 0);
        };
        form.addEventListener('change', actualizar);
        actualizar();
      },
      guardar: async (fd, form) => {
        const r = await Storage.enviar('POST', `/metas/${m.id}/${esAporte ? 'aporte' : 'retiro'}`, { monto, ...UI.leerCuenta(form) });
        if (!esAporte) return { aviso: 'Retiro registrado' };
        return { aviso: r.completada && !m.completada ? `¡Completaste "${m.nombre}"!` : `Aporte registrado (${this.avance(r)}%)` };
      }
    });
  },

  eliminar(m) {
    const borrar = (query = '') => async () => {
      await Storage.enviar('DELETE', `/metas/${m.id}${query}`);
      return { aviso: 'Meta eliminada', volver: true };
    };
    if (!(m.montoApartado > 0)) {
      UI.confirmAction(`¿Eliminar "${m.nombre}"? Ninguna cuenta cambia.`, borrar());
      return;
    }
    UI.formulario('Eliminar meta', `
      <p class="mt-0">"${escapeHtml(m.nombre)}" tiene ${formatMoney(m.montoApartado, m.moneda)} que salieron de tus cuentas.</p>
      <div class="form-row">
        <label>¿Qué pasa con ese dinero?</label>
        ${UI.selectHTML('cuentaId', [...Storage.cuentasEn(m.moneda).map(c => ({ value: c.id, label: `Vuelve a ${c.nombre}` })), { value: '', label: 'Ya me lo gasté' }], m.cuentaId)}
      </div>
    `, {
      boton: 'Eliminar',
      tono: 'danger',
      guardar: (fd) => borrar(fd.get('cuentaId') && `?cuentaId=${fd.get('cuentaId')}`)()
    });
  },

  openForm(id) {
    const meta = id ? Storage.find('metas', id) : null;
    const conAportes = !!meta?.aportes.length;
    const opcionesCuenta = (moneda) => [{ value: '', label: 'Ninguna (solo seguimiento)' }, ...Storage.cuentasEn(moneda).map(c => ({ value: c.id, label: c.nombre }))];

    UI.formulario(meta ? 'Editar meta' : 'Nueva meta de ahorro', `
      <div class="form-row">
        <label>Nombre</label>
        <input type="text" name="nombre" required value="${escapeHtml(meta?.nombre || '')}" placeholder="Ej: Moto, Viaje, Fondo de emergencia">
      </div>
      <div class="form-row">
        <label>Moneda</label>
        ${UI.selectHTML('moneda', [{ value: 'COP', label: 'COP (Pesos)' }, { value: 'USD', label: 'USD (Dólares)' }], meta?.moneda || 'COP', { bloqueado: conAportes })}
      </div>
      <div class="form-row">
        <label>¿Cuánto quieres ahorrar?</label>
        ${UI.moneyInputHTML('montoObjetivo', meta?.montoObjetivo ?? '', { moneda: meta?.moneda, required: true })}
      </div>
      ${conAportes ? '' : `
        <div class="form-row">
          <label>¿Cuánto llevas ahorrado?</label>
          ${UI.moneyInputHTML('montoActual', meta?.montoActual ?? '', { moneda: meta?.moneda })}
        </div>`}
      <div class="form-row">
        <label>Fecha límite (opcional)</label>
        <input type="date" name="fechaLimite" value="${meta?.fechaLimite || ''}">
      </div>
      <div class="form-row">
        <label>Cuenta de la que salen los aportes (opcional)</label>
        ${UI.selectHTML('cuentaId', opcionesCuenta(meta?.moneda || 'COP'), meta?.cuentaId)}
        <p class="nota">Al aportar te pediremos confirmar la cuenta, y ahí puedes cambiarla.</p>
      </div>
    `, {
      boton: meta ? 'Guardar' : 'Crear',
      alMontar: (form) => {
        const cuenta = form.querySelector('.custom-select[data-name=cuentaId]');
        form.elements.moneda.addEventListener('change', (e) => UI.setSelectOptions(cuenta, opcionesCuenta(e.target.value)));
      },
      guardar: async (fd) => {
        const data = {
          nombre: fd.get('nombre').trim(),
          moneda: fd.get('moneda'),
          montoObjetivo: parseFloat(fd.get('montoObjetivo')),
          // Con aportes no se envía: lo ahorrado solo cambia al aportar o retirar.
          montoActual: conAportes ? undefined : parseFloat(fd.get('montoActual')) || 0,
          fechaLimite: fd.get('fechaLimite') || null,
          cuentaId: fd.get('cuentaId') || null
        };
        if (meta) {
          await Storage.enviar('PUT', `/metas/${meta.id}`, data);
          return { aviso: 'Meta actualizada' };
        }
        const creada = await Storage.enviar('POST', '/metas', data);
        return { aviso: 'Meta creada', ir: `/metas/${creada.id}` };
      }
    });
  }
};
