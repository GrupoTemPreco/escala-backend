// Dados iniciais (seeds) — usados no teste e gravados no banco após a publicação
const H = (abre, fecha) => ({ aberto: true, abre, fecha });
const F = { aberto: false };
const fontesHorario = 'Estimado pelas vendas de outubro/2026 (primeira e última hora com venda). Confirmar com a gerência.';
const lojas = [
  ['02','Jardim Gramacho','FARMACIA MONTE CASTELO J.G',10,'dom','fer'],
  ['03','Nova Campinas','DROGARIA MAIS EM CONTA FARIA',8,'dom','fer'],
  ['04','Figueira','DROGARIA MAIS EM CONTA DA FIGUEIRA LTDA',7,'dom15','fer15'],
  ['06','Viva Bem','FARMACIA MONTE CASTELO V.B',6,'dom15','fer15'],
  ['07','Viva Melhor','FARMACIA MONTE CASTELO V.M',11,'dom','fer'],
  ['08','Jardim Primavera','DROGARIA ULTRA XBROTHERS - PRIMAVERA',8,'dom','fer15'],
  ['09','Vasco','DROGARIA ULTRA XBROTHERS - VASCO',10,'dom','fer15'],
  ['10','Miguel Couto 1','DROGARIA ULTRA XBROTHERS MIGUEL COUTO 1',9,'dom','fer'],
  ['11','Miguel Couto 2','DROGARIA ULTRA XBROTHERS MIGUEL COUTO 3',8,'dom','fer'],
  ['12','Miguel Couto 3','DROGARIA ULTRA XBROTHERS MIGUEL COUTO 2',8,'dom16','fer15'],
  ['13','Farrula','FARMACIA MONTE CASTELO FARRULA',6,'dom','fer15'],
  ['14','Jardim Gláucia','FARMACIA MONTE CASTELO J.GLAUCIA',5,'dom','fer'],
];
const unidades = lojas.map(([cod,nome,erp,qtd,dom,fer]) => ({
  cod, nome, nomeERP: erp, endereco: '', municipio: '', uf: 'RJ', ativa: true,
  qtdPlanilha: qtd, qtdPlanilhaFonte: 'Planilha de escalas de dezembro/2026 (linhas com escala no mês)',
  funcionamento: { util: H('07:00','22:00'), sab: H('07:00','22:00'),
    dom: dom==='dom15'? H('07:00','15:00') : dom==='dom16' ? H('07:00','16:00') : H('07:00','22:00'),
    feriado: fer==='fer15'? H('07:00','15:00') : H('07:00','22:00') },
  funcionamentoFonte: fontesHorario, preparoMin: 0, fechamentoMin: 0,
  particularidades: cod==='11' ? 'Divergência: no ERP o código 11 aparece como "Miguel Couto 3". Confirmar.' : cod==='12' ? 'Divergência: no ERP o código 12 aparece como "Miguel Couto 2". Confirmar.' : '',
  observacoes: cod==='02' ? 'Unidade piloto.' : '',
  piloto: cod==='02',
  parametros: { tmaBalcao: 4, tmaCaixa: 2, ocupacao: 85, percentil: 80, estimativa: true },
  minimos: { farmaceutico: { qtd: 1, janela: 'todo', base: 'Lei 13.021/2014, art. 6º, I' },
             balcao: { qtd: 1, janela: 'todo', demonstrativo: true }, caixa: { qtd: 1, janela: 'todo', demonstrativo: true },
             chaves: { qtd: 1, janela: 'pontas', demonstrativo: true },
             ...(cod==='02' ? { entregas: { qtd: 1, janela: 'faixa', ini: '09:00', fim: '21:00', demonstrativo: true } } : {}) },
}));
const funcoes = [
  { id: 'balcao', nome: 'Atendimento no balcão', demanda: 'balcao', critica: false, descricao: 'Atendimento ao cliente no balcão. Necessidade calculada pelos cupons por hora.' },
  { id: 'caixa', nome: 'Caixa', demanda: 'caixa', critica: true, descricao: 'Operação de caixa. Necessidade calculada pelos cupons por hora.' },
  { id: 'farmaceutico', nome: 'Farmacêutico responsável', demanda: 'fixa', critica: true, descricao: 'Presença obrigatória durante todo o funcionamento (Lei 13.021/2014, art. 6º, I).' },
  { id: 'entregas', nome: 'Entregas', demanda: 'fixa', critica: true, descricao: 'Atendimento e organização das entregas.' },
  { id: 'chaves', nome: 'Abertura e fechamento', demanda: 'fixa', critica: true, descricao: 'Pessoa autorizada a abrir e fechar a loja (chaves, alarme, caixa).' },
  { id: 'gestao', nome: 'Gestão da loja', demanda: 'fixa', critica: false, descricao: 'Gerência e supervisão.' },
];
const cargos = [
  { id: 'balconista', nome: 'Balconista', funcoesPadrao: ['balcao'] },
  { id: 'operador', nome: 'Operador de loja (caixa)', funcoesPadrao: ['caixa','balcao'] },
  { id: 'gerente', nome: 'Gerente', funcoesPadrao: ['gestao','chaves','balcao','caixa'] },
  { id: 'subgerente', nome: 'Subgerente', funcoesPadrao: ['gestao','chaves','balcao','caixa'] },
  { id: 'farmaceutico', nome: 'Farmacêutico', funcoesPadrao: ['farmaceutico','balcao'] },
  { id: 'entregador', nome: 'Entregador', funcoesPadrao: ['entregas'] },
  { id: 'folguista', nome: 'Folguista', funcoesPadrao: ['balcao','caixa'] },
  { id: 'lider', nome: 'Balconista líder', funcoesPadrao: ['balcao','chaves'] },
  { id: 'estagiario', nome: 'Estagiário', funcoesPadrao: ['balcao'] },
];
const jornadas = {
  j42: { id: 'j42', nome: '42 h semanais — 5x2 (8h24 + 1h)', semanalMin: 2520, diariaMin: 504, intervaloMin: 60, diasTrab: 5, diasDesc: 2, modelo: '5x2', entradaRef: '', saidaRef: '', ativa: true,
    obs: 'Parâmetro inicial definido pelo RH: 8h24 efetivas + 1h de intervalo = 9h24 na loja.' },
  j40: { id: 'j40', nome: '40 h semanais — 5x2 (8h + 1h)', semanalMin: 2400, diariaMin: 480, intervaloMin: 60, diasTrab: 5, diasDesc: 2, modelo: '5x2', ativa: true, obs: 'Alternativa dentro de 8 h diárias.' },
};
const regras = {
  maxDiariaMin: 480, cctAmpliaDiaria: false, maxDiariaCCTMin: 504, tetoSemanalMin: 2520, interjornadaMin: 660, repousosSemana: 2,
  maxDiasSeguidos: 6, domingoJanelaSemanas: 3, aplicarRegraMulher: true, domingoMulherSemanas: 2,
  intervaloMinAposEntrada: 180, intervaloMaxAposEntrada: 300,
  pesos: { desejavel: 10, excesso: 1, variacao: 4, domingo: 15 },
};
const cfgDemo = [
  ['Balconista A','balconista',['balcao','entregas']], ['Balconista B','balconista',['balcao','entregas']],
  ['Balconista C','balconista',['balcao','chaves']], ['Balconista D','balconista',['balcao']],
  ['Balconista E','balconista',['balcao']], ['Balconista F','balconista',['balcao']],
  ['Folguista A','folguista',['balcao','caixa']], ['Operador A','operador',['caixa','balcao']],
  ['Operador B','operador',['caixa','balcao']], ['Gerente A','gerente',['gestao','chaves','balcao','caixa']],
];
const colaboradores = cfgDemo.map(([nome,cargo,f],i) => ({ id: 'demo02-'+String(i+1).padStart(2,'0'), nome: nome+' (demonstrativo)', unidade: '02', sexo: '', admissao: '', cargo, funcoes: f,
  contrato: 'CLT', situacao: 'ativo', jornadaId: 'j42', entradaFixa: '', disponibilidade: { dias: [], ini: '', fim: '' }, restricoes: '', observacoes: 'Registro demonstrativo montado a partir da estrutura da planilha de escalas (cargos e quantidade). Substituir pelos dados reais.', demonstrativo: true }));
const feriadosLista = [];
for (const [ano, datas] of [[2026,['01-01','04-21','05-01','09-07','10-12','11-02','11-15','11-20','12-25']],[2027,['01-01','04-21','05-01','09-07','10-12','11-02','11-15','11-20','12-25']]]) {
  const nomes = {'01-01':'Confraternização Universal','04-21':'Tiradentes','05-01':'Dia do Trabalho','09-07':'Independência do Brasil','10-12':'Nossa Senhora Aparecida','11-02':'Finados','11-15':'Proclamação da República','11-20':'Dia Nacional de Zumbi e da Consciência Negra','12-25':'Natal'};
  for (const d of datas) feriadosLista.push({ id: `nac-${ano}-${d}`, data: `${ano}-${d}`, nome: nomes[d], tipo: 'nacional', uf: '', municipio: '', unidade: '', ativo: true, fonte: 'Legislação federal' });
}
module.exports = { unidades, funcoes, cargos, jornadas, regras, colaboradores, feriadosLista };
