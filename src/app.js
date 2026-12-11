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
import v2Router from './routes/v2/index.js';
import { exigirUsuario } from './middleware/auth.js';

dotenv.config();

const app = express();

// Só o frontend da Escala (e o dev local) pode chamar este backend pelo navegador.
// CORS_ORIGENS na Vercel: lista separada por vírgula. Sem a variável, usa o padrão abaixo.
const origensPermitidas = (process.env.CORS_ORIGENS || 'https://escala-frontend-indol.vercel.app,http://localhost:5173')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);
// Aceita "*" no meio do endereço, ex.: https://escala-frontend-*-grupotemprecos-projects.vercel.app
// (cada deploy de prévia da Vercel tem um endereço próprio). O "*" vale só letras, números e hífen.
const regraOrigem = (o) => (o.includes('*') ? new RegExp('^' + o.split('*').map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[a-z0-9-]+') + '$') : null);
const padroes = origensPermitidas.map(regraOrigem).filter(Boolean);
export const origemPermitida = (origem) => !origem || origensPermitidas.includes(origem) || padroes.some((r) => r.test(origem));
app.use(
  cors({
    origin: (origem, cb) => cb(null, origemPermitida(origem)),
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
// Modelo novo (sistema da Larissa). Convive com as rotas acima até a virada.
app.use('/api/v2', v2Router);

app.use((req, res) => res.status(404).json({ error: 'Rota não encontrada' }));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  // Erros com status (validação 400, não encontrado 404, conflito 409, regra 422) voltam com a própria mensagem
  const status = Number.isInteger(err?.status) && err.status >= 400 && err.status < 600 ? err.status : 500;
  if (status >= 500) console.error(err);
  const message =
    err && typeof err.message === 'string' && err.message.trim() && !/supabase|eyJ|service_role|apikey/i.test(err.message)
      ? err.message
      : 'Erro interno do servidor';
  res.status(status).json({ error: message });
});

export default app;
