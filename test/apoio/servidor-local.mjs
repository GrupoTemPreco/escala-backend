// Servidor local para testar as telas sem Supabase: mesmas rotas /api/v2, banco Postgres local
// e login de mentira pelo token (dev-gestor = responsável pelo RH; dev-rh = usuário comum).
// Uso: DATABASE_URL=postgres://... PORTA=3101 node test/apoio/servidor-local.mjs
process.env.SUPABASE_URL ||= 'http://teste.invalido';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'teste';
const { criarBancoLocal } = await import('./banco-local.js');
const { usarBanco } = await import('../../src/dados/banco.js');
const { default: express } = await import('express');
const { default: cors } = await import('cors');
const { default: v2 } = await import('../../src/routes/v2/index.js');

usarBanco(criarBancoLocal(process.env.DATABASE_URL));
if (!process.env.ANTHROPIC_API_KEY) { // sem chave: assistente com modelo falso, para testar a tela
  const { usarResponder } = await import('../../src/routes/v2/assistente.js');
  const { responder } = await import('../../src/services/assistente/agente.js');
  const { modeloFalso } = await import('./ia-falsa.js');
  usarResponder((a) => responder({ ...a, chamarModelo: modeloFalso() }));
}
const USUARIOS = {
  'dev-gestor': { id: '00000000-0000-4000-8000-000000000001', nome: 'Larissa (teste)', email: null, isAdmin: false, responsavelRH: true, podeConfigurar: true },
  'dev-rh': { id: '00000000-0000-4000-8000-000000000002', nome: 'Gerente (teste)', email: null, isAdmin: false, responsavelRH: false, podeConfigurar: false },
};
const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));
app.use('/api', (req, res, next) => {
  const u = USUARIOS[(req.headers.authorization || '').replace(/^Bearer\s+/i, '')];
  if (!u) return res.status(401).json({ error: 'Acesse a Escala pelo Hub.' });
  req.usuario = u; next();
});
app.get('/api/eu', (req, res) => res.json(req.usuario));
app.use('/api/v2', v2);
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  const status = err.status >= 400 && err.status < 600 ? err.status : 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: err.message });
});
const porta = Number(process.env.PORTA || 3101);
app.listen(porta, () => console.log(`API local em http://127.0.0.1:${porta}/api`));
