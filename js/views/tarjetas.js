const CUOTA_MANEJO_MODOS = {
  siempre: 'todos los meses',
  solo_si_usa: 'si hay compras ese mes',
  si_debe: 'si hay compras o cuotas pendientes',
  nunca: 'no se cobra'
};

// Todo lo que se cobra (cuotas, intereses, manejo, fecha límite) lo calcula el servidor en
// `t.extracto` (backend/extracto.js); aquí solo se muestra.
const TarjetasView = {
  porPagar() {
    return Storage.get('tarjetas').filter(t => t.activa && t.extracto.porPagar > 0);
  },

  estado(t) {
    const { porPagar, vence } = t.extracto;
    if (!t.activa) return { label: 'Inactiva', cls: 'tipo' };
    if (porPagar <= 0) return { label: 'Al día', cls: 'pos' };
    if (!vence) return { label: 'Por pagar', cls: 'warn' };
    const dias = daysUntil(vence);
    return dias > 3 ? { label: `Vence el ${formatDateCorta(vence)}`, cls: 'warn' } : { label: mayuscula(cuandoVence(dias)), cls: dias < 0 ? 'neg' : 'warn' };
  },

  tasa(t) {
    return String(t?.interesMensual || '').replace('.', ',');
  },

  // Lo que falta por pagar de una compra, sin intereses.
  saldo(c) {
    return Math.max(0, c.montoTotal - c.devuelto - c.montoPagado);
  },

  estadoCompra(c) {
    if (c.devuelto >= c.montoTotal) return { label: 'Devuelta', cls: 'tipo' };
    if (this.saldo(c) <= 0) return { label: 'Pagada', cls: 'pos' };
    return { label: `${c.cuotasPagadas} de ${plural(c.cuotas, 'cuota', 'cuotas')}`, cls: 'tipo' };
  },

  // Cuántos extractos ya pagados cobraron una compra hecha en `fecha`. La del propio día de corte
  // cuenta para el siguiente: si se registra después de pagar ese extracto, es porque no venía en él.
  cuotasCobradas(t, fecha) {
    const [y, m] = fecha.split('-').map(Number);
    const primero = y * 12 + m - 1 + (dateToISOLocal(fechaDiaMes(y, m - 1, t.diaCorte)) <= fecha ? 1 : 0);
    const [ly, lm] = t.corteLiquidado.split('-').map(Number);
    return Math.max(0, ly * 12 + lm - 1 - primero + 1);
  },

  // ---- Páginas ----

  lista(el) {
    const tarjetas = Storage.get('tarjetas');
    if (!tarjetas.length) {
      el.innerHTML = `
        <div class="empty-state card">
          <p>No tienes tarjetas de crédito registradas.</p>
          <button class="btn" data-nueva>+ Agregar</button>
        </div>`;
      el.querySelector('[data-nueva]').onclick = () => this.openForm();
      return;
    }

    el.innerHTML = `
      <div class="hero-card-debt">
        <div class="hero-card-left">
          <div class="hero-label">Total por pagar</div>
          <div class="hero-value">${contador(this.porPagar().reduce((s, t) => s + toBaseCurrency(t.extracto.porPagar, t.moneda), 0))}</div>
          <div class="hero-sub">${plural(tarjetas.filter(t => t.activa).length, 'tarjeta activa', 'tarjetas activas')}</div>
        </div>
        <div class="hero-icon-badge">${ICON_CARD}</div>
      </div>

      <div class="section-header">
        <span class="section-title">Tus tarjetas</span>
        <button class="link-btn" data-nueva>+ Agregar</button>
      </div>
      <div class="debt-list">${tarjetas.map(t => {
        const { porPagar, proximo } = t.extracto;
        const estado = this.estado(t);
        return `
          <a class="debt-item" href="#/tarjetas/${t.id}">
            <div class="debt-item-top">
              <div class="debt-icon" style="background:color-mix(in srgb, var(--accent-2) 16%, transparent);color:var(--accent-2);">${ICON_CARD}</div>
              <div class="debt-item-body">
                <div class="debt-item-name">${escapeHtml(t.nombre)}</div>
                <div class="debt-item-sub">Corte el ${t.diaCorte}${t.diaPago ? ` · pago el ${t.diaPago}` : ''}</div>
                <div class="debt-item-sub">${plural(t.compras.filter(c => this.saldo(c) > 0).length, 'compra', 'compras')} con saldo</div>
              </div>
              <div class="debt-item-right">
                <div class="debt-item-amount">${formatMoney(porPagar > 0 ? porPagar : proximo.total, t.moneda)}</div>
                ${porPagar > 0 || !t.activa ? '' : '<div class="stat-sub">próximo extracto</div>'}
                <span class="pill ${estado.cls}" style="margin-top:6px;">${estado.label}</span>
              </div>
              <span class="fila-chevron">${ICON_CHEVRON}</span>
            </div>
          </a>`;
      }).join('')}</div>
    `;
    el.querySelector('[data-nueva]').onclick = () => this.openForm();
  },

  detalle(el, id) {
    const t = Storage.find('tarjetas', id);
    if (!t) return false;
    const { porPagar, corte, vence, capital, intereses, manejo, cortes, proximo, deudaTotal } = t.extracto;
    const estado = this.estado(t);
    const pendientes = t.compras.filter(c => this.saldo(c) > 0);
    const terminadas = t.compras.filter(c => this.saldo(c) <= 0);
    const faltaTasa = !t.interesMensual && pendientes.some(c => c.cuotas > 1 && c.intereses === 'tarjeta');
    const faltan = [!t.diaPago && 'el día límite de pago', faltaTasa && 'el interés mensual'].filter(Boolean);
    const dinero = (n) => formatMoney(n, t.moneda);

    const filaCompra = (c) => {
      const e = this.estadoCompra(c);
      return `
        <a class="tx-item" href="#/tarjetas/${t.id}/compras/${c.id}">
          <div class="tx-body">
            <div class="tx-title">${escapeHtml(c.descripcion)}</div>
            <div class="tx-sub">${formatDateCorta(c.fecha)} · ${this.saldo(c) > 0 ? `faltan ${dinero(this.saldo(c))}` : dinero(c.montoTotal)}</div>
          </div>
          <span class="pill ${e.cls}">${e.label}</span>
          <span class="fila-chevron">${ICON_CHEVRON}</span>
        </a>`;
    };

    el.innerHTML = `
      <div class="detail-header-card">
        <div class="detail-header-icon" style="background:color-mix(in srgb, var(--accent-2) 16%, transparent);color:var(--accent-2);">${ICON_CARD}</div>
        <div style="flex:1;min-width:0;">
          <div class="detail-header-name">${escapeHtml(t.nombre)}</div>
          <div class="detail-header-price">${contador(porPagar > 0 ? porPagar : proximo.total, t.moneda)}</div>
          <div class="stat-sub" style="margin-bottom:8px;">${porPagar > 0 ? (vence ? `Fecha límite: ${formatDate(vence)}` : `Extracto del ${formatDate(corte)}`) : `Próximo extracto, aproximado (corte el ${formatDateCorta(proximo.corte)})`}</div>
          <span class="pill ${estado.cls}">${estado.label}</span>
        </div>
        <button class="icon-btn" data-editar aria-label="Editar tarjeta">${ICON_EDIT}</button>
      </div>

      <div class="detail-actions seccion">
        <button class="btn secondary" data-comprar>+ Compra</button>
        ${porPagar > 0 ? `<button class="btn" data-pagar>Pagar</button>` : deudaTotal > 0 ? '<button class="btn secondary" data-pagar>Abonar</button>' : ''}
      </div>

      ${faltan.length ? `
        <div class="card seccion">
          <p class="mt-0">Agrega ${faltan.join(' y ')} para que el total se parezca más al de tu extracto.</p>
          <button class="btn secondary small" data-editar>Completar</button>
        </div>` : ''}

      ${porPagar > 0 ? `
        <div class="card seccion">
          <p class="card-title">${cortes.length > 1 ? `Incluye ${cortes.length} extractos sin pagar` : `Extracto del ${formatDate(corte)}`}</p>
          ${capital > 0 ? UI.dato(ICON_CARD, 'Cuotas de tus compras', dinero(capital)) : ''}
          ${intereses > 0 ? UI.dato(ICON_TREND_UP, 'Intereses (aprox.)', dinero(intereses)) : ''}
          ${manejo > 0 ? UI.dato(ICON_CLOCK, 'Cuota de manejo', dinero(manejo)) : ''}
          ${t.saldoFavor > 0 ? UI.dato(ICON_CHECK, 'Tenías a favor', dinero(-t.saldoFavor)) : ''}
          ${t.saldoFavor < 0 ? UI.dato(ICON_CLOCK, 'Quedó pendiente de antes', dinero(-t.saldoFavor)) : ''}
          ${UI.dato(ICON_WALLET, 'Total', dinero(porPagar))}
        </div>` : ''}

      <div class="card seccion">
        ${porPagar > 0 ? UI.dato(ICON_CALENDAR, `Próximo corte, ${formatDateCorta(proximo.corte)}`, `≈ ${dinero(proximo.total)}`) : ''}
        ${porPagar <= 0 && t.saldoFavor > 0 ? UI.dato(ICON_CHECK, 'Tienes a favor', dinero(t.saldoFavor)) : ''}
        ${UI.dato(ICON_WALLET, 'Debes en total', dinero(deudaTotal))}
        ${t.cupo ? UI.dato(ICON_STATUS, 'Cupo disponible', `${dinero(Math.max(0, t.cupo - deudaTotal))} de ${dinero(t.cupo)}`) : ''}
        ${UI.dato(ICON_CALENDAR, 'Corte y pago', `El ${t.diaCorte}${t.diaPago ? ` · pagas hasta el ${t.diaPago}` : ''}`)}
        ${t.interesMensual ? UI.dato(ICON_TREND_UP, 'Interés mensual', `${this.tasa(t)}%`) : ''}
        ${UI.dato(ICON_CLOCK, 'Cuota de manejo', t.cuotaManejo ? `${dinero(t.cuotaManejo)}<div class="stat-sub">${CUOTA_MANEJO_MODOS[t.cuotaManejoModo]}</div>` : 'No tiene')}
      </div>

      <div class="section-header"><span class="section-title">Compras por pagar</span></div>
      <div class="tx-list seccion">${pendientes.map(filaCompra).join('') || '<div class="empty-state">No debes ninguna compra.</div>'}</div>
      ${terminadas.length ? `
        <details class="seccion">
          <summary>Compras terminadas (${terminadas.length})</summary>
          <div class="tx-list">${terminadas.map(filaCompra).join('')}</div>
        </details>` : ''}

      <div class="card seccion">
        <div class="section-header" style="margin-bottom:6px;">
          <span class="section-title">Pagos</span>
          ${t.historialPagos.length > 3 ? `<a class="link-btn" href="#/tarjetas/${t.id}/pagos">Ver los ${t.historialPagos.length} ${ICON_CHEVRON}</a>` : ''}
        </div>
        ${UI.filasPagos(t.historialPagos.slice(-3), t.moneda)}
      </div>
      ${UI.notas(t.notas)}

      <button class="btn secondary ancho" data-borrar>${ICON_TRASH} Eliminar tarjeta</button>
    `;

    UI.conectarPagos(el, '/tarjetas/pagos');
    el.querySelectorAll('[data-editar]').forEach(b => { b.onclick = () => this.openForm(t.id); });
    el.querySelector('[data-comprar]').onclick = () => this.openCompra(t);
    const pagar = el.querySelector('[data-pagar]');
    if (pagar) pagar.onclick = () => this.openPago(t);
    el.querySelector('[data-borrar]').onclick = () => UI.confirmAction(
      `¿Eliminar "${t.nombre}"? Se borran sus compras y sus pagos. Los movimientos ya registrados en tus cuentas se conservan.`,
      async () => {
        await Storage.enviar('DELETE', `/tarjetas/${t.id}`);
        return { aviso: 'Tarjeta eliminada', volver: true };
      });
  },

  pagos(el, id) {
    const t = Storage.find('tarjetas', id);
    if (!t) return false;
    el.innerHTML = `
      <p class="text-dim mt-0">${escapeHtml(t.nombre)} — ${plural(t.historialPagos.length, 'pago', 'pagos')}</p>
      <div class="card">${UI.filasPagos(t.historialPagos, t.moneda)}</div>
    `;
    UI.conectarPagos(el, '/tarjetas/pagos');
  },

  compra(el, id, compraId) {
    const t = Storage.find('tarjetas', id);
    const c = t?.compras.find(x => String(x.id) === compraId);
    if (!c) return false;
    const e = this.estadoCompra(c);
    const dinero = (n) => formatMoney(n, t.moneda);
    const cuota = (titulo, q) => q ? UI.dato(ICON_CALENDAR, titulo, `${dinero(q.capital + q.interes)}<div class="stat-sub">cuota ${q.numero} de ${c.cuotas}${q.interes ? `, con ${dinero(q.interes)} de interés` : ''}</div>`) : '';
    const deEsta = (corte) => corte.cuotas.find(q => q.compraId === c.id);
    const interes = c.cuotas === 1 ? 'No tiene (1 cuota)' : {
      tarjeta: t.interesMensual ? `${this.tasa(t)}% mensual desde la 2.ª cuota` : 'Los de la tarjeta (falta configurarlos)',
      incluidos: 'Incluidos en el monto',
      ninguno: 'Sin intereses'
    }[c.intereses];

    el.innerHTML = `
      <div class="detail-header-card">
        <div style="flex:1;min-width:0;">
          <div class="detail-header-name">${escapeHtml(c.descripcion)}</div>
          <div class="detail-header-price">${dinero(c.montoTotal)}</div>
          <span class="pill ${e.cls}">${e.label}</span>
        </div>
        <button class="icon-btn" data-editar aria-label="Editar compra">${ICON_EDIT}</button>
      </div>

      ${c.devuelto < c.montoTotal ? '<button class="btn secondary ancho seccion" data-devolver>Registrar una devolución</button>' : ''}

      <div class="card seccion">
        ${UI.dato(ICON_CARD, 'Tarjeta', `<a class="enlace" href="#/tarjetas/${t.id}">${escapeHtml(t.nombre)}</a>`)}
        ${UI.dato(ICON_CALENDAR, 'Fecha', formatDate(c.fecha))}
        ${t.extracto.cortes.map(k => cuota(`Extracto del ${formatDateCorta(k.corte)}`, deEsta(k))).join('')}
        ${cuota(`Próximo corte, ${formatDateCorta(t.extracto.proximo.corte)}`, deEsta(t.extracto.proximo))}
        ${UI.dato(ICON_STATUS, 'Ya pagaste', dinero(c.montoPagado))}
        ${c.devuelto > 0 ? UI.dato(ICON_ARROW_DOWN, 'Te devolvieron', dinero(c.devuelto)) : ''}
        ${UI.dato(ICON_CLOCK, 'Falta por pagar', dinero(this.saldo(c)))}
        ${UI.dato(ICON_TREND_UP, 'Intereses', interes)}
      </div>

      ${c.devoluciones.length ? `
        <div class="card seccion">
          <p class="card-title">Devoluciones</p>
          ${c.devoluciones.map(d => `
            <div class="history-row">
              <div class="history-icon">${ICON_ARROW_DOWN}</div>
              <div class="history-body">${dinero(d.monto)}<div class="history-sub">${formatDate(d.fecha)} · ${[
                d.monto - d.aTarjeta - d.aCuenta > 0 && `${dinero(d.monto - d.aTarjeta - d.aCuenta)} menos por pagar`,
                d.aTarjeta > 0 && `${dinero(d.aTarjeta)} a favor en la tarjeta`,
                d.aCuenta > 0 && `${dinero(d.aCuenta)} a tu cuenta`
              ].filter(Boolean).join(' · ')}</div></div>
              <button class="link-btn" data-deshacer-devolucion="${d.id}">Deshacer</button>
            </div>`).join('')}
        </div>` : ''}

      <button class="btn secondary ancho" data-borrar>${ICON_TRASH} Eliminar compra</button>
    `;

    el.querySelector('[data-editar]').onclick = () => this.openCompra(t, c);
    const devolver = el.querySelector('[data-devolver]');
    if (devolver) devolver.onclick = () => this.openDevolucion(t, c);
    el.querySelectorAll('[data-deshacer-devolucion]').forEach(b => {
      b.onclick = () => UI.confirmAction('¿Deshacer esta devolución? La compra vuelve a quedar como antes, y si entró dinero a una cuenta, se descuenta.', async () => {
        await Storage.enviar('DELETE', `/tarjetas/devoluciones/${b.dataset.deshacerDevolucion}`);
        return { aviso: 'Devolución deshecha' };
      }, { boton: 'Deshacer' });
    });
    el.querySelector('[data-borrar]').onclick = () => UI.confirmAction(
      `¿Eliminar "${c.descripcion}"? Deja de cobrarse en los próximos extractos.${c.montoPagado > 0 ? ' Lo que ya pagaste no cambia.' : ''}`,
      async () => {
        await Storage.enviar('DELETE', `/tarjetas/compras/${c.id}`);
        return { aviso: 'Compra eliminada', volver: true };
      });
  },

  // ---- Formularios ----

  openForm(id) {
    const t = id ? Storage.find('tarjetas', id) : null;
    UI.formulario(t ? 'Editar tarjeta' : 'Nueva tarjeta de crédito', `
      <div class="form-row">
        <label>Nombre</label>
        <input type="text" name="nombre" required value="${escapeHtml(t?.nombre || '')}" placeholder="Ej: Visa Bancolombia">
      </div>
      <div class="form-row inline">
        <div>
          <label>Día de corte</label>
          <input type="number" name="diaCorte" min="1" max="31" required value="${t?.diaCorte ?? ''}">
        </div>
        <div>
          <label>Día límite de pago</label>
          <input type="number" name="diaPago" min="1" max="31" value="${t?.diaPago ?? ''}">
        </div>
      </div>
      ${t ? '' : `
        <div class="form-row checkbox-row" data-fila="extracto" hidden>
          <input type="checkbox" name="extractoPagado" id="extracto-pagado">
          <label for="extracto-pagado" style="margin:0;"></label>
        </div>`}
      <div class="form-row">
        <label>Interés mensual (%)</label>
        <input type="text" inputmode="decimal" name="interesMensual" value="${this.tasa(t)}" placeholder="Ej: 2,12">
        <p class="nota">Sale en tu extracto como tasa mensual o M.V. Déjalo vacío si no lo sabes.</p>
      </div>
      <div class="form-row">
        <label>Moneda</label>
        ${UI.selectHTML('moneda', [{ value: 'COP', label: 'COP (Pesos)' }, { value: 'USD', label: 'USD (Dólares)' }], t?.moneda || 'COP', { bloqueado: !!(t?.compras.length || t?.historialPagos.length) })}
      </div>
      <div class="form-row">
        <label>Cupo total (opcional)</label>
        ${UI.moneyInputHTML('cupo', t?.cupo ?? '', { moneda: t?.moneda })}
      </div>
      <div class="form-row">
        <label>Cuota de manejo (deja en 0 si no tiene)</label>
        ${UI.moneyInputHTML('cuotaManejo', t?.cuotaManejo ?? 0, { moneda: t?.moneda, chips: [] })}
      </div>
      <div class="form-row">
        <label>¿Cuándo se cobra la cuota de manejo?</label>
        ${UI.selectHTML('cuotaManejoModo', [
          { value: 'siempre', label: 'Todos los meses, la use o no' },
          { value: 'si_debe', label: 'Si hago compras o debo cuotas' },
          { value: 'solo_si_usa', label: 'Solo si hago compras ese mes' },
          { value: 'nunca', label: 'Nunca' }
        ], t?.cuotaManejoModo || 'siempre')}
      </div>
      <div class="form-row">
        <label>Notas</label>
        <textarea name="notas" rows="2">${escapeHtml(t?.notas || '')}</textarea>
      </div>
      ${t ? `
        <div class="form-row checkbox-row">
          <input type="checkbox" name="activa" id="tarjeta-activa" ${t.activa ? 'checked' : ''}>
          <label for="tarjeta-activa" style="margin:0;">Tarjeta activa</label>
        </div>` : ''}
    `, {
      boton: t ? 'Guardar' : 'Crear',
      alMontar: (form) => {
        if (t) return;
        // Una tarjeta que ya venía usándose tiene un extracto anterior: hay que saber si falta pagarlo.
        const { diaCorte, diaPago, extractoPagado } = form.elements;
        const fila = form.querySelector('[data-fila=extracto]');
        const preguntar = () => {
          const dia = parseInt(diaCorte.value, 10), pago = parseInt(diaPago.value, 10);
          fila.hidden = !(dia >= 1 && dia <= 31);
          if (fila.hidden) return;
          const corte = DeudasView.ultimoVencimiento(dia);
          fila.querySelector('label').textContent = `Ya pagué el extracto del ${formatDate(corte)}`;
          const [y, m] = corte.split('-').map(Number);
          const mismoMes = dateToISOLocal(fechaDiaMes(y, m - 1, pago));
          const limite = mismoMes > corte ? mismoMes : dateToISOLocal(fechaDiaMes(y, m, pago));
          extractoPagado.checked = !(pago >= 1 && pago <= 31) || limite < todayISO();
        };
        diaCorte.addEventListener('input', preguntar);
        diaPago.addEventListener('input', preguntar);
      },
      guardar: async (fd) => {
        const data = {
          nombre: fd.get('nombre').trim(),
          moneda: fd.get('moneda'),
          diaCorte: parseInt(fd.get('diaCorte'), 10),
          diaPago: parseInt(fd.get('diaPago'), 10) || null,
          interesMensual: parseFloat(fd.get('interesMensual').replace(',', '.')) || null,
          cupo: parseFloat(fd.get('cupo')) || null,
          cuotaManejo: parseFloat(fd.get('cuotaManejo')) || 0,
          cuotaManejoModo: fd.get('cuotaManejoModo'),
          notas: fd.get('notas').trim()
        };
        if (t) {
          await Storage.enviar('PUT', `/tarjetas/${t.id}`, { ...data, activa: fd.get('activa') === 'on' });
          return { aviso: 'Tarjeta actualizada' };
        }
        const creada = await Storage.enviar('POST', '/tarjetas', { ...data, extractoPagado: fd.get('extractoPagado') === 'on' });
        return { aviso: 'Tarjeta agregada', ir: `/tarjetas/${creada.id}` };
      }
    });
  },

  openCompra(t, c) {
    // Con una devolución, cambiar el valor o las cuotas dejaría mal lo que ya se descontó.
    const fijo = !!c && c.devuelto > 0;
    UI.formulario(c ? 'Editar compra' : 'Registrar compra', `
      <div class="form-row">
        <label>Descripción</label>
        <input type="text" name="descripcion" required value="${escapeHtml(c?.descripcion || '')}" placeholder="Ej: Zapatos">
      </div>
      <div class="form-row">
        <label>Monto total</label>
        ${UI.moneyInputHTML('montoTotal', c?.montoTotal ?? '', { moneda: t.moneda, required: true, bloqueado: fijo })}
      </div>
      <div class="form-row inline">
        <div>
          <label>Número de cuotas</label>
          <input type="number" name="cuotas" min="1" required value="${c?.cuotas ?? 1}" ${fijo ? 'readonly' : ''}>
        </div>
        <div>
          <label>Fecha</label>
          <input type="date" name="fecha" required value="${c?.fecha || todayISO()}">
        </div>
      </div>
      ${fijo ? '<p class="nota">Para cambiar el valor o las cuotas, primero deshaz la devolución.</p>' : ''}
      <div class="form-row" data-fila="pagadas">
        <label>¿Cuántas cuotas ya pagaste?</label>
        <input type="number" name="cuotasPagadas" min="0" required value="${c?.cuotasPagadas ?? 0}" ${fijo ? 'readonly' : ''}>
      </div>
      <div class="form-row" data-fila="intereses">
        <label>Intereses</label>
        ${UI.selectHTML('intereses', [
          { value: 'tarjeta', label: 'Los de la tarjeta, desde la 2.ª cuota' },
          { value: 'incluidos', label: 'Ya están incluidos en el monto' },
          { value: 'ninguno', label: 'Sin intereses' }
        ], c?.intereses || 'tarjeta')}
      </div>
      ${c ? '' : '<p class="nota">No descuenta de tus cuentas: queda por pagar en el extracto de la tarjeta.</p>'}
    `, {
      boton: c ? 'Guardar' : 'Registrar',
      alMontar: (form) => {
        const { cuotas, fecha, cuotasPagadas } = form.elements;
        const actualizar = () => {
          form.querySelector('[data-fila=intereses]').hidden = !(parseInt(cuotas.value, 10) > 1);
          if (c) return;
          // Una compra anterior al último extracto pagado ya tiene cuotas cobradas.
          const cobradas = Math.min(this.cuotasCobradas(t, fecha.value || todayISO()), parseInt(cuotas.value, 10) || 1);
          form.querySelector('[data-fila=pagadas]').hidden = !cobradas;
          cuotasPagadas.value = cobradas;
        };
        cuotas.addEventListener('input', actualizar);
        fecha.addEventListener('change', actualizar);
        actualizar();
      },
      guardar: async (fd) => {
        const data = {
          descripcion: fd.get('descripcion').trim(),
          montoTotal: parseFloat(fd.get('montoTotal')),
          cuotas: parseInt(fd.get('cuotas'), 10),
          cuotasPagadas: parseInt(fd.get('cuotasPagadas'), 10) || 0,
          intereses: fd.get('intereses'),
          fecha: fd.get('fecha')
        };
        await Storage.enviar(c ? 'PUT' : 'POST', c ? `/tarjetas/compras/${c.id}` : `/tarjetas/${t.id}/compras`, data);
        return { aviso: c ? 'Compra actualizada' : 'Compra registrada' };
      }
    });
  },

  openPago(t) {
    const { porPagar, deudaTotal } = t.extracto;
    const dinero = (n) => formatMoney(n, t.moneda);
    UI.formulario(porPagar > 0 ? 'Pagar tarjeta' : 'Abonar a la tarjeta', `
      <p class="text-dim mt-0">${escapeHtml(t.nombre)} — ${porPagar > 0 ? `por pagar: ${dinero(porPagar)}` : `debes en total ${dinero(deudaTotal)}`}</p>
      <div class="form-row">
        <label>¿Cuánto ${porPagar > 0 ? 'pagas' : 'abonas'}?</label>
        ${UI.moneyInputHTML('monto', porPagar > 0 ? porPagar : '', { moneda: t.moneda, chips: porPagar > 0 ? [] : undefined, required: true })}
      </div>
      <div class="form-row" data-fila="diferencia" hidden>
        <label>¿Qué pasa con la diferencia?</label>
        ${UI.selectHTML('completo', [{ value: 'si', label: '' }, { value: 'no', label: '' }], 'si')}
      </div>
      <div data-cuenta></div>
      <div class="form-row">
        <label>Fecha</label>
        <input type="date" name="fecha" value="${todayISO()}">
      </div>
    `, {
      boton: porPagar > 0 ? 'Pagar' : 'Abonar',
      alMontar: (form) => {
        UI.bloqueCuenta(form.querySelector('[data-cuenta]'), { moneda: t.moneda, pregunta: '¿Con qué cuenta pagas?' });
        if (porPagar <= 0) return;
        const fila = form.querySelector('[data-fila=diferencia]');
        const { monto, completo } = form.elements;
        monto.addEventListener('change', () => {
          const diferencia = (parseFloat(monto.value) || 0) - porPagar;
          fila.hidden = !diferencia || !monto.value;
          UI.setSelectOptions(fila.querySelector('.custom-select'), [
            { value: 'si', label: 'Nada: así venía en mi extracto' },
            { value: 'no', label: diferencia < 0 ? `Quedo debiendo ${dinero(-diferencia)}` : `Quedan ${dinero(diferencia)} a favor` }
          ], completo.value);
        });
      },
      guardar: async (fd, form) => {
        await Storage.enviar('POST', `/tarjetas/${t.id}/pago`, {
          monto: parseFloat(fd.get('monto')),
          completo: fd.get('completo') === 'si',
          esperado: porPagar, // si el total cambió mientras tanto, el servidor no paga dos veces
          ...UI.leerCuenta(form)
        });
        return { aviso: porPagar > 0 ? `Pago de "${t.nombre}" registrado` : 'Abono registrado' };
      }
    });
  },

  openDevolucion(t, c) {
    const disponible = c.montoTotal - c.devuelto;
    const dinero = (n) => formatMoney(n, t.moneda);
    // Primero baja lo que falta de la compra; lo que ya se había pagado baja el resto de la deuda
    // de la tarjeta, y solo lo que sobre de ahí vuelve a una cuenta.
    const repartir = (monto) => {
      const cancela = Math.min(monto, this.saldo(c));
      const pagado = monto - cancela;
      const sobra = Math.max(0, pagado - Math.max(0, t.extracto.deudaTotal - cancela));
      return { cancela, aTarjeta: pagado - sobra, sobra };
    };
    UI.formulario('Registrar devolución', `
      <p class="text-dim mt-0">${escapeHtml(c.descripcion)} — ${dinero(disponible)}</p>
      <div class="form-row">
        <label>¿Cuánto te devuelven?</label>
        ${UI.moneyInputHTML('monto', disponible, { moneda: t.moneda, chips: [], required: true })}
      </div>
      <p class="nota" data-reparto></p>
      <div class="form-row" data-fila="sobra" hidden>
        <label>¿A dónde va lo que sobra?</label>
        ${UI.selectHTML('cuentaId', [...Storage.cuentasEn(t.moneda).map(a => ({ value: a.id, label: a.nombre })), { value: '', label: 'Dejarlo a favor en la tarjeta' }])}
      </div>
      <div class="form-row">
        <label>Fecha</label>
        <input type="date" name="fecha" value="${todayISO()}">
      </div>
    `, {
      boton: 'Registrar',
      alMontar: (form) => {
        const actualizar = () => {
          const { cancela, aTarjeta, sobra } = repartir(parseFloat(form.elements.monto.value) || 0);
          form.querySelector('[data-reparto]').textContent = [
            cancela > 0 && `${dinero(cancela)} se restan de lo que falta por pagar de esta compra.`,
            aTarjeta > 0 && `${dinero(aTarjeta)} que ya habías pagado se restan del resto de tu deuda con la tarjeta.`,
            sobra > 0 && `${dinero(sobra)} sobran porque no debes nada más.`
          ].filter(Boolean).join(' ');
          form.querySelector('[data-fila=sobra]').hidden = !(sobra > 0);
        };
        form.elements.monto.addEventListener('change', actualizar);
        actualizar();
      },
      guardar: async (fd) => {
        const monto = parseFloat(fd.get('monto'));
        await Storage.enviar('POST', `/tarjetas/${t.id}/devolucion`, {
          compraId: c.id,
          monto,
          cuentaId: repartir(monto).sobra > 0 ? fd.get('cuentaId') || null : null,
          fecha: fd.get('fecha') || todayISO()
        });
        return { aviso: 'Devolución registrada' };
      }
    });
  }
};
