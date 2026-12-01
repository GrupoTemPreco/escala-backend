import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';

import lojasRouter from './routes/lojas.js';
import funcionariosRouter from './routes/funcionarios.js';
import feriadosRouter from './routes/feriados.js';
import regrasRouter from './routes/regras.js';
import escalasRouter from './routes/escalas.js';
import perfisVendaRouter from './routes/perfisVenda.js';
import feriasRouter from './routes/ferias.js';
import assistenteRouter from './routes/assistente.js';
import { exigirUsuario } from './middleware/auth.js';

dotenv.config();

const app = express();

// Só o frontend da Escala (e o dev local) pode chamar este backend pelo navegador.
// CORS_ORIGENS na Vercel: lista separada por vírgula. Sem a variável, usa o padrão abaixo.
const origensPermitidas = (process.env.CORS_ORIGENS || 'https://escala-frontend-indol.vercel.app,http://localhost:5173')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);
app.use(
  cors({
    origin: (origem, cb) => cb(null, !origem || origensPermitidas.includes(origem)),
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
);
app.use(express.json());

// Única rota sem login
app.get('/api/health', (req, res) => res.json({ status: 'ok' }));

// Daqui para baixo, tudo exige usuário do Hub com permissão "escala"
app.use('/api', exigirUsuario);

// Quem sou eu (o frontend usa para mostrar opções de admin)
app.get('/api/eu', (req, res) => res.json(req.usuario));

app.use('/api/lojas', lojasRouter);
app.use('/api/funcionarios', funcionariosRouter);
app.use('/api/feriados', feriadosRouter);
app.use('/api/regras', regrasRouter);
app.use('/api/escalas', escalasRouter);
app.use('/api/perfis-venda', perfisVendaRouter);
app.use('/api/ferias', feriasRouter);
app.use('/api/assistente', assistenteRouter);

app.use((req, res) => res.status(404).json({ error: 'Rota não encontrada' }));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  const message =
    err && typeof err.message === 'string' && err.message.trim() && !/supabase|eyJ|service_role|apikey/i.test(err.message)
      ? err.message
      : 'Erro interno do servidor';
  res.status(500).json({ error: message });
});

export default app;
