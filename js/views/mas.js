const MasView = {
  SECCIONES: [
    { ruta: '/prestamos', titulo: 'Préstamos', icono: ICON_CATEGORIA.prestamos },
    { ruta: '/deudas', titulo: 'Deudas y Suscripciones', icono: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 2l4 4-4 4M3 11V9a4 4 0 014-4h14M7 22l-4-4 4-4M21 13v2a4 4 0 01-4 4H3"/></svg>' },
    { ruta: '/tarjetas', titulo: 'Tarjetas de Crédito', icono: ICON_CARD },
    { ruta: '/historial', titulo: 'Historial mensual', icono: ICON_CALENDAR },
    { ruta: '/ajustes', titulo: 'Ajustes', icono: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06A1.65 1.65 0 004.6 15a1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06A1.65 1.65 0 009 4.6a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06A1.65 1.65 0 0019.4 9c.13.31.2.65.2 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z"/></svg>' }
  ],

  lista(el) {
    el.innerHTML = `
      <nav class="card more-menu" aria-label="Más opciones">
        ${this.SECCIONES.map(s => `
          <a class="more-menu-item" href="#${s.ruta}">
            <span class="more-menu-icon">${s.icono}</span>
            <span style="flex:1;">${s.titulo}</span>
            <span class="fila-chevron">${ICON_CHEVRON}</span>
          </a>`).join('')}
      </nav>`;
  }
};
