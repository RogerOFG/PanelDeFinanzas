// Cálculo del extracto de una tarjeta de crédito. No toca la base de datos: recibe la tarjeta
// con sus compras y devuelve cuánto se debe hoy, qué incluye y qué vendrá en el próximo corte.
//
// Los cortes se cuentan por mes (año*12 + mes), no por fecha exacta: así, si el banco mueve
// el día de corte, el mes ya liquidado no se vuelve a cobrar.

const centavos = (n) => Math.round(n * 100) / 100;

function mesDe(iso) {
  const [y, m] = iso.split('-').map(Number);
  return y * 12 + m - 1;
}

// Día `dia` del mes `mes`, limitado al último día: el 31 en noviembre es el 30.
function diaEnMes(mes, dia) {
  const y = Math.floor(mes / 12), m = mes % 12;
  const ultimo = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return `${y}-${String(m + 1).padStart(2, '0')}-${String(Math.min(dia, ultimo)).padStart(2, '0')}`;
}

// Mes del corte más reciente en `fecha`; el propio día de corte ya cuenta.
function mesUltimoCorte(diaCorte, fecha) {
  const mes = mesDe(fecha);
  return diaEnMes(mes, diaCorte) > fecha ? mes - 1 : mes;
}

// Primer día de pago después del corte: corte el 22 y pago el 2 → vence el 2 del mes siguiente.
function fechaLimite(mes, { diaCorte, diaPago }) {
  if (!diaPago) return null;
  const mismoMes = diaEnMes(mes, diaPago);
  return mismoMes > diaEnMes(mes, diaCorte) ? mismoMes : diaEnMes(mes + 1, diaPago);
}

// Los pesos se cobran sin centavos.
const redondeo = (moneda) => (moneda === 'USD' ? centavos : Math.round);

// Capital de una compra que falta por pagar y, si se devolvió ya pagada, lo que se pagó de más.
const saldoCompra = (c) => Math.max(0, centavos(c.montoTotal - c.devuelto - c.montoPagado));
const sobraCompra = (c) => Math.max(0, centavos(c.devuelto + c.montoPagado - c.montoTotal));

// Capital que cubren las primeras `pagadas` cuotas de una compra.
function capitalPagado(montoTotal, cuotas, pagadas, moneda) {
  return pagadas >= cuotas ? montoTotal : centavos(redondeo(moneda)(montoTotal / cuotas) * pagadas);
}

function calcularExtracto(t, hoy) {
  const redondear = redondeo(t.moneda);
  const ultimo = mesUltimoCorte(t.diaCorte, hoy);
  const liquidado = mesDe(t.corteLiquidado);
  const avance = t.compras.map(c => ({ c, saldo: saldoCompra(c), pagadas: c.cuotasPagadas }));

  // Cobra un corte sobre lo que dejaron los anteriores.
  const cobrar = (mes) => {
    const corte = diaEnMes(mes, t.diaCorte);
    const previo = diaEnMes(mes - 1, t.diaCorte);
    const cuotas = [];
    for (const a of avance) {
      if (a.c.fecha > corte || a.saldo <= 0) continue;
      // Deshacer una devolución puede dejar saldo sin cuotas: se cobra todo en el siguiente corte.
      const faltan = Math.max(1, a.c.cuotas - a.pagadas);
      const capital = faltan === 1 ? a.saldo : redondear(a.saldo / faltan);
      // La primera cuota no paga intereses; desde la segunda, sobre el capital que falta.
      const interes = a.pagadas > 0 && a.c.intereses === 'tarjeta' ? redondear(a.saldo * (t.interesMensual || 0) / 100) : 0;
      a.saldo = centavos(a.saldo - capital);
      const avanza = a.pagadas < a.c.cuotas ? 1 : 0;
      a.pagadas += avanza;
      cuotas.push({ compraId: a.c.id, numero: a.pagadas, avanza, capital, interes });
    }
    const uso = t.compras.some(c => c.fecha > previo && c.fecha <= corte && c.devuelto < c.montoTotal);
    const cobraManejo = t.cuotaManejoModo === 'siempre' || (uso && t.cuotaManejoModo !== 'nunca')
      || (t.cuotaManejoModo === 'si_debe' && cuotas.length > 0);
    const manejo = cobraManejo ? Number(t.cuotaManejo) || 0 : 0;
    const capital = cuotas.reduce((s, q) => s + q.capital, 0);
    const intereses = cuotas.reduce((s, q) => s + q.interes, 0);
    return { corte, vence: fechaLimite(mes, t), cuotas, capital, intereses, manejo, total: capital + intereses + manejo };
  };

  const cortes = [];
  for (let mes = liquidado + 1; mes <= ultimo; mes++) cortes.push(cobrar(mes));
  const suma = (campo) => redondear(cortes.reduce((s, k) => s + k[campo], 0));
  const cargos = suma('total');
  const porPagar = Math.max(0, redondear(cargos - t.saldoFavor));
  const mesActual = Math.max(ultimo, liquidado);

  // El saldo a favor cubre primero el extracto más viejo; vence el primero que no alcanza a cubrir.
  let credito = t.saldoFavor;
  const descubierto = cortes.find(k => (credito -= k.total) < 0);

  const proximo = cobrar(mesActual + 1);
  proximo.total = Math.max(0, redondear(proximo.total - Math.max(0, t.saldoFavor - cargos)));

  const capitalTotal = t.compras.reduce((s, c) => s + saldoCompra(c), 0);
  return {
    corte: diaEnMes(mesActual, t.diaCorte),
    vence: porPagar > 0 ? (descubierto || { vence: fechaLimite(mesActual, t) }).vence : null,
    porPagar,
    cargos,
    capital: suma('capital'),
    intereses: suma('intereses'),
    manejo: suma('manejo'),
    cortes,
    proximo,
    deudaTotal: Math.max(0, redondear(capitalTotal + suma('intereses') + suma('manejo') - t.saldoFavor))
  };
}

module.exports = { calcularExtracto, sobraCompra, capitalPagado, centavos, mesDe, diaEnMes, mesUltimoCorte };
