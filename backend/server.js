require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { requireAuth } = require('./middleware/auth');
const { responderError } = require('./util');
const db = require('./db');

const app = express();
app.use(cors({ origin: process.env.ALLOWED_ORIGIN || '*' }));
app.use(express.json());

app.get('/health', (req, res) => res.json({ ok: true }));

app.use('/api/auth', require('./routes/auth'));

app.get('/api/me', requireAuth, (req, res) => res.json(req.usuario));

app.use('/api/cuentas', requireAuth, require('./routes/cuentas'));
app.use('/api/transacciones', requireAuth, require('./routes/transacciones'));
app.use('/api/metas', requireAuth, require('./routes/metas'));
app.use('/api/prestamos', requireAuth, require('./routes/prestamos'));
app.use('/api/deudas', requireAuth, require('./routes/deudas'));
app.use('/api/config', requireAuth, require('./routes/config'));
app.use('/api/miembros', requireAuth, require('./routes/miembros'));
app.use('/api/tarjetas', requireAuth, require('./routes/tarjetas'));

app.use((e, req, res, next) => responderError(res, e));

const PORT = process.env.PORT || 4000;
db.migrate()
  .catch((e) => console.error('No se pudo aplicar la migración inicial:', e.message))
  .finally(() => {
    app.listen(PORT, process.env.HOST, () => console.log(`FinBot backend escuchando en puerto ${PORT}`));
  });
