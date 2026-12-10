/* ===== NÚCLEO DE CÁLCULO — Sistema Inteligente de Gestão de Escalas =====
   Funções puras: datas, vendas, demanda, necessidade por faixa, cobertura,
   regras e gerador de escalas. Usado pela interface e pelos testes (Node). */
(function (root) {
  const C = {};

  /* ---------- tempo e datas (datas ISO, sempre em UTC) ---------- */
  C.toMin = s => { if (s == null || s === '') return null; const [h, m] = String(s).split(':').map(Number); return h * 60 + (m || 0); };
  C.hhmm = m => { if (m == null) return ''; m = Math.round(m); const h = Math.floor(m / 60), mm = ((m % 60) + 60) % 60; return String(h).padStart(2, '0') + ':' + String(mm).padStart(2, '0'); };
  C.parseDate = s => new Date(s + 'T00:00:00Z');
  C.iso = d => d.toISOString().slice(0, 10);
  C.addDays = (s, n) => { const d = C.parseDate(s); d.setUTCDate(d.getUTCDate() + n); return C.iso(d); };
  C.dow = s => C.parseDate(s).getUTCDay();               // 0 = domingo
  C.monday = s => { const d = C.dow(s); return C.addDays(s, d === 0 ? -6 : 1 - d); };
  C.fmtData = s => s ? s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) : '';
  C.DOW = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  C.SEMANA = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
  C.TIPOS_DIA = { util: 'Dia útil', sab: 'Sábado', dom: 'Domingo', feriado: 'Feriado' };

  /* ---------- calendário ---------- */
  C.feriadoEm = (data, un, feriados) => (feriados || []).find(f => {
    if (f.data !== data || f.ativo === false) return false;
    if (f.tipo === 'comercial') return false;
    if (f.tipo === 'nacional') return true;
    if (f.tipo === 'estadual') return !f.uf || (un.uf || '').toUpperCase() === (f.uf || '').toUpperCase();
    if (f.tipo === 'municipal') return !!un.municipio && norm(un.municipio) === norm(f.municipio);
    if (f.tipo === 'unidade') return f.unidade === un.cod;
    return false;
  }) || null;
  const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
  C.tipoDia = (data, un, feriados) => {
    if (C.feriadoEm(data, un, feriados)) return 'feriado';
    const d = C.dow(data); return d === 0 ? 'dom' : d === 6 ? 'sab' : 'util';
  };
  C.funcionamento = (un, tipo) => {
    const f = (un.funcionamento || {})[tipo] || {};
    return { aberto: f.aberto !== false && !!f.abre && !!f.fecha, abre: C.toMin(f.abre), fecha: C.toMin(f.fecha),
      preparo: +(un.preparoMin || 0), fechamento: +(un.fechamentoMin || 0) };
  };

  /* ---------- vendas ---------- */
  // lotes: [{unidade, periodo, linhas:[[data,hora,valor,qtd]...]}] ; importados substituem a base no mesmo período
  C.mesclarLotes = (base, importados) => {
    const m = new Map();
    for (const l of base || []) m.set(l.unidade + '|' + l.periodo, l);
    for (const l of importados || []) m.set(l.unidade + '|' + l.periodo, l);
    return [...m.values()];
  };
  C.linhasUnidade = (lotes, cod) => lotes.filter(l => l.unidade === cod).flatMap(l => l.linhas);
  C.percentil = (arr, p) => {
    if (!arr.length) return 0;
    const a = [...arr].sort((x, y) => x - y), k = (p / 100) * (a.length - 1), lo = Math.floor(k), hi = Math.ceil(k);
    return a[lo] + (a[hi] - a[lo]) * (k - lo);
  };
  // perfil de cupons por hora e tipo de dia: {util:[24], sab:[24], dom:[24], feriado:[24], dias:{util:n...}}
  C.perfilDemanda = (linhas, un, feriados, percentil) => {
    const porDia = new Map();
    for (const [d, h, , q] of linhas) {
      if (!porDia.has(d)) porDia.set(d, new Array(24).fill(0));
      porDia.get(d)[h] += q;
    }
    const grupos = { util: [], sab: [], dom: [], feriado: [] };
    for (const [d, arr] of porDia) grupos[C.tipoDia(d, un, feriados)].push(arr);
    const out = { dias: {} };
    for (const t of Object.keys(grupos)) {
      out.dias[t] = grupos[t].length;
      out[t] = Array.from({ length: 24 }, (_, h) => C.percentil(grupos[t].map(a => a[h]), percentil));
      out[t + 'Media'] = Array.from({ length: 24 }, (_, h) => grupos[t].length ? grupos[t].reduce((s, a) => s + a[h], 0) / grupos[t].length : 0);
    }
    if (!out.dias.feriado) { out.feriado = out.dom; out.feriadoMedia = out.domMedia; out.feriadoFonte = 'domingo'; }
    return out;
  };

  /* ---------- necessidade por faixa de 30 min ---------- */
  C.SLOT = 30;
  C.necessidades = (un, tipo, perfil, funcoes) => {
    const fn = C.funcionamento(un, tipo);
    if (!fn.aberto) return { aberto: false, slots: [] };
    const ini = fn.abre - fn.preparo, fim = fn.fecha + fn.fechamento, p = un.parametros || {};
    const ocup = Math.max(0.05, (+p.ocupacao || 85) / 100), minimos = un.minimos || {};
    const slots = [];
    for (let t = ini; t < fim; t += C.SLOT) {
      const hora = Math.floor(t / 60), cup = perfil ? (perfil[tipo] || [])[hora] || 0 : 0, f = {};
      for (const fu of funcoes) {
        let dem = 0;
        if (fu.demanda === 'balcao' && +p.tmaBalcao > 0) dem = Math.ceil(cup * +p.tmaBalcao / (60 * ocup) - 1e-9);
        if (fu.demanda === 'caixa' && +p.tmaCaixa > 0) dem = Math.ceil(cup * +p.tmaCaixa / (60 * ocup) - 1e-9);
        const mi = minimos[fu.id]; let ind = 0;
        if (mi && +mi.qtd > 0 && dentroJanela(mi, t, fn)) ind = +mi.qtd;
        if (ind || dem) f[fu.id] = { ind, des: Math.max(ind, dem) };
      }
      slots.push({ t, hora, cupons: cup, f });
    }
    return { aberto: true, abre: fn.abre, fecha: fn.fecha, ini, fim, slots };
  };
  function dentroJanela(mi, t, fn) {
    const j = mi.janela || 'todo';
    if (j === 'todo') return t >= fn.abre && t < fn.fecha;
    if (j === 'abertura') return t >= fn.abre - fn.preparo && t < fn.abre + 60;
    if (j === 'fechamento') return t >= fn.fecha - 60 && t < fn.fecha + fn.fechamento;
    if (j === 'pontas') return (t >= fn.abre - fn.preparo && t < fn.abre + 60) || (t >= fn.fecha - 60 && t < fn.fecha + fn.fechamento);
    if (j === 'faixa') { const a = C.toMin(mi.ini), b = C.toMin(mi.fim); return a != null && b != null && t >= a && t < b; }
    return false;
  }

  /* ---------- turno ---------- */
  C.duracao = jor => (+jor.diariaMin || 0) + (+jor.intervaloMin || 0);
  // Um turno pode ter saída (s) e duração de intervalo (iv) próprias, quando editado à mão; sem elas vale a jornada.
  C.ivDur = (sh, jor) => sh.iv != null ? +sh.iv : (+jor.intervaloMin || 0);
  C.fimTurno = (sh, jor) => sh.s != null ? +sh.s : sh.e + C.duracao(jor);
  C.minTrab = (sh, jor) => Math.max(0, C.fimTurno(sh, jor) - sh.e - (sh.i == null ? 0 : C.ivDur(sh, jor)));
  C.manual = sh => sh && sh.t === 'T' && (sh.s != null || sh.iv != null);
  // Cria um turno a partir da entrada; em dia de turno reduzido, termina no fechamento e o intervalo segue a CLT art. 71 (até 4 h: sem; até 6 h: 15 min; acima: o da jornada).
  C.novoTurno = (ctx, p, k, e) => {
    const red = p.red && p.red[k];
    if (!red) return { t: 'T', e, i: C.melhorIntervalo(ctx, k, e, p.jor) };
    const s = red.fim, bruto = s - e, iv = bruto > 375 ? (+p.jor.intervaloMin || 60) : bruto > 240 ? 15 : 0;
    return { t: 'T', e, s, iv, i: iv ? C.melhorIntervalo(ctx, k, e, { ...p.jor, diariaMin: bruto - iv, intervaloMin: iv }) : null, red: 1 };
  };
  C.trechos = (sh, jor) => { // períodos efetivamente trabalhados
    const F = C.fimTurno(sh, jor), iv = C.ivDur(sh, jor);
    if (!iv || sh.i == null) return [[sh.e, F]];
    return [[sh.e, sh.i], [sh.i + iv, F]];
  };
  // Conferências de um turno isolado (usadas na edição manual e nos alertas da escala).
  C.checarTurno = (ctx, p, k, sh) => {
    const r = ctx.regras || {}, al = [], dia = ctx.dias[k], F = C.fimTurno(sh, p.jor), iv = C.ivDur(sh, p.jor), mt = C.minTrab(sh, p.jor);
    const lim = r.cctAmpliaDiaria ? (+r.maxDiariaCCTMin || +r.maxDiariaMin) : +r.maxDiariaMin;
    const nm = `${p.nome}: ${C.SEMANA[k]}`;
    if (!(F > sh.e)) { al.push(['bloqueio', `${nm} — a saída precisa ser depois da entrada.`]); return al; }
    if (sh.i != null && iv && (sh.i < sh.e || sh.i + iv > F)) al.push(['bloqueio', `${nm} — o intervalo (${C.hhmm(sh.i)}–${C.hhmm(sh.i + iv)}) fica fora do turno ${C.hhmm(sh.e)}–${C.hhmm(F)}.`]);
    if (lim && mt > lim && C.manual(sh)) al.push(['bloqueio', `${nm} — ${C.hhmm(mt)} de trabalho no dia, acima do limite configurado de ${C.hhmm(lim)}.`]);
    const ivReal = sh.i == null ? 0 : iv, ivMinLonga = +r.intervaloMinJornadaLonga || 60;
    if (mt > 360 && ivReal < ivMinLonga) al.push(['bloqueio', `${nm} — ${C.hhmm(mt)} de trabalho com intervalo de ${ivReal} min. Acima de 6 h a CLT (art. 71) exige no mínimo 1 h; a redução para até 30 min depende de convenção ou acordo coletivo (art. 611-A, III).`]);
    else if (mt > 240 && mt <= 360 && ivReal < 15) al.push(['bloqueio', `${nm} — ${C.hhmm(mt)} de trabalho exige intervalo de 15 min (CLT art. 71, §1º).`]);
    if (ivReal > 120) al.push(['alerta', `${nm} — intervalo de ${C.hhmm(ivReal)}: acima de 2 h depende de acordo escrito ou norma coletiva (CLT art. 71).`]);
    if (dia && dia.aberto && (sh.e < dia.ini || F > dia.fim)) al.push(['bloqueio', `${nm} — turno ${C.hhmm(sh.e)}–${C.hhmm(F)} fora do horário de funcionamento da loja neste dia (${C.hhmm(dia.ini)}–${C.hhmm(dia.fim)}${dia.feriado ? ', ' + dia.feriado.nome : ''}).`]);
    if (dia && !dia.aberto) al.push(['bloqueio', `${nm} — a loja está fechada neste dia.`]);
    if (p.fixa != null && sh.e !== p.fixa) al.push(['info', `${nm} — entrada ${C.hhmm(sh.e)} diferente do horário fixo do cadastro (${C.hhmm(p.fixa)}); alteração manual.`]);
    if (sh.red) al.push(['info', `${nm} — turno reduzido: a loja fecha às ${C.hhmm(dia.fim)}; ${C.hhmm(mt)} de trabalho no dia (a jornada prevê ${C.hhmm(+p.jor.diariaMin)}). A diferença na semana depende de compensação prevista em norma coletiva ou banco de horas.`]);
    else if (C.manual(sh) && mt !== +p.jor.diariaMin) al.push(['info', `${nm} — ${C.hhmm(mt)} de trabalho no dia; a jornada prevê ${C.hhmm(+p.jor.diariaMin)}.`]);
    return al;
  };
  C.presente = (sh, jor, t) => {
    let ov = 0;
    for (const [a, b] of C.trechos(sh, jor)) ov += Math.max(0, Math.min(b, t + C.SLOT) - Math.max(a, t));
    return ov >= C.SLOT / 2;
  };

  /* ---------- contexto de uma semana ---------- */
  // dados: {un, semana, colaboradores, jornadas, funcoes, feriados, ocorrencias, perfil, regras, escalasAnteriores:[semana-1, semana-2]}
  C.contexto = dados => {
    const { un, semana, funcoes, feriados, perfil, regras } = dados;
    const dias = [];
    for (let k = 0; k < 7; k++) {
      const data = C.addDays(semana, k), tipo = C.tipoDia(data, un, feriados), nec = C.necessidades(un, tipo, perfil, funcoes);
      const maxC = Math.max(1, ...nec.slots.map(s => s.cupons));
      nec.slots.forEach(s => s.w = 1 + s.cupons / maxC);
      dias.push({ k, data, tipo, feriado: C.feriadoEm(data, un, feriados), ...nec });
    }
    const ativos = dados.colaboradores.filter(c => c.unidade === un.cod && c.situacao !== 'inativo');
    const pessoas = ativos.map(c => {
      const jor = dados.jornadas[c.jornadaId] || Object.values(dados.jornadas)[0] || { diariaMin: 480, intervaloMin: 60, diasTrab: 5, diasDesc: 2 };
      const D = C.duracao(jor), comps = new Set(c.funcoes || []);
      const disp = c.disponibilidade || {};
      const aus = new Array(7).fill(null);
      for (const o of dados.ocorrencias || []) {
        if (o.colaborador !== c.id || o.ativo === false) continue;
        for (let k = 0; k < 7; k++) { const d = dias[k].data; if (d >= o.inicio && d <= (o.fim || o.inicio)) aus[k] = o; }
      }
      const red = new Array(7).fill(null);
      const cand = dias.map((dia, k) => {
        if (!dia.aberto || aus[k]) return [];
        if (disp.dias && disp.dias.length && !disp.dias.includes(C.dow(dia.data))) return [];
        const lo = Math.max(dia.ini, C.toMin(disp.ini) ?? -1e9), fimD = Math.min(dia.fim, C.toMin(disp.fim) ?? 1e9), hi = fimD - D;
        // dia em que a loja funciona menos que o turno completo (ex.: domingo até 15h): turno reduzido que termina no fechamento
        if (hi < lo) {
          if (fimD - lo < 240) return [];
          red[k] = { fim: fimD };
          const out = []; for (let e = lo; e <= fimD - 240; e += 30) out.push(e);
          const fx = c.entradaFixa ? C.toMin(c.entradaFixa) : null;
          return fx != null && out.includes(fx) ? [fx] : out;
        }
        if (c.entradaFixa) { const e = C.toMin(c.entradaFixa); return e >= lo && e <= hi ? [e] : []; }
        const out = []; for (let e = Math.ceil(lo / 30) * 30; e <= hi; e += 30) out.push(e);
        if (hi >= lo && !out.includes(hi)) out.push(hi);
        if (lo <= hi && !out.includes(lo)) out.unshift(lo);
        return out;
      });
      const nAus = aus.filter(Boolean).length;
      // simulação de transição: número de folgas da semana definido pelo cenário (ex.: 1 folga na 1ª semana, 3 na seguinte)
      const fsRaw = dados.folgasPor ? dados.folgasPor[c.id] : dados.folgasSemana, fsOv = fsRaw != null ? Math.max(0, Math.min(7, +fsRaw)) : null;
      const dT = fsOv != null ? 7 - fsOv : (+jor.diasTrab || 5), dD = fsOv != null ? fsOv : (+jor.diasDesc || 2);
      const alvo = Math.max(0, Math.min(dT, 7 - nAus - dD + Math.min(nAus, dD)));
      // histórico das semanas anteriores
      const hist = { domingos: [], fimDomingo: null, seguidos: 0, conhecido: false, folgaDomingo: false };
      (dados.escalasAnteriores || []).forEach((esc, idx) => {
        const it = esc && esc.itens && esc.itens[c.id];
        if (!it) {
          // sem escala no sistema: usa o rodízio de domingos cadastrado para saber se o domingo anterior foi de folga
          const f = C.domingoFolga(c.domingos, C.addDays(semana, -1 - 7 * idx));
          hist.domingos[idx] = f == null ? null : !f; if (f != null) hist.domInferido = true;
          if (idx === 0 && f != null) hist.folgaDomingo = f;
          return;
        }
        hist.conhecido = true;
        hist.domingos[idx] = it[6] && it[6].t === 'T';
        if (idx === 0) {
          if (it[6] && it[6].t === 'T') hist.fimDomingo = C.fimTurno(it[6], jor) - 1440;
          hist.folgaDomingo = !!(it[6] && it[6].t === 'F'); // relativo ao início de segunda
          let n = 0; for (let k = 6; k >= 0 && it[k] && it[k].t === 'T'; k--) n++; hist.seguidos = n;
        }
      });
      return { id: c.id, nome: c.nome, cargo: c.cargo, sexo: c.sexo || '', comps, jor, D, aus, cand, red, alvo, hist, dT, dD, simFs: fsOv, domRod: C.domingoFolga(c.domingos, dias[6].data), folgaFixa: (c.folgaFixa || []).map(Number), demo: !!c.demonstrativo, fixa: c.entradaFixa ? C.toMin(c.entradaFixa) : null };
    });
    const qualif = {};
    for (const f of funcoes) qualif[f.id] = pessoas.filter(p => p.comps.has(f.id)).length;
    const regrasFolga = (dados.regrasFolga || []).filter(rg => rg && rg.ativo !== false).map(rg => ({ ...rg, idx: (rg.pessoas || []).map(id => pessoas.findIndex(p => p.id === id)).filter(i => i >= 0) })).filter(rg => rg.idx.length);
    return { un, semana, dias, pessoas, funcoes, qualif, regras: regras || {}, perfil, padrao: dados.padrao || null, regrasFolga };
  };

  /* ---------- intervalo: posiciona no menor movimento da janela permitida ---------- */
  C.melhorIntervalo = (ctx, k, e, jor) => {
    const ck = (ctx._iv = ctx._iv || new Map()), key = k + '|' + e + '|' + jor.diariaMin + '|' + jor.intervaloMin;
    if (ck.has(key)) return ck.get(key);
    const v = melhorIntervaloCalc(ctx, k, e, jor); ck.set(key, v); return v;
  };
  const melhorIntervaloCalc = (ctx, k, e, jor) => {
    const iv = +jor.intervaloMin || 0; if (!iv) return null;
    const r = ctx.regras, D = C.duracao(jor), dia = ctx.dias[k];
    const a = e + (+r.intervaloMinAposEntrada || 120), b = Math.min(e + (+r.intervaloMaxAposEntrada || 300), e + D - iv - 60);
    let best = null, bv = Infinity;
    for (let i = a; i <= b; i += 30) {
      let v = 0; for (const s of dia.slots) if (s.t + C.SLOT > i && s.t < i + iv) v += s.cupons;
      if (v < bv - 1e-9) { bv = v; best = i; }
    }
    return best == null ? e + Math.floor((D - iv) / 2 / 30) * 30 : best;
  };

  /* ---------- avaliação de um dia (rápida, com cache de presença) ---------- */
  const prep = ctx => {
    if (ctx._prep) return ctx._prep;
    const fids = ctx.funcoes.map(f => f.id), nF = fids.length;
    const masks = ctx.pessoas.map(p => fids.reduce((m, f, j) => p.comps.has(f) ? m | (1 << j) : m, 0));
    const ncomp = masks.map(m => { let c = 0; for (let x = m; x; x &= x - 1) c++; return c; });
    const dias = ctx.dias.map(d => d.slots.map(s => {
      const ind = new Int16Array(nF), des = new Int16Array(nF);
      fids.forEach((f, j) => { if (s.f[f]) { ind[j] = s.f[f].ind; des[j] = s.f[f].des; } });
      return { t: s.t, w: s.w, ind, des, cupons: s.cupons };
    }));
    const okF = fids.map(f => ctx.qualif[f] > 0);
    return (ctx._prep = { fids, nF, masks, ncomp, dias, okF, cache: ctx.pessoas.map(() => new Map()) });
  };
  const presenca = (ctx, P, pi, k, sh) => {
    const key = (sh.s == null && sh.iv == null) ? k * 100000 + sh.e * 50 + (sh.i == null ? 0 : (sh.i - sh.e + 1)) : `${k}|${sh.e}|${sh.i}|${sh.s}|${sh.iv}`;
    let v = P.cache[pi].get(key);
    if (!v) { const p = ctx.pessoas[pi]; v = Uint8Array.from(P.dias[k], s => C.presente(sh, p.jor, s.t) ? 1 : 0); P.cache[pi].set(key, v); }
    return v;
  };
  C.avaliarDia = (ctx, est, k, detalhe) => {
    const P = prep(ctx), dia = ctx.dias[k], res = { k, slots: [], defInd: 0, defDes: 0, exc: 0, custo: 0 };
    if (!dia.aberto) return res;
    const nF = P.nF, ps = [], vs = [];
    for (let pi = 0; pi < est.length; pi++) { const sh = est[pi][k]; if (sh && sh.t === 'T') { ps.push(pi); vs.push(presenca(ctx, P, pi, k, sh)); } }
    const pe = +(ctx.regras.pesos || {}).desejavel || 10, px = +(ctx.regras.pesos || {}).excesso || 1;
    const atr = new Int16Array(nF), qtd = new Int16Array(nF), livre = new Uint8Array(ps.length);
    P.dias[k].forEach((s, si) => {
      const aqui = []; for (let j = 0; j < ps.length; j++) if (vs[j][si]) aqui.push(j);
      atr.fill(0); qtd.fill(0);
      for (const j of aqui) { livre[j] = 1; const m = P.masks[ps[j]]; for (let f = 0; f < nF; f++) if (m & (1 << f)) qtd[f]++; }
      const ordem = []; for (let f = 0; f < nF; f++) if (s.des[f] > 0) ordem.push(f);
      ordem.sort((a, b) => (s.ind[b] > 0) - (s.ind[a] > 0) || qtd[a] - qtd[b]);
      let dI = 0, dD = 0; const di = detalhe ? {} : null, dd = detalhe ? {} : null, at = detalhe ? {} : null;
      for (let nivel = 0; nivel < 2; nivel++) for (const f of ordem) {
        const alvo = nivel ? s.des[f] : s.ind[f];
        while (atr[f] < alvo) {
          let pick = -1;
          for (const j of aqui) if (livre[j] && (P.masks[ps[j]] & (1 << f)) && (pick < 0 || P.ncomp[ps[j]] < P.ncomp[ps[pick]])) pick = j;
          if (pick < 0) break; livre[pick] = 0; atr[f]++;
        }
        const falta = Math.max(0, alvo - atr[f]);
        if (P.okF[f]) { if (nivel) dD += falta; else dI += falta; }
        if (detalhe) { (nivel ? dd : di)[P.fids[f]] = falta; }
      }
      let nl = 0; for (const j of aqui) nl += livre[j];
      res.defInd += dI; res.defDes += dD * s.w; res.exc += nl;
      if (detalhe) {
        for (const f of ordem) at[P.fids[f]] = atr[f];
        res.slots.push({ t: s.t, presentes: aqui.length, ids: aqui.map(j => ctx.pessoas[ps[j]].id), atrib: at, dInd: di, dDes: dd, livres: nl, cupons: s.cupons, f: dia.slots[si].f });
      }
    });
    res.custo = 1000 * res.defInd + pe * res.defDes + px * res.exc * 0.5;
    return res;
  };

  /* ---------- regras por pessoa ---------- */
  C.avaliarPessoa = (ctx, est, pi, coletar) => {
    const p = ctx.pessoas[pi], r = ctx.regras, it = est[pi], al = [];
    let custo = 0; const H = 20000; // regra obrigatória: sempre pesa mais que critérios de preferência (padrão, distribuição de folgas)
    const inter = +r.interjornadaMin || 660, maxSeg = +r.maxDiasSeguidos || 6, pesos = r.pesos || {};
    const trab = it.map(x => x && x.t === 'T');
    // dias de trabalho x alvo
    const n = trab.filter(Boolean).length;
    if (n !== p.alvo) { custo += H * Math.abs(n - p.alvo); coletar && al.push(['bloqueio', `${p.nome}: ${n} dia(s) de trabalho na semana; a jornada prevê ${p.alvo}.`]); }
    // repousos mínimos (não contam ausências)
    const folgas = it.filter(x => x && x.t === 'F').length, aus = p.aus.filter(Boolean).length;
    const minRep = Math.max(0, (p.dD ?? (+p.jor.diasDesc || 2)) - Math.max(0, aus - ((p.dT ?? (+p.jor.diasTrab || 5)) - p.alvo)));
    if (folgas < Math.min(+r.repousosSemana || 2, minRep)) { custo += H; coletar && al.push(['bloqueio', `${p.nome}: ${folgas} repouso(s) na semana; o mínimo configurado é ${r.repousosSemana || 2}.`]); }
    if (p.simFs != null && folgas < (+r.repousosSemana || 2) && !(folgas < Math.min(+r.repousosSemana || 2, minRep))) coletar && al.push(['bloqueio', `${p.nome}: ${folgas} repouso(s) na semana (cenário de transição); o mínimo configurado é ${r.repousosSemana || 2}.`]);
    // descanso entre jornadas
    let fimAnt = p.hist.fimDomingo != null ? p.hist.fimDomingo : null;
    for (let k = 0; k < 7; k++) {
      if (trab[k]) {
        const ini = k * 1440 + it[k].e;
        if (fimAnt != null && ini - fimAnt < inter) { custo += H; coletar && al.push(['bloqueio', `${p.nome}: ${C.SEMANA[k]} — descanso entre jornadas de ${C.hhmm(ini - fimAnt)}, abaixo de ${C.hhmm(inter)}.`]); }
        fimAnt = k * 1440 + C.fimTurno(it[k], p.jor);
        { const dia = ctx.dias[k]; if (!dia.aberto || it[k].e < dia.ini || C.fimTurno(it[k], p.jor) > dia.fim) custo += H; }
        if (C.manual(it[k]) || p.fixa != null || coletar) for (const [nv, msg] of C.checarTurno(ctx, p, k, it[k]).filter(([, m]) => !/fora do horário de funcionamento|loja está fechada/.test(m) || coletar)) { if (nv === 'bloqueio') custo += H; else if (nv === 'alerta') custo += 50; if (coletar) al.push([nv, msg]); }
      }
    }
    // carga semanal quando há horários editados à mão
    {
      const sem = it.reduce((t, x) => t + (x && x.t === 'T' ? C.minTrab(x, p.jor) : 0), 0), prev = p.alvo * (+p.jor.diariaMin || 0);
      if (r.tetoSemanalMin && sem > +r.tetoSemanalMin) { custo += H; coletar && al.push(['bloqueio', `${p.nome}: ${C.hhmm(sem)} de trabalho na semana, acima do teto configurado de ${C.hhmm(r.tetoSemanalMin)}.`]); }
      else if (it.some(C.manual) && sem !== prev) { custo += 20; coletar && al.push(['alerta', `${p.nome}: ${C.hhmm(sem)} de trabalho na semana; a jornada prevê ${C.hhmm(prev)}. Confira compensação ou banco de horas conforme a norma coletiva.`]); }
    }
    // dias seguidos (inclui a semana anterior)
    let seq = p.hist.seguidos || 0, pior = 0;
    for (let k = 0; k < 7; k++) { seq = trab[k] ? seq + 1 : 0; pior = Math.max(pior, seq); }
    if (pior > maxSeg) { custo += H * (pior - maxSeg); coletar && al.push(['bloqueio', `${p.nome}: ${pior} dias seguidos de trabalho; o máximo configurado é ${maxSeg}.`]); }
    // domingos
    const jan = +r.domingoJanelaSemanas || 3, dom = ctx.dias[6];
    if (dom.aberto && trab[6]) {
      const h = p.hist.domingos;
      const ultimos = h.slice(0, jan - 1);
      if (ultimos.length === jan - 1 && ultimos.every(x => x === true)) { custo += H; coletar && al.push(['bloqueio', `${p.nome}: trabalharia o ${jan}º domingo seguido; a regra configurada exige folga em 1 domingo a cada ${jan} semanas.`]); }
      if (r.aplicarRegraMulher && p.sexo === 'F') {
        const jm = +r.domingoMulherSemanas || 2, um = h.slice(0, jm - 1);
        if (um.length === jm - 1 && um.every(x => x === true)) { custo += H; coletar && al.push(['bloqueio', `${p.nome}: revezamento dominical das empregadas (CLT art. 386) — já trabalhou o(s) domingo(s) anterior(es).`]); }
      }
      custo += +pesos.domingo || 0; // preferência legal de repouso aos domingos
    }
    // folga fixa na semana cadastrada no colaborador (dias da semana)
    if (p.folgaFixa && p.folgaFixa.length) for (let k = 0; k < 7; k++) {
      if (!it[k] || it[k].t !== 'T' || !p.folgaFixa.includes(C.dow(ctx.dias[k].data))) continue;
      custo += H; coletar && al.push(['bloqueio', `${p.nome}: ${C.SEMANA[k]} é dia de folga fixa no cadastro; está escalado para trabalhar.`]);
    }
    // rodízio de domingos cadastrado no colaborador
    if (p.domRod != null && dom.aberto && !p.aus[6] && p.cand[6].length && it[6]) {
      const dd = C.fmtData(dom.data).slice(0, 5);
      if (p.domRod && it[6].t === 'T') { custo += H; coletar && al.push(['bloqueio', `${p.nome}: pelo rodízio de domingos, folga no domingo ${dd}; está escalado para trabalhar.`]); }
      if (!p.domRod && it[6].t === 'F') {
        custo += +(pesos.rodizioDomingo ?? 5000);
        const jan = +r.domingoJanelaSemanas || 3, ult = p.hist.domingos.slice(0, jan - 1), legal = ult.length === jan - 1 && ult.every(x => x === true);
        coletar && al.push(['alerta', `${p.nome}: pelo rodízio de domingos, trabalharia no domingo ${dd}; ficou de folga${legal ? ` porque já trabalhou os ${jan - 1} domingos anteriores e a regra configurada exige folga em 1 domingo a cada ${jan} semanas (conflito entre o rodízio e a regra legal — validar o ciclo)` : ''}.`]);
      }
    }
    // folgas em dias seguidos (critério de distribuição; não é regra legal). Só conta quando os dois dias permitiam trabalho.
    if (!r.permitirFolgasSeguidas) {
      const wS = +(pesos.folgaSeguida ?? 600), pares = [];
      if (p.hist.folgaDomingo && it[0] && it[0].t === 'F' && p.cand[0].length) pares.push(['domingo anterior', C.SEMANA[0]]);
      for (let k = 0; k < 6; k++) if (it[k] && it[k].t === 'F' && it[k + 1] && it[k + 1].t === 'F' && p.cand[k].length && p.cand[k + 1].length) pares.push([C.SEMANA[k], C.SEMANA[k + 1]]);
      if (pares.length) { custo += wS * pares.length; coletar && al.push(['alerta', `${p.nome}: folgas em dias seguidos (${pares.map(x => x.join(' e ')).join('; ')}). A regra configurada pede folgas separadas na semana.`]); }
    }
    // escala padrão da unidade: cada dia diferente do padrão custa (folga/trabalho trocados pesa mais que horário diferente)
    const pad = ctx.padrao && ctx.padrao[p.id];
    if (pad) {
      const wP = +(pesos.padrao ?? 1200), wH = +(pesos.padraoHorario ?? 200), dif = [];
      for (let k = 0; k < 7; k++) {
        const a = pad[k], b = it[k]; if (!a || !b || b.t === 'A' || p.aus[k]) continue;
        if (k === 6 && p.domRod != null && b.t !== (a.t === 'T' ? 'T' : 'F')) continue; // no domingo, o rodízio manda (a escala padrão é de uma semana só)
        const ta = a.t === 'T' ? 'T' : 'F';
        if (ta !== b.t) { custo += wP; dif.push(`${C.SEMANA[k]} ${ta === 'T' ? 'trabalho → folga' : 'folga → trabalho'}`); }
        else if (b.t === 'T' && a.e !== b.e) { custo += wH; dif.push(`${C.SEMANA[k]} entrada ${C.hhmm(a.e)} → ${C.hhmm(b.e)}`); }
      }
      if (coletar && dif.length) al.push(['info', `${p.nome}: diferente da escala padrão — ${dif.join('; ')}.`]);
    }
    // estabilidade de horário
    const ents = new Set(it.filter(x => x && x.t === 'T').map(x => x.e));
    custo += (+pesos.variacao || 4) * Math.max(0, ents.size - 1);
    return coletar ? { custo, alertas: al } : custo;
  };

  /* ---------- distribuição das folgas: turno predominante e equilíbrio por dia ---------- */
  // Rodízio de domingos do colaborador: true = folga prevista, false = trabalho previsto, null = sem rodízio (o gerador escolhe).
  C.semanasEntre = (a, b) => Math.round((Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10)) - Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10))) / (7 * 864e5));
  C.domingoFolga = (dom, data) => {
    if (!dom || !dom.modo) return null;
    if (dom.modo === 'todos') return true;
    if (dom.modo === 'ciclo' && dom.ref && +dom.cada >= 1) { const n = +dom.cada, w = C.semanasEntre(dom.ref, data); return ((w % n) + n) % n === 0; }
    return null;
  };
  C.NOME_TURNO = { M: 'manhã', T: 'tarde' };
  // Cor da célula pela entrada: manhã até 08:00, intermediário 08:01–12:00, tarde a partir de 12:01.
  C.faixaEntrada = e => e <= 480 ? 'tm' : e <= 720 ? 'ti' : 'tt';
  C.NOME_FAIXA = { tm: 'manhã (entrada até 08:00)', ti: 'intermediário (entrada 08:01–12:00)', tt: 'tarde (entrada a partir de 12:01)' };
  // Turno predominante da pessoa na semana: compara o meio de cada turno com o meio do horário da loja no dia.
  C.turnoDe = (ctx, p, row) => {
    let m = 0, t = 0;
    row.forEach((x, k) => { if (!x || x.t !== 'T') return; const dia = ctx.dias[k], meio = dia.aberto ? (dia.ini + dia.fim) / 2 : 870; if ((x.e + C.fimTurno(x, p.jor)) / 2 < meio) m++; else t++; });
    if (!m && !t) return p.fixa != null ? (p.fixa + p.D / 2 < 870 ? 'M' : 'T') : null;
    return m >= t ? 'M' : 'T';
  };
  // Penaliza folgas (e ausências) simultâneas no mesmo turno e dias com gente demais fora; o custo cresce em pares (quadrático), o que espalha as folgas.
  C.custoFolgas = (ctx, est, coletar) => {
    const r = ctx.regras || {}, pe = r.pesos || {}, wT = pe.folgaTurno ?? 60, wD = pe.folgaDia ?? 15;
    const grupos = ctx.pessoas.map((p, pi) => C.turnoDe(ctx, p, est[pi]));
    const abertos = ctx.dias.filter(d => d.aberto).map(d => d.k), nA = abertos.length || 1;
    const fora = k => est.reduce((a, row, pi) => (row[k].t !== 'T' ? a.push(pi) : 0, a), []);
    let tot = 0; const totG = { M: 0, T: 0 };
    for (const k of abertos) for (const pi of fora(k)) { tot++; if (grupos[pi]) totG[grupos[pi]]++; }
    const maxD = +r.maxFolgasDia || Math.ceil(tot / nA), maxG = g => +r.maxFolgasTurnoDia || Math.max(1, Math.ceil(totG[g] / nA));
    let custo = 0; const al = [], dist = [];
    for (const k of abertos) {
      const f = fora(k), n = f.length, dia = ctx.dias[k], rot = `${C.SEMANA[k]} ${C.fmtData(dia.data).slice(0, 5)}`;
      custo += wD * n * (n - 1) / 2;
      if (n > maxD) { custo += 4 * wD * (n - maxD); coletar && al.push(['alerta', `${rot}: ${n} pessoas fora (folga ou ausência); para a semana ficar equilibrada o ideal é até ${maxD} por dia.`]); }
      const linha = { k, total: n };
      for (const g of ['M', 'T']) {
        const q = f.filter(pi => grupos[pi] === g); linha[g] = q.length;
        custo += wT * q.length * (q.length - 1) / 2;
        const mx = maxG(g);
        if (q.length > mx) { custo += 6 * wT * (q.length - mx); coletar && al.push(['alerta', `${rot}: ${q.length} pessoas do turno da ${C.NOME_TURNO[g]} fora ao mesmo tempo (${q.map(pi => ctx.pessoas[pi].nome).join(', ')}); o máximo ${+r.maxFolgasTurnoDia ? 'configurado' : 'para distribuir bem a semana'} é ${mx}.`]); }
      }
      dist.push(linha);
      // regras de folga da unidade
      for (const rg of ctx.regrasFolga || []) {
        if (rg.dias && rg.dias.length && !rg.dias.includes(C.dow(dia.data))) continue;
        const pref = rg.forca === 'preferencia', w = pref ? +(pe.regraFolga ?? 300) : 20000, nv = pref ? 'alerta' : 'bloqueio', mot = rg.motivo ? ` (${rg.motivo})` : '';
        const nomes = ii => ii.map(i => ctx.pessoas[i].nome).join(', ');
        if (rg.tipo === 'naoJuntos') { const fo = rg.idx.filter(i => est[i][k].t !== 'T'); if (fo.length >= 2 && fo.some(i => est[i][k].t === 'F')) { custo += w * (fo.length - 1); coletar && al.push([nv, `${rot}: ${nomes(fo)} fora no mesmo dia — regra da unidade: não folgar juntos${mot}.`]); } }
        else if (rg.tipo === 'minPresentes') { const pres = rg.idx.filter(i => est[i][k].t === 'T').length, mn = Math.min(+rg.min || 1, rg.idx.length); if (pres < mn && rg.idx.some(i => est[i][k].t === 'F')) { custo += w * (mn - pres); coletar && al.push([nv, `${rot}: só ${pres} de ${nomes(rg.idx)} trabalhando; a regra da unidade pede pelo menos ${mn}${mot}.`]); } }
        else if (rg.tipo === 'diaFixo') { for (const i of rg.idx) if (est[i][k].t === 'T') { custo += w; coletar && al.push([nv, `${rot}: ${ctx.pessoas[i].nome} deveria folgar neste dia — regra da unidade${mot}.`]); } }
        else if (rg.tipo === 'diaProibido') { for (const i of rg.idx) if (est[i][k].t === 'F') { custo += w; coletar && al.push([nv, `${rot}: ${ctx.pessoas[i].nome} não deve folgar neste dia — regra da unidade${mot}.`]); } }
      }
    }
    return coletar ? { custo, alertas: al, grupos, dist, maxD, maxM: maxG('M'), maxT: maxG('T') } : custo;
  };

  /* ---------- custo total ---------- */
  C.custoTotal = (ctx, est) => {
    let c = 0; for (let k = 0; k < 7; k++) c += C.avaliarDia(ctx, est, k).custo;
    for (let pi = 0; pi < ctx.pessoas.length; pi++) c += C.avaliarPessoa(ctx, est, pi, false);
    return c + C.custoFolgas(ctx, est, false);
  };

  /* ---------- RNG ---------- */
  C.rng = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };

  /* ---------- estado a partir de uma escala salva ---------- */
  C.estadoDeEscala = (ctx, itens) => ctx.pessoas.map(p => {
    const it = (itens || {})[p.id];
    return Array.from({ length: 7 }, (_, k) => {
      if (p.aus[k]) return { t: 'A', motivo: p.aus[k].tipo };
      const x = it && it[k];
      if (!x || x.t === 'A') return { t: 'F' };
      return x.t === 'T' ? C.copiaTurno(x) : { t: 'F' };
    });
  });
  C.copiaTurno = x => { const o = { t: 'T', e: x.e, i: x.i == null ? null : x.i }; if (x.s != null) o.s = x.s; if (x.iv != null) o.iv = x.iv; if (x.red) o.red = 1; return o; };
  C.itensDeEstado = (ctx, est) => Object.fromEntries(ctx.pessoas.map((p, pi) => [p.id, est[pi].map(x => x.t === 'T' ? C.copiaTurno(x) : x.t === 'A' ? { t: 'A', motivo: x.motivo || '' } : { t: 'F' })]));

  /* ---------- gerador (recozimento simulado, em etapas) ---------- */
  C.criarGerador = (ctx, opcoes = {}) => {
    const rnd = C.rng(opcoes.semente || 20261127), P = ctx.pessoas, nP = P.length;
    const total = opcoes.iteracoes || Math.max(20000, 5000 * nP);
    // ponto de partida: folgas espalhadas — cada pessoa folga nos dias com menos gente fora, primeiro no próprio turno
    const dem = ctx.dias.map(d => d.slots.reduce((s, x) => s + x.cupons, 0)), demMax = Math.max(1, ...dem);
    const foraD = Array(7).fill(0), foraG = { M: Array(7).fill(0), T: Array(7).fill(0) };
    const e0s = P.map((p, pi) => { const base = p.cand.flat(); return p.fixa != null && base.includes(p.fixa) ? p.fixa : base.length ? base[Math.floor(((pi * 0.618) % 1) * base.length)] : null; });
    const grupo0 = P.map((p, pi) => e0s[pi] == null ? null : (e0s[pi] + p.D / 2 < 870 ? 'M' : 'T'));
    const ordemIni = P.map((p, pi) => pi).sort((a, b) => P[a].cand.filter(c => c.length).length - P[b].cand.filter(c => c.length).length || rnd() - 0.5);
    // dias travados pelo usuário (opcoes.travas = { idColaborador: { k: célula } }): o gerador não altera
    const TR = P.map(p => { const t = (opcoes.travas || {})[p.id] || {}; return Array.from({ length: 7 }, (_, k) => p.aus[k] ? null : t[k] ? (t[k].t === 'T' ? C.copiaTurno(t[k]) : { t: 'F' }) : null); });
    const livre = (pi, k) => !TR[pi][k];
    const escolhidosDe = [], forc = P.map(() => new Set()), proib = P.map(() => new Set()), parc = P.map(() => new Set()), folgaDe = P.map(() => new Set());
    P.forEach((p, pi) => { if (p.domRod === true) forc[pi].add(6); if (p.domRod === false) proib[pi].add(6); (p.folgaFixa || []).forEach(dw => { for (let k = 0; k < 7; k++) if (C.dow(ctx.dias[k].data) === dw) forc[pi].add(k); }); });
    for (const rg of ctx.regrasFolga || []) {
      const ks = [0, 1, 2, 3, 4, 5, 6].filter(k => !(rg.dias && rg.dias.length) || rg.dias.includes(C.dow(ctx.dias[k].data)));
      if (rg.tipo === 'diaFixo') rg.idx.forEach(i => ks.forEach(k => forc[i].add(k)));
      if (rg.tipo === 'diaProibido') rg.idx.forEach(i => ks.forEach(k => proib[i].add(k)));
      if (rg.tipo === 'naoJuntos' || rg.tipo === 'minPresentes') rg.idx.forEach(i => rg.idx.forEach(j => { if (i !== j) parc[i].add(j); }));
    }
    for (const pi of ordemIni) {
      const p = P[pi], g = grupo0[pi], disp = [0, 1, 2, 3, 4, 5, 6].filter(k => p.cand[k].length);
      for (let k = 0; k < 7; k++) if (!disp.includes(k)) { foraD[k]++; if (g) foraG[g][k]++; }
      const nF = Math.max(0, disp.length - p.alvo), folgas = new Set();
      for (const k of disp) if (TR[pi][k] && TR[pi][k].t === 'F') { folgas.add(k); foraD[k]++; if (g) foraG[g][k]++; folgaDe[pi].add(k); }
      for (const k of disp) if (livre(pi, k) && forc[pi].has(k) && folgas.size < nF) { folgas.add(k); foraD[k]++; if (g) foraG[g][k]++; folgaDe[pi].add(k); }
      for (let q = folgas.size; q < nF; q++) {
        let best = null, bv = Infinity;
        for (const k of disp) { if (folgas.has(k) || !livre(pi, k)) continue; if (proib[pi].has(k) && disp.some(x => !folgas.has(x) && !proib[pi].has(x))) continue;
          const choque = [...parc[pi]].some(j => folgaDe[j].has(k) || P[j].aus[k]) ? 8 : 0; const v = choque + (!ctx.regras.permitirFolgasSeguidas && (folgas.has(k - 1) || folgas.has(k + 1)) ? 4 : 0) + (g ? foraG[g][k] * 3 : 0) + foraD[k] + 0.8 * dem[k] / demMax + (k === 6 ? -0.3 : 0) + rnd() * 0.2; if (v < bv) { bv = v; best = k; } }
        if (best == null) break; folgas.add(best); foraD[best]++; if (g) foraG[g][best]++; folgaDe[pi].add(best);
      }
      escolhidosDe[pi] = new Set(disp.filter(k => !folgas.has(k)));
    }
    const doPadrao = (p) => {
      const pad = ctx.padrao && ctx.padrao[p.id]; if (!pad) return null;
      return Array.from({ length: 7 }, (_, k) => {
        if (p.aus[k]) return { t: 'A', motivo: p.aus[k].tipo };
        const a = pad[k], c = p.cand[k];
        if (!a || a.t !== 'T') return { t: 'F' };
        // o horário do padrão vale mesmo fora do horário fixo do cadastro, desde que caiba no funcionamento da loja e na disponibilidade
        const dia = ctx.dias[k], cabe = c.length && dia.aberto && a.e >= dia.ini && C.fimTurno(a, p.jor) <= dia.fim;
        // em dia de turno reduzido (domingo/feriado curto), o turno do padrão é refeito para terminar no fechamento
        if (p.red && p.red[k] && !(a.red && C.fimTurno(a, p.jor) <= dia.fim && c.includes(a.e))) { if (!c.length) return { t: 'F' }; const e = c.includes(a.e) ? a.e : c.reduce((b, x) => Math.abs(x - a.e) < Math.abs(b - a.e) ? x : b, c[0]); return C.novoTurno(ctx, p, k, e); }
        if (cabe) { const o = C.copiaTurno(a); if (o.i == null && (+p.jor.intervaloMin || 0) && o.iv == null) o.i = C.melhorIntervalo(ctx, k, o.e, p.jor); return o; }
        // entrada do padrão fora do possível neste dia (horário da loja/disponibilidade): usa a mais próxima; sem candidata, folga
        if (!c.length) return { t: 'F' };
        const e = c.reduce((b, x) => Math.abs(x - a.e) < Math.abs(b - a.e) ? x : b, c[0]);
        return C.novoTurno(ctx, p, k, e);
      });
    };
    const est0 = P.map((p, pi) => {
      const viaPadrao = doPadrao(p); if (viaPadrao) return viaPadrao;
      const escolhidos = escolhidosDe[pi], e0 = e0s[pi];
      return Array.from({ length: 7 }, (_, k) => {
        if (p.aus[k]) return { t: 'A', motivo: p.aus[k].tipo };
        if (!escolhidos.has(k)) return { t: 'F' };
        const c = p.cand[k]; const e = c.includes(e0) ? e0 : c[Math.floor(rnd() * c.length)];
        return C.novoTurno(ctx, p, k, e);
      });
    });
    const est = est0.map((row, pi) => row.map((x, k) => TR[pi][k] ? { ...TR[pi][k] } : x));
    let diaC = Array.from({ length: 7 }, (_, k) => C.avaliarDia(ctx, est, k).custo);
    let pesC = P.map((_, pi) => C.avaliarPessoa(ctx, est, pi, false));
    let folC = C.custoFolgas(ctx, est, false);
    let atual = diaC.reduce((a, b) => a + b, 0) + pesC.reduce((a, b) => a + b, 0) + folC;
    let melhor = atual, melhorEst = est.map(r => r.map(x => ({ ...x })));
    let it = 0; const T0 = ctx.padrao ? 20 : 300, T1 = 0.3; // com escala padrão, parte dela e faz só ajustes locais
    const passo = n => {
      for (let q = 0; q < n && it < total; q++, it++) {
        const T = T0 * Math.pow(T1 / T0, it / total);
        const pi = Math.floor(rnd() * nP), p = P[pi], row = est[pi];
        const tipo = rnd(); let mud = [];
        if (tipo < 0.35) { // troca folga <-> trabalho
          const ws = [], fs = [];
          for (let k = 0; k < 7; k++) { if (!livre(pi, k)) continue; if (row[k].t === 'T') ws.push(k); else if (row[k].t === 'F' && p.cand[k].length) fs.push(k); }
          if (!ws.length || !fs.length) continue;
          const a = ws[Math.floor(rnd() * ws.length)], b = fs[Math.floor(rnd() * fs.length)];
          const ref = row[a].e, c = p.cand[b], e = c.includes(ref) ? ref : c[Math.floor(rnd() * c.length)];
          mud = [[a, row[a]], [b, row[b]]];
          row[a] = { t: 'F' }; row[b] = C.novoTurno(ctx, p, b, e);
        } else if (tipo < 0.85) { // muda horário de um dia
          const ws = []; for (let k = 0; k < 7; k++) if (livre(pi, k) && row[k].t === 'T' && p.cand[k].length > 1) ws.push(k);
          if (!ws.length) continue;
          const k = ws[Math.floor(rnd() * ws.length)], c = p.cand[k];
          let e; if (rnd() < 0.5) { const ix = c.indexOf(row[k].e); const j = Math.max(0, Math.min(c.length - 1, ix + (rnd() < 0.5 ? -1 : 1) * (1 + Math.floor(rnd() * 2)))); e = c[j]; } else e = c[Math.floor(rnd() * c.length)];
          if (e === row[k].e) continue;
          mud = [[k, row[k]]]; row[k] = C.novoTurno(ctx, p, k, e);
        } else { // alinha todos os dias ao mesmo horário
          const ws = []; for (let k = 0; k < 7; k++) if (livre(pi, k) && row[k].t === 'T') ws.push(k);
          if (ws.length < 2) continue;
          const e = row[ws[Math.floor(rnd() * ws.length)]].e;
          for (const k of ws) if (row[k].e !== e && p.cand[k].includes(e)) { mud.push([k, row[k]]); row[k] = C.novoTurno(ctx, p, k, e); }
          if (!mud.length) continue;
        }
        const ks = [...new Set(mud.map(m => m[0]))];
        const novoD = ks.map(k => C.avaliarDia(ctx, est, k).custo), novoP = C.avaliarPessoa(ctx, est, pi, false), novoF = C.custoFolgas(ctx, est, false);
        const delta = ks.reduce((s, k, j) => s + novoD[j] - diaC[k], 0) + novoP - pesC[pi] + novoF - folC;
        if (delta <= 0 || rnd() < Math.exp(-delta / T)) {
          ks.forEach((k, j) => diaC[k] = novoD[j]); pesC[pi] = novoP; folC = novoF; atual += delta;
          if (atual < melhor - 1e-9) { melhor = atual; melhorEst = est.map(r => r.map(x => ({ ...x }))); }
        } else { for (let j = mud.length - 1; j >= 0; j--) row[mud[j][0]] = mud[j][1]; }
      }
      if (it >= total && !polido) { polido = true; melhor = polir(melhorEst, melhor); }
      return { feito: it >= total, progresso: it / total, melhor };
    };
    // revisão final: tenta trocar cada folga por um dia de trabalho da mesma pessoa e fica com a troca se o custo total cair
    let polido = false;
    const polir = (E, c0) => {
      let atual = C.custoTotal(ctx, E), melhorou = true, voltas = 0;
      while (melhorou && voltas++ < 4) {
        melhorou = false;
        for (let pi = 0; pi < nP; pi++) {
          const p = P[pi], row = E[pi];
          for (let f = 0; f < 7; f++) {
            if (row[f].t !== 'F' || !p.cand[f].length || !livre(pi, f)) continue;
            for (let w = 0; w < 7; w++) {
              if (row[w].t !== 'T' || !livre(pi, w)) continue;
              const vf = row[f], vw = row[w], c = p.cand[f], e = c.includes(vw.e) ? vw.e : c.reduce((b, x) => Math.abs(x - vw.e) < Math.abs(b - vw.e) ? x : b, c[0]);
              row[w] = { t: 'F' }; row[f] = C.novoTurno(ctx, p, f, e);
              const novo = C.custoTotal(ctx, E);
              if (novo < atual - 1e-9) { atual = novo; melhorou = true; break; }
              row[w] = vw; row[f] = vf;
            }
          }
        }
      }
      return Math.min(atual, c0);
    };
    return { passo, melhorEstado: () => melhorEst, total };
  };

  /* ---------- relatório completo de uma escala ---------- */
  C.relatorio = (ctx, est) => {
    const dias = Array.from({ length: 7 }, (_, k) => C.avaliarDia(ctx, est, k, true));
    const alertas = [], fn = Object.fromEntries(ctx.funcoes.map(f => [f.id, f.nome]));
    for (const f of ctx.funcoes) {
      const precisa = ctx.dias.some(d => d.slots.some(s => s.f[f.id] && s.f[f.id].ind > 0));
      if (precisa && !ctx.qualif[f.id]) alertas.push({ nivel: 'bloqueio', tipo: 'competencia', msg: `Nenhum colaborador ativo da unidade tem a competência "${f.nome}", que tem cobertura mínima obrigatória configurada.` });
    }
    for (const d of dias) {
      const dia = ctx.dias[d.k];
      for (const nivel of ['dInd', 'dDes']) {
        const runs = {};
        d.slots.forEach((s, ix) => {
          for (const fid of Object.keys(s[nivel])) {
            if (!ctx.qualif[fid] || !s[nivel][fid]) { runs[fid] && fechar(fid); continue; }
            const r = runs[fid];
            if (r && r.fim === s.t && r.q === s[nivel][fid]) r.fim = s.t + C.SLOT; else { r && fechar(fid); runs[fid] = { ini: s.t, fim: s.t + C.SLOT, q: s[nivel][fid] }; }
          }
          for (const fid of Object.keys(runs)) if (runs[fid] && !(fid in s[nivel])) fechar(fid);
        });
        Object.keys(runs).forEach(fechar);
        function fechar(fid) {
          const r = runs[fid]; if (!r) return; runs[fid] = null;
          alertas.push({ nivel: nivel === 'dInd' ? 'bloqueio' : 'alerta', tipo: nivel === 'dInd' ? 'descoberto' : 'insuficiente', dia: d.k,
            msg: `${C.SEMANA[d.k]} ${C.fmtData(dia.data).slice(0, 5)}, ${C.hhmm(r.ini)}–${C.hhmm(r.fim)}: ${nivel === 'dInd' ? 'falta' : 'faltam'} ${r.q} em ${fn[fid] || fid} (${nivel === 'dInd' ? 'mínimo indispensável' : 'necessidade estimada pela demanda'}).` });
        }
      }
      const excesso = d.slots.filter(s => s.livres >= 2);
      if (excesso.length >= 4) alertas.push({ nivel: 'info', tipo: 'excesso', dia: d.k, msg: `${C.SEMANA[d.k]}: ${excesso.length / 2} h com 2 ou mais pessoas além da necessidade estimada — possível remanejamento.` });
      if (dia.feriado && est.some(r => r[d.k].t === 'T')) alertas.push({ nivel: 'alerta', tipo: 'feriado', dia: d.k, msg: `${C.SEMANA[d.k]} é feriado (${dia.feriado.nome}): trabalho em feriado depende de autorização em norma coletiva e da lei municipal; verifique compensação ou pagamento.` });
    }
    const fol = C.custoFolgas(ctx, est, true);
    for (const [nivel, msg] of fol.alertas) alertas.push({ nivel, tipo: 'folgas', msg });
    ctx.pessoas.forEach((p, pi) => {
      for (const [nivel, msg] of C.avaliarPessoa(ctx, est, pi, true).alertas) alertas.push({ nivel, tipo: 'regra', msg });
      if (!p.sexo && ctx.regras.aplicarRegraMulher) alertas.push({ nivel: 'info', tipo: 'cadastro', msg: `${p.nome}: sexo não informado — a regra de revezamento dominical das empregadas não pôde ser verificada.` });
      if (!p.hist.conhecido) alertas.push({ nivel: 'info', tipo: 'historico', msg: `${p.nome}: sem escala das semanas anteriores no sistema — domingos e dias seguidos foram verificados só dentro desta semana.` });
    });
    const r = ctx.regras, jors = [...new Set(ctx.pessoas.map(p => p.jor))];
    for (const j of jors) {
      const lim = r.cctAmpliaDiaria ? (+r.maxDiariaCCTMin || +r.maxDiariaMin) : +r.maxDiariaMin;
      if (lim && +j.diariaMin > lim) alertas.push({ nivel: 'bloqueio', tipo: 'legal', msg: `Jornada "${j.nome}": ${C.hhmm(j.diariaMin)} de trabalho por dia, acima do limite configurado de ${C.hhmm(lim)}. ${r.cctAmpliaDiaria ? '' : 'A EC 141/2026 limita a 8 h diárias; ampliar depende de convenção ou acordo coletivo (marque em Regras quando houver).'}` });
      if (r.tetoSemanalMin && (+j.diariaMin) * (+j.diasTrab) > +r.tetoSemanalMin) alertas.push({ nivel: 'bloqueio', tipo: 'legal', msg: `Jornada "${j.nome}": ${C.hhmm((+j.diariaMin) * (+j.diasTrab))} por semana, acima do teto configurado de ${C.hhmm(r.tetoSemanalMin)}.` });
    }
    const horas = est.reduce((s, row, pi) => s + row.reduce((a, x) => a + (x.t === 'T' ? C.minTrab(x, ctx.pessoas[pi].jor) : 0), 0), 0) / 60;
    const tot = k => dias.reduce((s, d) => s + d.slots.reduce((a, x) => a + Object.entries(x[k]).reduce((b, [f, v]) => b + (ctx.qualif[f] ? v : 0), 0), 0), 0) / 2;
    return { dias, alertas, folgas: fol, resumo: { horasPlanejadas: horas, faltaIndH: tot('dInd'), faltaDesH: tot('dDes'),
      excessoH: dias.reduce((s, d) => s + d.slots.reduce((a, x) => a + x.livres, 0), 0) / 2,
      bloqueios: alertas.filter(a => a.nivel === 'bloqueio').length, custo: C.custoTotal(ctx, est) } };
  };

  /* ---------- viabilidade do quadro ---------- */
  C.viabilidade = (ctx) => {
    let ind = 0, des = 0;
    for (const d of ctx.dias) for (const s of d.slots) {
      let si = 0, sd = 0; for (const [f, v] of Object.entries(s.f)) { if (!ctx.qualif[f]) continue; si += v.ind; sd += v.des; }
      ind += si / 2; des += sd / 2;
    }
    const disp = ctx.pessoas.reduce((s, p) => s + p.alvo * (+p.jor.diariaMin || 0) / 60, 0);
    return { horasIndispensaveis: ind, horasDesejaveis: des, horasDisponiveis: disp };
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = C; else root.Core = C;
})(typeof window !== 'undefined' ? window : globalThis);
