const HistorialView = {
  filtro: 'todos',
  modo: 'monto', // 'monto' | 'porcentaje' — cómo se muestran los datos de categorías

  nombreMes(ym) {
    const [year, month] = ym.split('-').map(Number);
    return mayuscula(new Date(year, month - 1, 1).toLocaleDateString('es-CO', { month: 'long', year: 'numeric' }));
  },

  nombreMesCorto(ym) {
    const [year, month] = ym.split('-').map(Number);
    return new Date(year, month - 1, 1).toLocaleDateString('es-CO', { month: 'long' });
  },

  mesAnterior(ym) {
    const [year, month] = ym.split('-').map(Number);
    return dateToISOLocal(new Date(year, month - 2, 1)).slice(0, 7);
  },

  diasDelMes(ym) {
    const [year, month] = ym.split('-').map(Number);
    return new Date(year, month, 0).getDate();
  },

  // Agrupa todas las transacciones por mes (YYYY-MM). Cada categoría guarda por
  // separado cuánto fue ingreso y cuánto gasto, para poder mostrar la barra
  // ganancia/pérdida de cada una en el detalle.
  agruparPorMes() {
    const meses = {};
    Storage.get('transacciones').forEach(t => {
      const ym = t.fecha.slice(0, 7);
      const m = meses[ym] ||= { ym, ingresos: 0, gastos: 0, ahorro: 0, cantidadMovimientos: 0, categorias: {} };
      const monto = toBaseCurrency(t.monto, Storage.find('cuentas', t.cuentaId)?.moneda);
      m.cantidadMovimientos++;

      if (t.categoria === 'ahorro') m.ahorro += t.tipo === 'gasto' ? monto : -monto;
      if (t.tipo === 'transferencia' || SIN_ESTADISTICA.includes(t.categoria)) return;
      if (t.tipo === 'ingreso') m.ingresos += monto;
      else m.gastos += monto;

      if (!t.categoria) return;
      const c = m.categorias[t.categoria] ||= { categoria: t.categoria, totalIngreso: 0, totalGasto: 0, cantidad: 0 };
      c.cantidad++;
      if (t.tipo === 'ingreso') c.totalIngreso += monto;
      else c.totalGasto += monto;
    });
    return Object.values(meses).sort((a, b) => b.ym.localeCompare(a.ym));
  },

  // Categorías de un mes, de la que más movió a la que menos.
  categorias(m) {
    return Object.values(m.categorias).map(c => ({ ...c, total: c.totalIngreso + c.totalGasto })).sort((a, b) => b.total - a.total);
  },

  conSigno(monto) {
    return `${monto >= 0 ? '+' : '-'}${formatMoney(Math.abs(monto), 'COP')}`;
  },

  lista(el) {
    const mesActual = todayISO().slice(0, 7);
    const meses = this.agruparPorMes().filter(m => {
      const balance = m.ingresos - m.gastos;
      return this.filtro === 'ganancia' ? balance >= 0 : this.filtro === 'perdida' ? balance < 0 : true;
    });

    const fila = (m) => {
      const balance = m.ingresos - m.gastos;
      const categorias = this.categorias(m);
      const total = categorias.reduce((s, c) => s + c.total, 0);
      return `
        <a class="debt-item month-card ${m.ym === mesActual ? 'current' : ''}" href="#/historial/${m.ym}">
          <div class="debt-item-top">
            <div class="debt-icon" style="background:color-mix(in srgb, var(--accent-3) 16%, transparent);color:var(--accent-3);">${ICON_CALENDAR}</div>
            <div class="debt-item-body">
              <div class="debt-item-name">${this.nombreMes(m.ym)}</div>
              <div class="debt-item-sub">${plural(m.cantidadMovimientos, 'movimiento', 'movimientos')}</div>
            </div>
            <span class="fila-chevron">${ICON_CHEVRON}</span>
          </div>
          <div class="mini-stats-3">
            <div class="mini-stat">
              <div class="mini-stat-label">Ingresos</div>
              <div class="mini-stat-value sm pos">+${formatMoney(m.ingresos, 'COP')}</div>
            </div>
            <div class="mini-stat">
              <div class="mini-stat-label">Gastos</div>
              <div class="mini-stat-value sm neg">-${formatMoney(m.gastos, 'COP')}</div>
            </div>
            <div class="mini-stat">
              <div class="mini-stat-label">Balance neto</div>
              <div class="mini-stat-value sm ${balance >= 0 ? 'pos' : 'neg'}">${this.conSigno(balance)}</div>
            </div>
          </div>
          ${categorias.length ? `
            <div class="month-card-cats">
              <span class="text-dim" style="font-size:11.5px;flex-shrink:0;">Top categorías</span>
              <div class="cat-chip-row">
                ${categorias.slice(0, 3).map(c => `<span class="cat-chip">${ICON_CATEGORIA[c.categoria] || ICON_DOTS} ${escapeHtml(formatCategoria(c.categoria))} <strong>${total ? Math.round((c.total / total) * 100) : 0}%</strong></span>`).join('')}
              </div>
            </div>` : ''}
        </a>`;
    };

    el.innerHTML = `
      <div class="chip-tabs">
        ${[['todos', 'Todos'], ['ganancia', 'Ganancias'], ['perdida', 'Pérdidas']].map(([valor, texto]) => `<button class="chip-tab ${this.filtro === valor ? 'active' : ''}" data-filtro="${valor}">${texto}</button>`).join('')}
      </div>
      ${meses.length ? `<div class="debt-list">${meses.map(fila).join('')}</div>`
        : `<div class="empty-state card">${this.filtro === 'todos' ? 'Aún no tienes movimientos.' : 'Sin meses con este filtro.'}</div>`}
    `;
    el.querySelectorAll('[data-filtro]').forEach(b => { b.onclick = () => { this.filtro = b.dataset.filtro; App.redibujar(); }; });
  },

  detalle(el, ym) {
    const todos = this.agruparPorMes();
    const m = todos.find(x => x.ym === ym);
    if (!m) {
      // Al empezar el mes todavía no hay movimientos, pero el Resumen ya enlaza aquí.
      if (ym !== todayISO().slice(0, 7)) return false;
      el.innerHTML = '<div class="empty-state card">Aún no hay movimientos este mes.</div>';
      return this.nombreMes(ym);
    }
    const anterior = todos.find(x => x.ym === this.mesAnterior(ym));
    const balance = m.ingresos - m.gastos;
    // En el mes en curso se promedia por los días transcurridos, no por los que faltan.
    const dias = ym === todayISO().slice(0, 7) ? Number(todayISO().slice(8)) : this.diasDelMes(ym);
    const promedio = balance / dias;

    const comparar = (actual, previo, subirEsBueno) => {
      if (!previo) return '';
      const v = Math.round(((actual - previo) / previo) * 100);
      return `<span class="month-stat-compare ${(subirEsBueno ? v >= 0 : v <= 0) ? 'pos' : 'neg'}">${v >= 0 ? '↑' : '↓'} ${Math.abs(v)}% vs ${this.nombreMesCorto(anterior.ym)}</span>`;
    };

    // Los porcentajes son sobre el total categorizado del mes.
    const categorias = this.categorias(m);
    const total = categorias.reduce((s, c) => s + c.total, 0);
    const pct = (monto) => total ? (monto / total) * 100 : 0;
    const texto = (monto) => this.modo === 'monto' ? formatMoney(monto, 'COP') : `${pct(monto).toFixed(1)}%`;

    const filaCategoria = (c) => {
      const color = CATEGORIA_COLOR[c.categoria] || 'var(--accent-2)';
      const ancho = Math.max(pct(c.total), 1);
      const partes = [['green', c.totalIngreso], ['red', c.totalGasto]].filter(([, monto]) => monto > 0);
      return `
        <div class="cat-row">
          <div class="debt-icon" style="width:38px;height:38px;border-radius:12px;background:color-mix(in srgb, ${color} 16%, transparent);color:${color};">${ICON_CATEGORIA[c.categoria] || ICON_DOTS}</div>
          <div class="cat-row-body">
            <div class="cat-row-name">${escapeHtml(formatCategoria(c.categoria))}</div>
            <div class="cat-bar" style="width:${ancho}%;">${partes.map(([tono, monto]) => `<div class="cat-bar-seg ${tono}" style="width:${(monto / c.total) * 100}%;"></div>`).join('')}</div>
            <div class="cat-bar-labels" style="width:${ancho}%;">${partes.map(([tono, monto]) => `<span class="lbl ${tono}" style="flex-basis:${(monto / c.total) * 100}%;">${texto(monto)}</span>`).join('')}</div>
          </div>
          <div class="cat-row-right">
            <div class="cat-row-amount">${texto(c.total)}</div>
            <div class="cat-row-count">${plural(c.cantidad, 'registro', 'registros')}</div>
          </div>
        </div>`;
    };

    el.innerHTML = `
      <p class="text-dim mt-0">${plural(m.cantidadMovimientos, 'movimiento', 'movimientos')}</p>
      <div class="month-stats-grid">
        <div class="month-stat-card ingresos">
          <div class="month-stat-label">Ingresos</div>
          <div class="month-stat-value">${formatMoney(m.ingresos, 'COP')}</div>
          ${comparar(m.ingresos, anterior?.ingresos, true)}
          <div class="month-stat-badge">${ICON_ARROW_UP_RIGHT}</div>
        </div>
        <div class="month-stat-card gastos">
          <div class="month-stat-label">Gastos</div>
          <div class="month-stat-value">${formatMoney(m.gastos, 'COP')}</div>
          ${comparar(m.gastos, anterior?.gastos, false)}
          <div class="month-stat-badge">${ICON_ARROW_DOWN}</div>
        </div>
      </div>

      <div class="card month-balance-row">
        <div class="month-balance-item">
          <div class="debt-icon" style="width:36px;height:36px;border-radius:11px;background:color-mix(in srgb, var(--accent) 16%, transparent);color:var(--accent);">${ICON_WALLET}</div>
          <div>
            <div class="mini-stat-label" style="margin-bottom:2px;">Balance del mes</div>
            <div class="mini-stat-value sm ${balance >= 0 ? 'pos' : 'neg'}">${this.conSigno(balance)}</div>
          </div>
        </div>
        <div class="month-balance-divider"></div>
        <div class="month-balance-item">
          <div class="debt-icon" style="width:36px;height:36px;border-radius:11px;background:color-mix(in srgb, var(--accent-2) 16%, transparent);color:var(--accent-2);">${ICON_TREND_UP}</div>
          <div>
            <div class="mini-stat-label" style="margin-bottom:2px;">Promedio diario</div>
            <div class="mini-stat-value sm ${promedio >= 0 ? 'pos' : 'neg'}">${this.conSigno(promedio)}</div>
          </div>
        </div>
      </div>
      ${m.ahorro ? `<p class="nota">${m.ahorro > 0 ? `Además apartaste ${formatMoney(m.ahorro, 'COP')} para tus metas (no cuenta como gasto).` : `Además retiraste ${formatMoney(-m.ahorro, 'COP')} de tus metas (no cuenta como ingreso).`}</p>` : ''}

      <div class="section-header" style="margin-top:22px;">
        <span class="section-title">Categorías del mes</span>
        <div class="cat-legend">
          <span class="legend-dot" style="background:var(--accent);"></span>Ingresos
          <span class="legend-dot" style="background:var(--danger);"></span>Gastos
        </div>
      </div>

      <div class="seg-toggle">
        <button class="seg-btn ${this.modo === 'monto' ? 'active' : ''}" data-modo="monto">Monto</button>
        <button class="seg-btn ${this.modo === 'porcentaje' ? 'active' : ''}" data-modo="porcentaje">Porcentaje</button>
      </div>

      ${categorias.length ? `<div class="card cat-list">${categorias.map(filaCategoria).join('')}</div>` : '<div class="empty-state card">Sin categorías registradas este mes.</div>'}
    `;
    el.querySelectorAll('[data-modo]').forEach(b => { b.onclick = () => { this.modo = b.dataset.modo; App.redibujar(); }; });
    return this.nombreMes(ym);
  }
};
