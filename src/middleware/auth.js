/**
 * Login pelo Hub (shell).
 * O Hub manda o access_token do Supabase Auth para a Escala (postMessage) e o frontend
 * envia em todo pedido: Authorization: Bearer <token>.
 * Aqui o backend: (1) valida o token no Supabase Auth e (2) confere a permissão "escala"
 * em shell.permissoes (ou is_admin em shell.usuarios). Sem isso, 401/403.
 *
 * A checagem de permissão é obrigatória: qualquer pessoa consegue criar conta no Hub e receber
 * um token válido antes de ser aprovada. Quem libera o acesso é o admin, no painel do Hub.
 */
import { supabase } from '../db.js';

export const MODULO_PERMISSAO = 'rh';
export const ITEM_PERMISSAO = 'escala';
const STATUS_APROVADO = 'aprovado';
export const SETOR_GESTOR = 'RH'; // quem é responsável por este setor no Hub também configura a Escala // valor de shell.usuarios.status para conta liberada
const CACHE_MS = 60 * 1000; // evita 2 consultas ao banco em cada pedido
const cache = new Map(); // token -> { usuario, expira }

function limparCache() {
  const agora = Date.now();
  for (const [token, v] of cache) if (v.expira < agora) cache.delete(token);
}

async function identificar(token) {
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data?.user) return { status: 401, erro: 'Sessão expirada. Recarregue a página pelo Hub.' };
  const uid = data.user.id;

  const shell = supabase.schema('shell');
  const [{ data: u, error: errU }, { data: perms, error: errP }, { data: setoresRH, error: errS }] = await Promise.all([
    shell.from('usuarios').select('id, nome, email, status, is_admin').eq('id', uid).maybeSingle(),
    shell.from('permissoes').select('item').eq('user_id', uid).eq('modulo', MODULO_PERMISSAO).eq('item', ITEM_PERMISSAO).limit(1),
    // responsável pelo setor de RH no Hub (shell.setores.responsavel_id)
    shell.from('setores').select('id').eq('responsavel_id', uid).ilike('nome', SETOR_GESTOR).limit(1),
  ]);
  // falha ao ler o setor não tranca ninguém fora: só deixa de dar a permissão de responsável pelo RH
  if (errS) console.error('Falha ao ler setores do Hub:', errS.message);
  if (errU || errP) {
    console.error('Falha ao ler permissões do Hub:', errU?.message ?? errP?.message);
    return { status: 500, erro: 'Não foi possível conferir sua permissão.' };
  }
  if (!u) return { status: 403, erro: 'Seu usuário não está cadastrado no Hub.' };
  // Conta precisa estar aprovada no Hub (admin sempre entra, para não se trancar fora)
  if (!u.is_admin && u.status !== STATUS_APROVADO) {
    return { status: 403, erro: 'Sua conta ainda não foi aprovada no Hub.' };
  }
  if (!u.is_admin && !(perms?.length > 0)) {
    return { status: 403, erro: 'Você não tem permissão para usar a Escala. Peça ao administrador do Hub.' };
  }
  const responsavelRH = (setoresRH?.length ?? 0) > 0;
  return {
    usuario: {
      id: uid, nome: u.nome ?? u.email ?? 'Usuário', email: u.email ?? null, isAdmin: !!u.is_admin,
      responsavelRH,
      // pode alterar configurações (regras da rede, jornadas, funções, cargos): admin do Hub ou responsável pelo RH
      podeConfigurar: !!u.is_admin || responsavelRH,
    },
  };
}

export async function exigirUsuario(req, res, next) {
  try {
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
    if (!token) return res.status(401).json({ error: 'Acesse a Escala pelo Hub.' });

    const emCache = cache.get(token);
    if (emCache && emCache.expira > Date.now()) {
      req.usuario = emCache.usuario;
      return next();
    }

    const r = await identificar(token);
    if (r.erro) return res.status(r.status).json({ error: r.erro });

    if (cache.size > 500) limparCache();
    cache.set(token, { usuario: r.usuario, expira: Date.now() + CACHE_MS });
    req.usuario = r.usuario;
    next();
  } catch (err) {
    next(err);
  }
}

export function exigirGestor(req, res, next) {
  if (!req.usuario?.podeConfigurar) return res.status(403).json({ error: 'Só administradores ou o responsável pelo RH podem fazer isso.' });
  next();
}

export function exigirAdmin(req, res, next) {
  if (!req.usuario?.isAdmin) return res.status(403).json({ error: 'Só administradores podem fazer isso.' });
  next();
}
