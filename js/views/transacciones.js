const CATEGORIAS_GASTO = ['comida', 'transporte', 'renta', 'servicios', 'entretenimiento', 'salud', 'educacion', 'ropa', 'tecnologia', 'hogar', 'juegos', 'regalo', 'prestamo_otorgado', 'otros'];
const CATEGORIAS_INGRESO = ['salario', 'freelance', 'inversiones', 'regalos', 'ventas', 'prestamo_recibido', 'devolucion_prestamo', 'otros'];

// Lunes de la semana actual, en fecha local.
function inicioSemanaISO() {
  const hoy = new Date();
  const dia = hoy.getDay(); // 0 = domingo
  const diff = dia === 0 ? 6 : dia - 1;
  const lunes = new Date(hoy);
  lunes.setDate(hoy.getDate() - diff);
  return dateToISOLocal(lunes);
}

function grupoLabel(fechaISO, hoy, ayer, inicioSemana) {
  if (fechaISO > hoy) return 'Próximos días';
  if (fechaISO === hoy) return 'Hoy';
  if (fechaISO === ayer) return 'Ayer';
  if (fechaISO >= inicioSemana) return 'Esta semana';
  return HistorialView.nombreMes(fechaISO.slice(0, 7));
}

const TransaccionesView = {
  filtro: { cuentaId: '', tipo: '', categoria: '' },
  limite: 100, // filas dibujadas; "Mostrar más" lo amplía

  // De la más nueva a la más vieja; en un mismo día, primero la última que se registró.
  recientes() {
    return Storage.get('transacciones').slice().sort((a, b) => b.fecha.localeCompare(a.fecha) || b.id - a.id);
  },

  esDeCuenta(t, cuentaId) {
    return String(t.cuentaId) === String(cuentaId) || String(t.cuentaDestinoId) === String(cuentaId);
  },

  lista(el) {
    const cuentas = Storage.get('cuentas');
    const todas = this.recientes();
    if (!cuentas.length && !todas.length) {
      el.innerHTML = `
        <div class="empty-state card">
          <p>Crea al menos una cuenta antes de registrar transacciones.</p>
          <a class="btn" href="#/cuentas">Ir a Cuentas</a>
        </div>`;
      return;
    }

    const f = this.filtro;
    // Si la cuenta filtrada se eliminó, el filtro quedaría aplicado sin verse en pantalla.
    if (!cuentas.some(c => String(c.id) === String(f.cuentaId))) f.cuentaId = '';
    const categorias = [...new Set([...CATEGORIAS_GASTO, ...CATEGORIAS_INGRESO, ...todas.map(t => t.categoria).filter(Boolean)])].sort();
    const filtradas = todas.filter(t => (!f.cuentaId || this.esDeCuenta(t, f.cuentaId)) && (!f.tipo || t.tipo === f.tipo) && (!f.categoria || t.categoria === f.categoria));

    const hoy = todayISO();
    const ayerDate = new Date();
    ayerDate.setDate(ayerDate.getDate() - 1);
    const ayer = dateToISOLocal(ayerDate);
    const inicioSemana = inicioSemanaISO();
    let grupoActual = null;
    const filas = filtradas.slice(0, this.limite).map(t => {
      const grupo = grupoLabel(t.fecha, hoy, ayer, inicioSemana);
      const divisor = grupo === grupoActual ? '' : `<div class="tx-month-divider">${grupo}</div>`;
      grupoActual = grupo;
      return divisor + UI.filaTx(t, f.cuentaId);
    }).join('');

    el.innerHTML = `
      <div class="section-header">
        <div class="text-dim">${plural(filtradas.length, 'movimiento', 'movimientos')}${f.cuentaId || f.tipo || f.categoria ? ' · <button class="link-btn" data-limpiar>Quitar filtros</button>' : ''}</div>
        <button class="btn" data-nueva>+ Nueva transacción</button>
      </div>
      <div class="filters">
        ${UI.selectHTML('cuentaId', [{ value: '', label: 'Todas las cuentas' }, ...cuentas.map(c => ({ value: c.id, label: c.nombre }))], f.cuentaId)}
        ${UI.selectHTML('tipo', [
          { value: '', label: 'Todos los tipos' },
          { value: 'ingreso', label: 'Ingresos' },
          { value: 'gasto', label: 'Gastos' },
          { value: 'transferencia', label: 'Transferencias' }
        ], f.tipo)}
        ${UI.selectHTML('categoria', [{ value: '', label: 'Todas las categorías' }, ...categorias.map(c => ({ value: c, label: formatCategoria(c) }))], f.categoria)}
      </div>
      ${filas ? `<div class="tx-list">${filas}</div>` : '<div class="empty-state card">No hay transacciones con este filtro.</div>'}
      ${filtradas.length > this.limite ? `<button class="btn secondary ancho" data-mas>Mostrar más (quedan ${FMT_ENTERO.format(filtradas.length - this.limite)})</button>` : ''}
    `;

    UI.initSelects(el);
    el.querySelectorAll('.filters input[type=hidden]').forEach(i => { i.onchange = () => { f[i.name] = i.value; App.redibujar(); }; });
    el.querySelector('[data-nueva]').onclick = () => this.openForm();
    const limpiar = el.querySelector('[data-limpiar]');
    if (limpiar) limpiar.onclick = () => { this.filtro = { cuentaId: '', tipo: '', categoria: '' }; App.redibujar(); };
    const mas = el.querySelector('[data-mas]');
    if (mas) mas.onclick = () => { this.limite += 200; App.redibujar(); };
  },

  // De dónde salió un movimiento que no se escribió a mano, y qué pasa allá si se elimina.
  origen(id) {
    const es = (x) => String(x.transaccionId) === String(id);
    const hallar = (coleccion, pagos) => Storage.get(coleccion).find(x => (x[pagos] || []).some(es));

    const deuda = hallar('deudas', 'historialPagos');
    if (deuda) return { nombre: deuda.nombre, ruta: `/deudas/${deuda.id}`, alBorrar: `El pago de "${deuda.nombre}" también se borra y vuelve a quedar pendiente.` };

    const miembro = hallar('miembros', 'pagos');
    if (miembro) return { nombre: `${miembro.nombre} — ${Storage.find('deudas', miembro.deudaId)?.nombre || ''}`, ruta: `/deudas/${miembro.deudaId}/miembros/${miembro.id}`, alBorrar: `El pago de ${miembro.nombre} también se borra y vuelve a quedar pendiente.` };

    const abonado = hallar('prestamos', 'pagos');
    if (abonado) return { nombre: `Préstamo — ${abonado.contraparte}`, ruta: `/prestamos/${abonado.id}`, alBorrar: `El abono al préstamo de ${abonado.contraparte} también se borra.` };

    const prestamo = Storage.get('prestamos').find(es);
    if (prestamo) return { nombre: `Préstamo — ${prestamo.contraparte}`, ruta: `/prestamos/${prestamo.id}`, alBorrar: `El préstamo de ${prestamo.contraparte} se conserva, pero solo como registro.` };

    const tarjeta = hallar('tarjetas', 'historialPagos');
    if (tarjeta) return { nombre: tarjeta.nombre, ruta: `/tarjetas/${tarjeta.id}`, alBorrar: `El pago de "${tarjeta.nombre}" se deshace y vuelves a deberlo.` };

    for (const t of Storage.get('tarjetas')) {
      const compra = t.compras.find(c => c.devoluciones.some(es));
      if (compra) return { nombre: `Devolución — ${compra.descripcion}`, ruta: `/tarjetas/${t.id}/compras/${compra.id}`, alBorrar: `La devolución se mantiene, pero el dinero queda a favor en "${t.nombre}" en vez de en la cuenta.` };
    }

    const meta = hallar('metas', 'aportes');
    if (meta) return { nombre: `Meta — ${meta.nombre}`, ruta: `/metas/${meta.id}`, alBorrar: `También se descuenta de lo ahorrado en "${meta.nombre}".` };
    return null;
  },

  detalle(el, id) {
    const t = Storage.find('transacciones', id);
    if (!t) return false;
    const cuenta = Storage.find('cuentas', t.cuentaId);
    const destino = t.tipo === 'transferencia' ? Storage.find('cuentas', t.cuentaDestinoId) : null;
    const origen = this.origen(t.id);
    const enlaceCuenta = (c) => c ? `<a class="enlace" href="#/cuentas/${c.id}">${escapeHtml(c.nombre)}</a>` : 'Cuenta eliminada';
    const signo = t.tipo === 'ingreso' ? '+' : t.tipo === 'gasto' ? '-' : '';
    const estilo = t.categoria === 'ahorro' ? 'transferencia' : t.tipo;

    el.innerHTML = `
      <div class="detail-header-card">
        <div class="tx-icon ${estilo}">${t.categoria === 'ahorro' ? ICON_META : ICON_TIPO[t.tipo]}</div>
        <div style="flex:1;min-width:0;">
          <div class="detail-header-name">${escapeHtml(t.descripcion || formatCategoria(t.categoria) || TIPO_MOVIMIENTO_LABELS[t.tipo])}</div>
          <div class="detail-header-price tx-amount ${estilo}" style="text-align:left;">${signo}${formatMoney(t.monto, cuenta?.moneda)}</div>
        </div>
      </div>

      <div class="card seccion">
        ${UI.dato(ICON_STATUS, 'Tipo', TIPO_MOVIMIENTO_LABELS[t.tipo])}
        ${UI.dato(ICON_CALENDAR, 'Fecha', formatDate(t.fecha))}
        ${t.categoria ? UI.dato(ICON_CATEGORIA[t.categoria] || ICON_DOTS, 'Categoría', escapeHtml(formatCategoria(t.categoria))) : ''}
        ${UI.dato(ICON_WALLET, t.tipo === 'transferencia' ? 'Sale de' : 'Cuenta', enlaceCuenta(cuenta))}
        ${t.tipo === 'transferencia' ? UI.dato(ICON_WALLET, 'Llega a', enlaceCuenta(destino)) : ''}
        ${destino && cuenta && destino.moneda !== cuenta.moneda ? UI.dato(ICON_TREND_UP, 'Llegaron', formatMoney(t.montoDestino ?? t.monto, destino.moneda)) : ''}
        ${origen ? UI.dato(ICON_NOTE, 'Viene de', `<a class="enlace" href="#${origen.ruta}">${escapeHtml(origen.nombre)}</a>`) : ''}
      </div>

      <div class="detail-actions">
        <button class="btn secondary" data-borrar>${ICON_TRASH} Eliminar</button>
        <button class="btn" data-editar>${ICON_EDIT} Editar</button>
      </div>
    `;

    el.querySelector('[data-editar]').onclick = () => this.openForm(t.id);
    el.querySelector('[data-borrar]').onclick = () => {
      const saldos = destino ? 'El dinero vuelve a la cuenta de origen.' : cuenta ? `El saldo de ${cuenta.nombre} se corrige.` : '';
      UI.confirmAction(`¿Eliminar este movimiento? ${saldos} ${origen ? origen.alBorrar : ''}`.trim(), async () => {
        await Storage.enviar('DELETE', `/transacciones/${t.id}`);
        return { aviso: 'Movimiento eliminado', volver: true };
      });
    };
  },

  // `inicial`: { tipo, cuentaId } con que se abre un movimiento nuevo.
  openForm(id, inicial = {}) {
    const tx = id ? Storage.find('transacciones', id) : null;
    const cuentas = Storage.get('cuentas');
    if (!cuentas.length) {
      App.ir('/cuentas');
      UI.toast('Primero crea una cuenta para poder registrar movimientos', 'warn');
      return;
    }
    // El de un pago (deuda, tarjeta, meta…) no puede cambiar de tipo ni de moneda.
    const vinculada = !!tx && !!this.origen(tx.id);
    const moneda = vinculada && Storage.find('cuentas', tx.cuentaId)?.moneda;
    const cuentaOpts = (moneda ? Storage.cuentasEn(moneda) : cuentas).map(c => ({ value: c.id, label: accountLabel(c) }));
    // Al editar un movimiento de una cuenta eliminada se conserva sin cuenta: elegir otra movería su saldo.
    const eliminada = { value: '', label: '— (cuenta eliminada)' };
    const origenOpts = tx && !tx.cuentaId ? [eliminada, ...cuentaOpts] : cuentaOpts;
    const destinoOpts = tx?.tipo === 'transferencia' && !tx.cuentaDestinoId ? [eliminada, ...cuentaOpts] : cuentaOpts;
    const enPesos = Storage.cuentasEn('COP')[0] || cuentas[0];
    const origenInicial = tx ? (tx.cuentaId ?? '') : inicial.cuentaId || enPesos.id;
    const destinoInicial = tx?.tipo === 'transferencia' ? (tx.cuentaDestinoId ?? '') : cuentaOpts.find(c => String(c.value) !== String(origenInicial))?.value;
    const tipoInicial = tx?.tipo || inicial.tipo || 'gasto';
    const opcionesCategoria = (tipo) => {
      const lista = tipo === 'ingreso' ? CATEGORIAS_INGRESO : CATEGORIAS_GASTO;
      // Las que asigna la app (tarjeta, préstamos, miembros...) no están en la lista: sin esto, guardar las cambiaba por la primera.
      const propia = tx?.categoria && tx.tipo === tipo && !lista.includes(tx.categoria) ? [tx.categoria] : [];
      return [...propia, ...lista].map(c => ({ value: c, label: formatCategoria(c) }));
    };

    UI.formulario(tx ? 'Editar transacción' : 'Nueva transacción', `
      <div class="form-row">
        <label>Tipo</label>
        ${UI.selectHTML('tipo', [
          { value: 'gasto', label: 'Gasto' },
          { value: 'ingreso', label: 'Ingreso' },
          { value: 'transferencia', label: 'Transferencia entre cuentas' }
        ], tipoInicial, { bloqueado: vinculada })}
      </div>
      <div class="form-row">
        <label>Cuenta</label>
        ${UI.selectHTML('cuentaId', origenOpts, origenInicial)}
      </div>
      <div class="form-row" data-fila="destino">
        <label>Cuenta destino</label>
        ${UI.selectHTML('cuentaDestinoId', destinoOpts, destinoInicial)}
      </div>
      <div class="form-row" data-fila="monto">
        <label data-rotulo>Monto</label>
        ${UI.moneyInputHTML('monto', tx?.monto ?? '', { required: true })}
      </div>
      <div class="form-row" data-fila="llega">
        <label data-rotulo>Monto que llega</label>
        ${UI.moneyInputHTML('montoDestino', tx?.montoDestino ?? '', { chips: [] })}
        <p class="nota" data-tasa></p>
      </div>
      <div class="form-row" data-fila="categoria">
        <label>Categoría</label>
        ${UI.selectHTML('categoria', opcionesCategoria(tipoInicial), tx?.categoria)}
      </div>
      <div class="form-row">
        <label>Descripción</label>
        <input type="text" name="descripcion" placeholder="Opcional" value="${escapeHtml(tx?.descripcion || '')}">
      </div>
      <div class="form-row">
        <label>Fecha</label>
        <input type="date" name="fecha" value="${tx?.fecha || todayISO()}">
      </div>
    `, {
      alMontar: (form) => {
        const { tipo, cuentaId, cuentaDestinoId, monto, montoDestino } = form.elements;
        const fila = (nombre) => form.querySelector(`[data-fila=${nombre}]`);
        let escrito = !!tx?.montoDestino; // ya no se recalcula si lo escribió a mano

        const actualizar = () => {
          const origen = Storage.find('cuentas', cuentaId.value);
          const destino = tipo.value === 'transferencia' ? Storage.find('cuentas', cuentaDestinoId.value) : null;
          const cambia = !!origen && !!destino && origen.moneda !== destino.moneda;
          fila('destino').hidden = tipo.value !== 'transferencia';
          fila('categoria').hidden = tipo.value === 'transferencia';
          fila('llega').hidden = !cambia;
          fila('monto').querySelector('.money-input').dataset.moneda = origen?.moneda || 'COP';
          fila('monto').querySelector('[data-rotulo]').textContent = cambia ? `Monto que sale de ${origen.nombre}` : 'Monto';
          if (!cambia) return;

          const llega = fila('llega').querySelector('.money-input');
          llega.dataset.moneda = destino.moneda;
          fila('llega').querySelector('[data-rotulo]').textContent = `Monto que llega a ${destino.nombre}`;
          const sale = parseFloat(monto.value) || 0;
          if (!escrito) {
            const tasa = Storage.get('config').tasaCambio;
            UI.ponerMonto(llega, !sale ? '' : destino.moneda === 'USD' ? Math.round(sale / tasa * 100) / 100 : Math.round(sale * tasa));
          }
          const entra = parseFloat(montoDestino.value) || 0;
          const pesos = destino.moneda === 'USD' ? sale / entra : entra / sale;
          fila('llega').querySelector('[data-tasa]').textContent = !sale || !entra ? ''
            : `A ${formatMoney(pesos, 'COP')} por dólar. ${escrito ? '' : 'Es la tasa del día: cámbialo por lo que de verdad llegó.'}`;
        };
        tipo.addEventListener('change', () => UI.setSelectOptions(fila('categoria').querySelector('.custom-select'), opcionesCategoria(tipo.value)));
        // En captura, para saberlo antes de que el campo avise su cambio y se vuelva a calcular encima.
        fila('llega').addEventListener('input', () => { escrito = true; }, true);
        form.addEventListener('change', actualizar);
        actualizar();
      },
      guardar: async (fd) => {
        const tipo = fd.get('tipo');
        const esTransferencia = tipo === 'transferencia';
        if (esTransferencia && fd.get('cuentaId') && fd.get('cuentaId') === fd.get('cuentaDestinoId')) throw new Error('La cuenta destino debe ser distinta de la de origen');
        const data = {
          tipo,
          cuentaId: fd.get('cuentaId') || null,
          cuentaDestinoId: esTransferencia ? fd.get('cuentaDestinoId') || null : null,
          monto: parseFloat(fd.get('monto')),
          montoDestino: esTransferencia ? parseFloat(fd.get('montoDestino')) || null : null,
          categoria: esTransferencia ? null : fd.get('categoria'),
          descripcion: fd.get('descripcion').trim(),
          fecha: fd.get('fecha') || todayISO()
        };
        await Storage.enviar(tx ? 'PUT' : 'POST', `/transacciones${tx ? `/${tx.id}` : ''}`, data);
        return { aviso: tx ? 'Movimiento actualizado' : `${TIPO_MOVIMIENTO_LABELS[tipo]} registrad${tipo === 'transferencia' ? 'a' : 'o'}` };
      }
    });
  }
};
