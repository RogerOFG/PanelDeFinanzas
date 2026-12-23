const pool = require('../db');
const { crearRouter, exigirMonto, exigirCuenta, noEncontrado, hoyBogota } = require('../util');
const { centavos } = require('../extracto');
const { deshacerPago } = require('./tarjetas');
const { sumarAMeta } = require('./metas');
const { enTransaccion } = pool;
const router = crearRouter();

const SELECT_FIELDS = `id, cuenta_id AS "cuentaId", cuenta_destino_id AS "cuentaDestinoId", tipo, monto,
  monto_destino AS "montoDestino", categoria, descripcion, fecha::date::text AS fecha`;

// Aplica el movimiento a los saldos; con `signo` -1 lo deshace.
async function mover(client, tx, signo = 1) {
  const sumar = (id, monto) => client.query(`UPDATE cuentas SET saldo = saldo + $1 WHERE id=$2;`, [signo * monto, id]);
  if (tx.cuentaId) await sumar(tx.cuentaId, tx.tipo === 'ingreso' ? tx.monto : -tx.monto);
  if (tx.tipo === 'transferencia' && tx.cuentaDestinoId) await sumar(tx.cuentaDestinoId, tx.montoDestino ?? tx.monto);
}

// Valida el movimiento y devuelve sus datos listos para guardar. `previa` es el que se está editando:
// si su cuenta fue eliminada puede seguir sin ella, porque ya no mueve ningún saldo.
async function validar(client, body, usuarioId, previa = {}) {
  const { tipo } = body;
  if (!['ingreso', 'gasto', 'transferencia'].includes(tipo)) throw new Error('Elige si es un ingreso, un gasto o una transferencia');
  const tx = {
    tipo, monto: exigirMonto(body.monto), montoDestino: null,
    cuentaId: body.cuentaId || null, cuentaDestinoId: tipo === 'transferencia' ? body.cuentaDestinoId || null : null,
    categoria: body.categoria || null, descripcion: body.descripcion || null, fecha: body.fecha || previa.fecha || hoyBogota()
  };
  const sinOrigen = !tx.cuentaId && previa.id && !previa.cuentaId;
  const sinDestino = !tx.cuentaDestinoId && previa.tipo === 'transferencia' && !previa.cuentaDestinoId;
  const origen = sinOrigen ? null : await exigirCuenta(client, tx.cuentaId, usuarioId);
  if (tipo === 'transferencia') {
    if (!sinDestino && String(tx.cuentaId) === String(tx.cuentaDestinoId)) throw new Error('La cuenta destino debe ser distinta');
    const destino = sinDestino ? null : await exigirCuenta(client, tx.cuentaDestinoId, usuarioId);
    // Entre monedas el banco decide la tasa: se guarda lo que realmente llegó.
    if (!origen || !destino) tx.montoDestino = previa.montoDestino;
    else if (origen.moneda !== destino.moneda) tx.montoDestino = exigirMonto(body.montoDestino, `El monto que llega en ${destino.moneda}`);
  }
  return { tx, origen };
}

async function estaVinculada(client, id) {
  const tablas = ['deuda_pagos', 'pagos_miembro', 'prestamo_pagos', 'prestamos', 'pagos_tarjeta', 'devoluciones_tarjeta', 'meta_aportes'];
  const { rows } = await client.query(`${tablas.map(t => `SELECT 1 FROM ${t} WHERE transaccion_id=$1`).join(' UNION ALL ')} LIMIT 1;`, [id]);
  return !!rows[0];
}

router.get('/', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${SELECT_FIELDS} FROM transacciones WHERE usuario_id = $1 ORDER BY fecha DESC, id DESC;`,
    [req.usuario.id]
  );
  res.json(rows);
});

router.post('/', async (req, res) => {
  res.status(201).json(await enTransaccion(async (client) => {
    const { tx } = await validar(client, req.body, req.usuario.id);
    await mover(client, tx);
    const { rows } = await client.query(
      `INSERT INTO transacciones (usuario_id, cuenta_id, cuenta_destino_id, tipo, monto, monto_destino, categoria, descripcion, fecha)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING ${SELECT_FIELDS};`,
      [req.usuario.id, tx.cuentaId, tx.cuentaDestinoId, tx.tipo, tx.monto, tx.montoDestino, tx.categoria, tx.descripcion, tx.fecha]
    );
    return rows[0];
  }));
});

router.put('/:id', async (req, res) => {
  const id = req.params.id;
  const uid = req.usuario.id;
  res.json(await enTransaccion(async (client) => {
    const existente = await client.query(`SELECT ${SELECT_FIELDS} FROM transacciones WHERE id=$1 AND usuario_id=$2 FOR UPDATE;`, [id, uid]);
    const previa = existente.rows[0];
    if (!previa) throw noEncontrado('Transacción no encontrada');
    const { tx, origen } = await validar(client, req.body, uid, previa);

    const antes = origen && previa.cuentaId ? await exigirCuenta(client, previa.cuentaId, uid) : null;
    if ((tx.tipo !== previa.tipo || (antes && antes.moneda !== origen.moneda)) && await estaVinculada(client, id)) {
      throw new Error('Este movimiento viene de una deuda, un préstamo, una tarjeta o una meta: no puede cambiar de tipo ni de moneda');
    }

    await mover(client, previa, -1);
    await mover(client, tx);
    const { rows } = await client.query(
      `UPDATE transacciones SET cuenta_id=$1, cuenta_destino_id=$2, tipo=$3, monto=$4, monto_destino=$5, categoria=$6, descripcion=$7, fecha=$8
       WHERE id=$9 RETURNING ${SELECT_FIELDS};`,
      [tx.cuentaId, tx.cuentaDestinoId, tx.tipo, tx.monto, tx.montoDestino, tx.categoria, tx.descripcion, tx.fecha, id]
    );

    // Lo que se registró con esta transacción sigue su nueva fecha, monto y cuenta.
    const diff = centavos(tx.monto - previa.monto);
    const seguir = (tabla, columna) => client.query(
      `UPDATE ${tabla} SET fecha=$1, monto=$2, cuenta_id=$3 WHERE transaccion_id=$4 RETURNING ${columna};`, [tx.fecha, tx.monto, tx.cuentaId, id]);
    for (const r of (await seguir('deuda_pagos', 'deuda_id')).rows) {
      await client.query(`UPDATE deudas SET monto_pagado = monto_pagado + $1 WHERE id=$2;`, [diff, r.deuda_id]);
    }
    await seguir('pagos_miembro', 'id');
    for (const r of (await seguir('prestamo_pagos', 'prestamo_id')).rows) {
      await client.query(`UPDATE prestamos SET monto_pagado = monto_pagado + $1, completado = (monto_pagado + $1) >= monto WHERE id=$2;`, [diff, r.prestamo_id]);
    }
    // Si es el movimiento original de un préstamo, el préstamo sigue el nuevo monto y la nueva cuenta.
    await client.query(
      `UPDATE prestamos SET cuenta_id=$1, monto = monto + $2, completado = monto_pagado >= monto + $2 WHERE transaccion_id=$3;`,
      [tx.cuentaId, diff, id]
    );
    for (const r of (await seguir('pagos_tarjeta', 'id, tarjeta_id, detalle')).rows) {
      // Si el pago cerró el extracto completo, el nuevo monto es lo que decía el banco: no queda nada pendiente.
      if (!r.detalle || r.detalle.completo) continue;
      await client.query(`UPDATE tarjetas_credito SET saldo_favor = saldo_favor + $1 WHERE id=$2;`, [diff, r.tarjeta_id]);
      await client.query(`UPDATE pagos_tarjeta SET detalle=$1 WHERE id=$2;`, [JSON.stringify({ ...r.detalle, saldoDelta: centavos(r.detalle.saldoDelta + diff) }), r.id]);
    }
    // De una devolución, lo que no va a la cuenta queda a favor en la tarjeta.
    const devoluciones = await client.query(
      `UPDATE devoluciones_tarjeta d SET fecha=$1, cuenta_id=$2, a_cuenta = d.a_cuenta + $3, a_tarjeta = d.a_tarjeta - $3
       FROM compras_tarjeta c WHERE c.id = d.compra_id AND d.transaccion_id=$4 RETURNING c.tarjeta_id;`,
      [tx.fecha, tx.cuentaId, diff, id]
    );
    for (const r of devoluciones.rows) await client.query(`UPDATE tarjetas_credito SET saldo_favor = saldo_favor - $1 WHERE id=$2;`, [diff, r.tarjeta_id]);
    const aportes = await client.query(
      `UPDATE meta_aportes SET fecha=$1, cuenta_id=$2, monto = monto + $3 * sign(monto)
       WHERE transaccion_id=$4 RETURNING meta_id, sign(monto) AS signo;`,
      [tx.fecha, tx.cuentaId, diff, id]
    );
    for (const r of aportes.rows) await sumarAMeta(client, r.meta_id, diff * r.signo);

    return rows[0];
  }));
});

router.delete('/:id', async (req, res) => {
  const id = req.params.id;
  const uid = req.usuario.id;
  await enTransaccion(async (client) => {
    const existente = await client.query(`SELECT ${SELECT_FIELDS} FROM transacciones WHERE id=$1 AND usuario_id=$2 FOR UPDATE;`, [id, uid]);
    const tx = existente.rows[0];
    if (!tx) throw noEncontrado('Transacción no encontrada');
    await mover(client, tx, -1);

    // Sin su movimiento original, el préstamo queda como solo registro: borrarlo ya no debe devolver dinero.
    await client.query(`UPDATE prestamos SET cuenta_id=NULL, transaccion_id=NULL, solo_registro=true WHERE transaccion_id=$1;`, [id]);
    const deudas = await client.query(`DELETE FROM deuda_pagos WHERE transaccion_id=$1 RETURNING deuda_id, monto;`, [id]);
    for (const r of deudas.rows) await client.query(`UPDATE deudas SET monto_pagado = monto_pagado - $1 WHERE id=$2;`, [r.monto, r.deuda_id]);
    await client.query(`DELETE FROM pagos_miembro WHERE transaccion_id=$1;`, [id]);
    const abonos = await client.query(`DELETE FROM prestamo_pagos WHERE transaccion_id=$1 RETURNING prestamo_id, monto;`, [id]);
    for (const r of abonos.rows) {
      await client.query(`UPDATE prestamos SET monto_pagado = monto_pagado - $1, completado = (monto_pagado - $1) >= monto WHERE id=$2;`, [r.monto, r.prestamo_id]);
    }
    const pagos = await client.query(`SELECT * FROM pagos_tarjeta WHERE transaccion_id=$1;`, [id]);
    for (const p of pagos.rows) await deshacerPago(client, p, uid);
    // La devolución se mantiene, pero el dinero queda a favor en la tarjeta en vez de en la cuenta.
    const devoluciones = await client.query(
      `UPDATE devoluciones_tarjeta d SET a_tarjeta = d.a_tarjeta + d.a_cuenta, a_cuenta = 0, cuenta_id = NULL, transaccion_id = NULL
       FROM compras_tarjeta c WHERE c.id = d.compra_id AND d.transaccion_id=$1 RETURNING c.tarjeta_id;`,
      [id]
    );
    for (const r of devoluciones.rows) await client.query(`UPDATE tarjetas_credito SET saldo_favor = saldo_favor + $1 WHERE id=$2;`, [tx.monto, r.tarjeta_id]);
    const aportes = await client.query(`DELETE FROM meta_aportes WHERE transaccion_id=$1 RETURNING meta_id, monto;`, [id]);
    for (const r of aportes.rows) await sumarAMeta(client, r.meta_id, -r.monto);

    await client.query(`DELETE FROM transacciones WHERE id=$1;`, [id]);
  });
  res.status(204).end();
});

module.exports = router;
