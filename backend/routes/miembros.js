const pool = require('../db');
const { crearRouter, responderError, exigirMonto, hoyBogota } = require('../util');
const router = crearRouter();

const SELECT_FIELDS = `m.id, m.deuda_id AS "deudaId", m.nombre, m.monto_mensual AS "montoMensual", m.activo, m.notas, m.creado_en::date::text AS "creadoEn"`;

router.get('/', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${SELECT_FIELDS},
       COALESCE((SELECT json_agg(json_build_object('id', p.id, 'monto', p.monto, 'cuentaId', p.cuenta_id, 'fecha', p.fecha::date::text) ORDER BY p.fecha)
         FROM pagos_miembro p WHERE p.miembro_id = m.id), '[]') AS pagos
     FROM miembros_suscripcion m
     JOIN deudas d ON d.id = m.deuda_id
     WHERE d.usuario_id = $1 ORDER BY m.nombre ASC;`,
    [req.usuario.id]
  );
  res.json(rows);
});

router.post('/', async (req, res) => {
  const { deudaId, nombre, montoMensual, activo, notas } = req.body;
  exigirMonto(montoMensual, 'La cuota mensual');
  const deuda = await pool.query(`SELECT id FROM deudas WHERE id=$1 AND usuario_id=$2;`, [deudaId, req.usuario.id]);
  if (!deuda.rows[0]) return res.status(400).json({ error: 'Suscripción no encontrada' });

  const { rows } = await pool.query(
    `INSERT INTO miembros_suscripcion (deuda_id, nombre, monto_mensual, activo, notas, creado_en)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${SELECT_FIELDS.replace(/m\./g, '')};`,
    [deudaId, nombre, montoMensual, activo !== false, notas || null, hoyBogota()]
  );
  res.status(201).json({ ...rows[0], pagos: [] });
});

router.put('/:id', async (req, res) => {
  const { nombre, montoMensual, activo, notas } = req.body;
  exigirMonto(montoMensual, 'La cuota mensual');
  const { rows } = await pool.query(
    `UPDATE miembros_suscripcion m SET nombre=$1, monto_mensual=$2, activo=$3, notas=$4
     WHERE m.id=$5 AND EXISTS (SELECT 1 FROM deudas d WHERE d.id = m.deuda_id AND d.usuario_id = $6)
     RETURNING ${SELECT_FIELDS.replace(/m\./g, '')};`,
    [nombre, montoMensual, activo !== false, notas || null, req.params.id, req.usuario.id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Miembro no encontrado' });
  res.json(rows[0]);
});

router.delete('/:id', async (req, res) => {
  // En una sola sentencia: borra también sus pagos aunque la llave foránea no sea ON DELETE CASCADE.
  await pool.query(
    `WITH propio AS (
       SELECT m.id FROM miembros_suscripcion m JOIN deudas d ON d.id = m.deuda_id WHERE m.id=$1 AND d.usuario_id=$2
     ), pagos AS (DELETE FROM pagos_miembro WHERE miembro_id IN (SELECT id FROM propio))
     DELETE FROM miembros_suscripcion WHERE id IN (SELECT id FROM propio);`,
    [req.params.id, req.usuario.id]
  );
  res.status(204).end();
});

// Marca el pago de un miembro. Por defecto registra el pago Y crea
// automáticamente el ingreso correspondiente en Transacciones, actualizando
// el saldo de la cuenta. Si `soloRegistro` es true, solo queda el registro
// para el seguimiento de deuda — no se toca ninguna cuenta ni transacción
// (útil cuando el dinero ya se recibió y ya está reflejado en el saldo).
router.post('/:id/pago', async (req, res) => {
  const { monto, cuentaId, fecha, soloRegistro } = req.body;
  exigirMonto(monto);

  if (soloRegistro) {
    const miembro = await pool.query(
      `SELECT m.id FROM miembros_suscripcion m
       JOIN deudas d ON d.id = m.deuda_id
       WHERE m.id=$1 AND d.usuario_id=$2;`,
      [req.params.id, req.usuario.id]
    );
    if (!miembro.rows[0]) return res.status(400).json({ error: 'Miembro no encontrado' });

    const pago = await pool.query(
      `INSERT INTO pagos_miembro (miembro_id, monto, fecha)
       VALUES ($1,$2, COALESCE($3, CURRENT_DATE))
       RETURNING id, monto, cuenta_id AS "cuentaId", fecha::date::text AS fecha;`,
      [req.params.id, monto, fecha || null]
    );
    return res.status(201).json(pago.rows[0]);
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const miembro = await client.query(
      `SELECT m.*, d.nombre AS deuda_nombre FROM miembros_suscripcion m
       JOIN deudas d ON d.id = m.deuda_id
       WHERE m.id=$1 AND d.usuario_id=$2;`,
      [req.params.id, req.usuario.id]
    );
    if (!miembro.rows[0]) throw new Error('Miembro no encontrado');

    const cuenta = await client.query(`SELECT * FROM cuentas WHERE id=$1 AND usuario_id=$2;`, [cuentaId, req.usuario.id]);
    if (!cuenta.rows[0]) throw new Error('Cuenta no encontrada');

    const tx = await client.query(
      `INSERT INTO transacciones (usuario_id, cuenta_id, tipo, monto, categoria, descripcion, fecha)
       VALUES ($1,$2,'ingreso',$3,'suscripcion_familiar',$4, COALESCE($5, CURRENT_DATE))
       RETURNING id;`,
      [req.usuario.id, cuentaId, monto, `Pago de ${miembro.rows[0].nombre} — ${miembro.rows[0].deuda_nombre}`, fecha || null]
    );

    await client.query(`UPDATE cuentas SET saldo = saldo + $1 WHERE id=$2;`, [monto, cuentaId]);

    const pago = await client.query(
      `INSERT INTO pagos_miembro (miembro_id, monto, cuenta_id, transaccion_id, fecha)
       VALUES ($1,$2,$3,$4, COALESCE($5, CURRENT_DATE))
       RETURNING id, monto, cuenta_id AS "cuentaId", fecha::date::text AS fecha;`,
      [req.params.id, monto, cuentaId, tx.rows[0].id, fecha || null]
    );

    await client.query('COMMIT');
    res.status(201).json(pago.rows[0]);
  } catch (e) {
    await client.query('ROLLBACK');
    responderError(res, e);
  } finally {
    client.release();
  }
});

module.exports = router;
