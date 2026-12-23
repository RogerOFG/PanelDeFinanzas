const pool = require('../db');
const { crearRouter, responderError, exigirMonto, exigirCuenta, registrarMovimiento, noEncontrado, hoyBogota } = require('../util');
const { enTransaccion } = pool;
const router = crearRouter();

// Cuenta del movimiento original del préstamo: enlazada o, solo para préstamos anteriores a ese
// enlace (solo_registro NULL), búsqueda por descripción entre movimientos que no sean de otro préstamo.
async function cuentaOriginal(client, p, usuarioId) {
  if (p.cuenta_id) return p.cuenta_id;
  if (p.solo_registro !== null) return null;
  const esc = String(p.contraparte).replace(/[\\%_]/g, (c) => '\\' + c);
  const desc = p.tipo === 'dado' ? `Préstamo a ${esc}` : `Préstamo de ${esc}`;
  const r = await client.query(
    `SELECT t.cuenta_id FROM transacciones t JOIN cuentas c ON c.id = t.cuenta_id AND c.usuario_id = $1
     WHERE t.usuario_id=$1 AND t.categoria='prestamos' AND t.descripcion LIKE $2
       AND NOT EXISTS (SELECT 1 FROM prestamos o WHERE o.transaccion_id = t.id)
     ORDER BY t.id ASC LIMIT 1;`,
    [usuarioId, desc]
  );
  return r.rows[0]?.cuenta_id || null;
}

const mover = (client, usuarioId, cuentaId, datos) => registrarMovimiento(client, usuarioId, { ...datos, cuentaId, categoria: 'prestamos' });

const SELECT_FIELDS = `id, tipo, contraparte, moneda, monto, monto_pagado AS "montoPagado",
  fecha, fecha_limite AS "fechaLimite", notas, completado, cuenta_id AS "cuentaId", transaccion_id AS "transaccionId", solo_registro AS "soloRegistro"`;

const PAGOS = `COALESCE((SELECT json_agg(json_build_object('id', x.id, 'monto', x.monto, 'fecha', x.fecha::date::text, 'transaccionId', x.transaccion_id) ORDER BY x.fecha, x.id)
  FROM prestamo_pagos x WHERE x.prestamo_id = prestamos.id), '[]') AS pagos`;

router.get('/', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${SELECT_FIELDS}, ${PAGOS} FROM prestamos WHERE usuario_id = $1 ORDER BY completado ASC, fecha DESC;`,
    [req.usuario.id]
  );
  res.json(rows);
});

router.post('/', async (req, res) => {
  const { tipo, contraparte, moneda, monto, montoPagado, fecha, fechaLimite, notas, cuentaId, soloRegistro } = req.body;
  const uid = req.usuario.id;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    exigirMonto(monto);
    const pagado = Number(montoPagado) || 0;
    const dia = fecha || hoyBogota();

    const { rows } = await client.query(
      `INSERT INTO prestamos (usuario_id, tipo, contraparte, moneda, monto, monto_pagado, fecha, fecha_limite, notas, completado, solo_registro)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id;`,
      [uid, tipo, contraparte, moneda, monto, pagado, dia, fechaLimite || null, notas || null, pagado >= monto, !!soloRegistro]
    );
    const id = rows[0].id;

    if (!soloRegistro) {
      await exigirCuenta(client, cuentaId, uid, moneda);
      // dado → yo presté → sale de mi cuenta; recibido → me prestaron → entra a mi cuenta
      const esDado = tipo === 'dado';
      const txId = await mover(client, uid, cuentaId, {
        entra: !esDado, monto, fecha: dia, descripcion: esDado ? `Préstamo a ${contraparte}` : `Préstamo de ${contraparte}`
      });
      await client.query(`UPDATE prestamos SET cuenta_id=$1, transaccion_id=$2 WHERE id=$3;`, [cuentaId, txId, id]);

      // Lo que ya estaba abonado también pasó por la cuenta: queda como un abono normal.
      if (pagado > 0) {
        const abonoId = await mover(client, uid, cuentaId, { entra: esDado, monto: pagado, fecha: dia, descripcion: `Abono de préstamo — ${contraparte}` });
        await client.query(
          `INSERT INTO prestamo_pagos (prestamo_id, monto, cuenta_id, transaccion_id, fecha) VALUES ($1,$2,$3,$4,$5);`,
          [id, pagado, cuentaId, abonoId, dia]
        );
      }
    }

    const creado = await client.query(`SELECT ${SELECT_FIELDS}, ${PAGOS} FROM prestamos WHERE id=$1;`, [id]);
    await client.query('COMMIT');
    res.status(201).json(creado.rows[0]);
  } catch (e) {
    await client.query('ROLLBACK');
    responderError(res, e);
  } finally {
    client.release();
  }
});

router.put('/:id', async (req, res) => {
  const { tipo, contraparte, moneda, monto, fecha, fechaLimite, notas } = req.body;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    exigirMonto(monto);

    const prev = await client.query(`SELECT * FROM prestamos WHERE id=$1 AND usuario_id=$2 FOR UPDATE;`, [req.params.id, req.usuario.id]);
    if (!prev.rows[0]) throw noEncontrado('Préstamo no encontrado');

    const p = prev.rows[0];
    if (tipo && tipo !== p.tipo) {
      const np = await client.query(`SELECT 1 FROM prestamo_pagos WHERE prestamo_id=$1 LIMIT 1;`, [p.id]);
      if (np.rows[0] || p.transaccion_id || p.cuenta_id) throw new Error('No se puede cambiar el tipo de un préstamo con pagos o movimiento asociado');
    }
    if (moneda !== p.moneda && (p.transaccion_id || p.cuenta_id)) throw new Error('No se puede cambiar la moneda de un préstamo que ya movió una cuenta');

    const diff = parseFloat(monto) - parseFloat(p.monto);
    if (diff !== 0) {
      const cuentaId = await cuentaOriginal(client, p, req.usuario.id);
      if (cuentaId) {
        // Prestar menos de lo registrado devuelve dinero a la cuenta; prestar más, lo saca.
        await mover(client, req.usuario.id, cuentaId, {
          entra: (p.tipo === 'dado') === (diff < 0), monto: Math.abs(diff), descripcion: `Ajuste préstamo — ${contraparte}`
        });
      }
    }

    await client.query(
      `UPDATE prestamos SET tipo=$1, contraparte=$2, moneda=$3, monto=$4,
         fecha=COALESCE($5, fecha), fecha_limite=$6, notas=$7, completado = monto_pagado >= $4
       WHERE id=$8;`,
      [tipo || p.tipo, contraparte, moneda, monto, fecha || null, fechaLimite || null, notas || null, p.id]
    );
    const { rows } = await client.query(`SELECT ${SELECT_FIELDS}, ${PAGOS} FROM prestamos WHERE id=$1;`, [p.id]);
    await client.query('COMMIT');
    res.json(rows[0]);
  } catch (e) {
    await client.query('ROLLBACK');
    responderError(res, e);
  } finally {
    client.release();
  }
});

router.post('/:id/pago', async (req, res) => {
  const { monto, cuentaId, fecha, soloRegistro } = req.body;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    exigirMonto(monto);

    const prestamo = await client.query(`SELECT * FROM prestamos WHERE id=$1 AND usuario_id=$2 FOR UPDATE;`, [req.params.id, req.usuario.id]);
    if (!prestamo.rows[0]) throw noEncontrado('Préstamo no encontrado');
    const p = prestamo.rows[0];
    const dia = fecha || hoyBogota();

    let transaccionId = null;
    if (!soloRegistro) {
      await exigirCuenta(client, cuentaId, req.usuario.id, p.moneda);
      // dado → me devuelven → ingreso; recibido → yo pago → gasto
      transaccionId = await mover(client, req.usuario.id, cuentaId, {
        entra: p.tipo === 'dado', monto, fecha: dia, descripcion: `Abono de préstamo — ${p.contraparte}`
      });
    }

    await client.query(
      `INSERT INTO prestamo_pagos (prestamo_id, monto, cuenta_id, transaccion_id, fecha) VALUES ($1,$2,$3,$4,$5);`,
      [p.id, monto, soloRegistro ? null : cuentaId, transaccionId, dia]
    );

    const { rows } = await client.query(
      `UPDATE prestamos SET monto_pagado = monto_pagado + $1, completado = (monto_pagado + $1) >= monto
       WHERE id=$2 RETURNING ${SELECT_FIELDS};`,
      [monto, p.id]
    );

    await client.query('COMMIT');
    res.json(rows[0]);
  } catch (e) {
    await client.query('ROLLBACK');
    responderError(res, e);
  } finally {
    client.release();
  }
});

// Deshace un abono que solo quedó como registro; los demás se deshacen al eliminar su transacción.
router.delete('/pagos/:id', async (req, res) => {
  await enTransaccion(async (client) => {
    const { rows } = await client.query(
      `DELETE FROM prestamo_pagos x USING prestamos p WHERE x.id=$1 AND x.transaccion_id IS NULL
         AND p.id = x.prestamo_id AND p.usuario_id=$2 RETURNING x.prestamo_id, x.monto;`,
      [req.params.id, req.usuario.id]
    );
    if (!rows[0]) throw noEncontrado('Pago no encontrado');
    await client.query(
      `UPDATE prestamos SET monto_pagado = monto_pagado - $1, completado = (monto_pagado - $1) >= monto WHERE id=$2;`,
      [rows[0].monto, rows[0].prestamo_id]
    );
  });
  res.status(204).end();
});

router.delete('/:id', async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const prestamo = await client.query(`SELECT * FROM prestamos WHERE id=$1 AND usuario_id=$2 FOR UPDATE;`, [req.params.id, req.usuario.id]);
    if (!prestamo.rows[0]) throw noEncontrado('Préstamo no encontrado');

    const p = prestamo.rows[0];
    const pendiente = Math.max(0, parseFloat(p.monto) - parseFloat(p.monto_pagado));
    if (pendiente > 0) {
      const cuentaId = await cuentaOriginal(client, p, req.usuario.id);
      if (cuentaId) {
        await mover(client, req.usuario.id, cuentaId, {
          entra: p.tipo === 'dado', monto: pendiente, descripcion: `Cancelación préstamo — ${p.contraparte}`
        });
      }
    }

    await client.query(`DELETE FROM prestamo_pagos WHERE prestamo_id=$1;`, [p.id]);
    await client.query(`DELETE FROM prestamos WHERE id=$1;`, [p.id]);
    await client.query('COMMIT');
    res.status(204).end();
  } catch (e) {
    await client.query('ROLLBACK');
    responderError(res, e);
  } finally {
    client.release();
  }
});

module.exports = router;
