import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';

import lojasRouter from './routes/lojas.js';
import funcionariosRouter from './routes/funcionarios.js';
import feriadosRouter from './routes/feriados.js';
import regrasRouter from './routes/regras.js';
import escalasRouter from './routes/escalas.js';
import perfisVendaRouter from './routes/perfisVenda.js';

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());

app.get('/api/health', (req, res) => res.json({ status: 'ok' }));

app.use('/api/lojas', lojasRouter);
app.use('/api/funcionarios', funcionariosRouter);
app.use('/api/feriados', feriadosRouter);
app.use('/api/regras', regrasRouter);
app.use('/api/escalas', escalasRouter);
app.use('/api/perfis-venda', perfisVendaRouter);

app.use((req, res) => res.status(404).json({ error: 'Rota não encontrada' }));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Erro interno do servidor' });
});

export default app;
