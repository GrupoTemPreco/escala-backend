/**
 * Planejador de folgas — roda ANTES do motor dia a dia.
 *
 * O motor antigo colocava todo mundo pra trabalhar em ordem alfabética até alguma regra
 * barrar. Sem planejar a semana, as folgas do 5x2 caíam todas no sábado/domingo e o
 * rodízio de domingo do 6x1 não acontecia. Aqui as folgas são decididas semana a semana
 * (segunda a domingo), e só depois o motor aplica as regras de cada dia.
 *
 * Ordem por semana:
 *   1. Domingo: rodízio. Quem está há mais tempo sem folgar no domingo folga primeiro;
 *      quem chegou no limite (parametro domingo_folga_intervalo_semanas) folga obrigatoriamente.
 *   2. Folga fixa do cadastro (6x1 sempre; 5x2 no modo 'fixa_mais_variavel').
 *   3. Folgas que faltam: vão para o dia da semana com MENOS gente de folga
 *      (= mais gente sobrando na loja), espalhadas em relação às outras folgas da pessoa.
 * Depois, passada de segurança: ninguém trabalha mais que max_dias_consecutivos (padrão 6)
 * dias seguidos — o descanso semanal não pode passar do 7º dia (TST, OJ 410). Se passar,
 * entra uma folga extra na janela, de preferência no dia da folga fixa.
 *
 * Já contam como folga da semana: férias, folga/compensatória já marcadas e dia em que a loja fecha.
 * Atestado e falta não contam como folga.
 *
 * Datas sempre como string YYYY-MM-DD (sem fuso).
 */

export const PARAMETROS_PADRAO = {
  domingo_substitui_folga: true,
  domingo_folga_intervalo_semanas: 3,
  modo_folgas_5x2: 'fixa_mais_variavel', // ou 'duas_variaveis'
  max_dias_consecutivos: 6,
};

const DIAS_SEMANA = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const TIPOS_FOLGA = new Set(['folga', 'ferias', 'compensatoria']);

function pad2(n) {
  return String(n).padStart(2, '0');
}

function somarDias(dataStr, n) {
  const d = new Date(dataStr + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function diaDaSemana(dataStr) {
  return new Date(dataStr + 'T00:00:00').getDay(); // 0 = domingo
}

function segundaDaSemana(dataStr) {
  const dow = diaDaSemana(dataStr);
  return somarDias(dataStr, dow === 0 ? -6 : 1 - dow);
}

function semanasEntre(dataA, dataB) {
  const ms = new Date(dataB + 'T00:00:00') - new Date(dataA + 'T00:00:00');
  return Math.round(ms / (7 * 86400000));
}

function emFerias(periodos, dataStr) {
  return (periodos ?? []).some((p) => p.data_inicio <= dataStr && p.data_fim >= dataStr);
}

/** Quantas folgas por semana o regime pede. */
export function folgasPorSemana(funcionario) {
  return funcionario?.regime_jornada === '5x2' ? 2 : 1;
}

/**
 * @param {object} p
 * @param {Array}  p.funcionarios        ativos da loja (com id, nome, regime_jornada, folga_fixa_semana)
 * @param {string} p.inicio              primeiro dia do mês (YYYY-MM-DD)
 * @param {string} p.fim                 último dia do mês
 * @param {Set<string>} p.diasLojaFechada datas em que a loja fecha (feriado)
 * @param {Map<string,Array>} p.feriasPorFunc
 * @param {Map<string,string>} p.celulasFixas  "fid|data" → tipo. Células que o planejador
 *        não pode mudar: histórico antes do mês + marcações protegidas do mês.
 * @param {object} p.parametros
 * @returns {Map<string,string>} "fid|data" → motivo ('domingo' | 'fixa' | 'variavel')
 */
export function planejarFolgas({
  funcionarios,
  inicio,
  fim,
  diasLojaFechada = new Set(),
  feriasPorFunc = new Map(),
  celulasFixas = new Map(),
  parametros = PARAMETROS_PADRAO,
}) {
  const params = { ...PARAMETROS_PADRAO, ...(parametros ?? {}) };
  const intervalo = Math.max(1, Number(params.domingo_folga_intervalo_semanas) || 3);
  const plano = new Map();
  const chave = (fid, data) => `${fid}|${data}`;
  const ids = funcionarios.map((f) => String(f.id));

  // ---------- histórico de domingos de folga (para o rodízio) ----------
  const ultimoDomingoFolga = new Map();
  for (const [k, tipo] of celulasFixas) {
    const [fid, data] = k.split('|');
    if (data >= inicio) continue;
    if (diaDaSemana(data) !== 0 || !TIPOS_FOLGA.has(tipo)) continue;
    if (!ultimoDomingoFolga.has(fid) || ultimoDomingoFolga.get(fid) < data) {
      ultimoDomingoFolga.set(fid, data);
    }
  }
  // Sem histórico: escalona as pessoas para não ficarem todas "atrasadas" no 1º domingo.
  const primeiroDomingo = (() => {
    let d = inicio;
    while (diaDaSemana(d) !== 0) d = somarDias(d, 1);
    return d;
  })();
  ids.forEach((fid, i) => {
    if (!ultimoDomingoFolga.has(fid)) {
      const atraso = (i % intervalo) + 1; // 1..intervalo semanas atrás
      ultimoDomingoFolga.set(fid, somarDias(primeiroDomingo, -7 * atraso));
    }
  });

  // ---------- semana a semana ----------
  const domingosDeFolga = new Map(ids.map((fid) => [fid, 0])); // para desempatar com justiça
  let indiceSemana = 0;
  const folgasPorDia = new Map(); // data → nº de pessoas de folga (para equilibrar)
  const somaFolgaDia = (data) => folgasPorDia.set(data, (folgasPorDia.get(data) ?? 0) + 1);

  for (let seg = segundaDaSemana(inicio); seg <= fim; seg = somarDias(seg, 7)) {
    const dias = Array.from({ length: 7 }, (_, i) => somarDias(seg, i));
    const domingo = dias[6];

    // Situação de cada pessoa em cada dia da semana
    // 'off'   = já é folga (férias, folga marcada, loja fechada)
    // 'fixo'  = já tem outra marcação que não pode mudar (trabalho, atestado, falta)
    // 'livre' = o planejador pode decidir
    // 'passado' = antes do mês e sem dado: conta como trabalhado, não dá pra planejar
    const estado = new Map();
    for (const f of funcionarios) {
      const fid = String(f.id);
      const linha = {};
      for (const d of dias) {
        const marcado = celulasFixas.get(chave(fid, d));
        if (marcado) linha[d] = TIPOS_FOLGA.has(marcado) ? 'off' : 'fixo';
        else if (emFerias(feriasPorFunc.get(fid), d)) linha[d] = 'off';
        else if (diasLojaFechada.has(d)) linha[d] = 'off';
        else if (d < inicio) linha[d] = 'passado';
        else linha[d] = 'livre';
        if (linha[d] === 'off' && d >= inicio && d <= fim) somaFolgaDia(d);
      }
      estado.set(fid, linha);
    }

    const planejar = (fid, d, motivo) => {
      estado.get(fid)[d] = 'off';
      if (d >= inicio && d <= fim) {
        plano.set(chave(fid, d), motivo);
        somaFolgaDia(d);
      }
    };

    // 1. Rodízio de domingo
    const folgouDomingo = new Set();
    const disponiveisDomingo = [];
    for (const f of funcionarios) {
      const fid = String(f.id);
      const st = estado.get(fid)[domingo];
      if (st === 'off') {
        folgouDomingo.add(fid);
        continue;
      }
      if (st !== 'livre') continue;
      if ((f.folga_fixa_semana ?? '') === 'Domingo') {
        planejar(fid, domingo, 'fixa');
        folgouDomingo.add(fid);
        continue;
      }
      disponiveisDomingo.push({ fid, semanas: semanasEntre(ultimoDomingoFolga.get(fid), domingo) });
    }
    const alvo = Math.ceil((disponiveisDomingo.length + folgouDomingo.size) / intervalo) - folgouDomingo.size;
    // Mais tempo sem folgar no domingo primeiro; empate: quem folgou menos domingos;
    // empate de novo: revezamento que gira a cada semana (não favorece sempre o 1º da lista).
    const giro = (fid) => (ids.indexOf(fid) - indiceSemana + ids.length * 100) % ids.length;
    disponiveisDomingo.sort(
      (a, b) =>
        b.semanas - a.semanas ||
        domingosDeFolga.get(a.fid) - domingosDeFolga.get(b.fid) ||
        giro(a.fid) - giro(b.fid)
    );
    disponiveisDomingo.forEach(({ fid, semanas }, i) => {
      // Deixa pelo menos 1 pessoa trabalhando, salvo quem chegou no limite da lei.
      const obrigatorio = semanas >= intervalo;
      const sobra = disponiveisDomingo.length - i > 1;
      if (obrigatorio || (i < alvo && sobra)) {
        planejar(fid, domingo, 'domingo');
        folgouDomingo.add(fid);
      }
    });
    for (const fid of folgouDomingo) {
      ultimoDomingoFolga.set(fid, domingo);
      if (domingo >= inicio) domingosDeFolga.set(fid, (domingosDeFolga.get(fid) ?? 0) + 1);
    }
    indiceSemana += 1;

    // 2 e 3. Folga fixa e folgas variáveis
    const pendentes = [];
    for (const f of funcionarios) {
      const fid = String(f.id);
      const linha = estado.get(fid);
      let precisa = folgasPorSemana(f);
      if (folgouDomingo.has(fid) && !params.domingo_substitui_folga) precisa += 1;
      let faltam = precisa - dias.filter((d) => linha[d] === 'off').length;
      if (faltam <= 0) continue;

      const usaFixa = f.regime_jornada !== '5x2' || params.modo_folgas_5x2 !== 'duas_variaveis';
      const diaFixo = dias.find((d) => DIAS_SEMANA[diaDaSemana(d)] === f.folga_fixa_semana);
      if (usaFixa && diaFixo && diaFixo !== domingo && linha[diaFixo] === 'livre') {
        planejar(fid, diaFixo, 'fixa');
        faltam -= 1;
      }
      for (let i = 0; i < faltam; i++) pendentes.push(fid);
    }

    // Quem tem menos opções escolhe primeiro
    const opcoes = (fid) => dias.filter((d) => d !== domingo && estado.get(fid)[d] === 'livre');
    pendentes.sort((a, b) => opcoes(a).length - opcoes(b).length);

    for (const fid of pendentes) {
      const livres = opcoes(fid);
      if (livres.length === 0) continue; // semana sem espaço (ex.: férias quase inteira)
      const linha = estado.get(fid);
      const folgasDaPessoa = dias.filter((d) => linha[d] === 'off');
      const distancia = (d) =>
        folgasDaPessoa.length === 0
          ? 7
          : Math.min(...folgasDaPessoa.map((o) => Math.abs(dias.indexOf(d) - dias.indexOf(o))));
      livres.sort((a, b) => {
        const carga = (folgasPorDia.get(a) ?? 0) - (folgasPorDia.get(b) ?? 0);
        if (carga !== 0) return carga; // dia com menos gente de folga
        const dist = distancia(b) - distancia(a);
        if (dist !== 0) return dist; // longe das outras folgas da pessoa
        return a < b ? -1 : 1;
      });
      planejar(fid, livres[0], 'variavel');
    }
  }

  // ---------- passada de segurança: no máximo N dias seguidos de trabalho ----------
  const maxSeguidos = Math.max(1, Number(params.max_dias_consecutivos) || 6);
  for (const f of funcionarios) {
    const fid = String(f.id);
    const situacao = (d) => {
      const k = chave(fid, d);
      if (plano.has(k)) return 'off';
      const marcado = celulasFixas.get(k);
      if (marcado) return marcado === 'trabalho' ? 'trabalho' : 'off'; // atestado/falta também interrompem
      if (emFerias(feriasPorFunc.get(fid), d) || diasLojaFechada.has(d)) return 'off';
      if (d < inicio) return 'desconhecido';
      return 'trabalho';
    };
    let seguidos = 0;
    let d = somarDias(inicio, -maxSeguidos);
    while (d <= fim) {
      const st = situacao(d);
      if (st === 'trabalho') seguidos += 1;
      else seguidos = 0; // folga, ou dia sem histórico: não dá para afirmar sequência
      if (seguidos > maxSeguidos) {
        // Janela dos últimos maxSeguidos+1 dias: escolhe onde entra a folga
        const janela = Array.from({ length: maxSeguidos + 1 }, (_, i) => somarDias(d, -i)).filter(
          (x) => x >= inicio && !celulasFixas.has(chave(fid, x)) && situacao(x) === 'trabalho'
        );
        if (janela.length === 0) break; // tudo já marcado manualmente: o motor avisa pelas regras
        janela.sort((a, b) => {
          const fixaA = DIAS_SEMANA[diaDaSemana(a)] === f.folga_fixa_semana ? 0 : 1;
          const fixaB = DIAS_SEMANA[diaDaSemana(b)] === f.folga_fixa_semana ? 0 : 1;
          if (fixaA !== fixaB) return fixaA - fixaB;
          const domA = diaDaSemana(a) === 0 ? 1 : 0;
          const domB = diaDaSemana(b) === 0 ? 1 : 0;
          if (domA !== domB) return domA - domB; // domingo fica com o rodízio
          const carga = (folgasPorDia.get(a) ?? 0) - (folgasPorDia.get(b) ?? 0);
          if (carga !== 0) return carga;
          return a < b ? 1 : -1; // mais tarde primeiro
        });
        const escolhido = janela[0];
        plano.set(chave(fid, escolhido), 'descanso_7_dias');
        somaFolgaDia(escolhido);
        // recomeça a contagem a partir do dia seguinte à folga incluída
        d = somarDias(escolhido, 1);
        seguidos = 0;
        continue;
      }
      d = somarDias(d, 1);
    }
  }

  return plano;
}
