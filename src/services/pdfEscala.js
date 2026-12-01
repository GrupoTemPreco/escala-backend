import PDFDocument from 'pdfkit';
import { supabase } from '../db.js';

const PAGE_W = 842;
const PAGE_H = 595;
const MARGIN = 18;
const NAME_COL_W = 118;
const TITLE_H = 22;
const HEADER_ROW_H = 13;
const GROUP_H = 14;
const ROW_H = 12;
const FOOTER_H = 28;
const COLOR_GREEN = '#B7DFA0';
const COLOR_HOLIDAY = '#E0E0E0';
const COLOR_GROUP = '#D0D0D0';
const COLOR_BORDER = '#333333';
const COLOR_RED = '#C62828';
const COLOR_BLUE = '#1565C0';
const COLOR_BLACK = '#111111';

const DOW_LABELS = ['DOM', 'SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SAB'];

const CARGO_ORDER = [
  'balconista',
  'folguista',
  'operador',
  'auxiliar',
  'caixa',
  'estagiário',
  'estagiario',
  'farmacêutico',
  'farmaceutico',
  'gerente',
];

export class PdfEscalaErro extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function slugifyNome(nome) {
  return String(nome ?? 'loja')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 60) || 'loja';
}

function diasNoMes(mes, ano) {
  return new Date(Number(ano), Number(mes), 0).getDate();
}

function intervaloMes(mes, ano) {
  const inicio = `${ano}-${String(mes).padStart(2, '0')}-01`;
  const fim = new Date(Number(ano), Number(mes), 0).toISOString().slice(0, 10);
  return { inicio, fim };
}

function cargoRank(cargo) {
  const key = String(cargo ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  const idx = CARGO_ORDER.findIndex((c) => c.replace(/[^\w]/g, '') === key.replace(/[^\w]/g, ''));
  return idx === -1 ? 1000 : idx;
}

function agruparPorCargo(funcionarios) {
  const map = new Map();
  for (const f of funcionarios) {
    const cargo = (f.cargo || 'Sem cargo').trim() || 'Sem cargo';
    if (!map.has(cargo)) map.set(cargo, []);
    map.get(cargo).push(f);
  }
  for (const list of map.values()) {
    list.sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR'));
  }
  return [...map.entries()].sort((a, b) => {
    const ra = cargoRank(a[0]);
    const rb = cargoRank(b[0]);
    if (ra !== rb) return ra - rb;
    return a[0].localeCompare(b[0], 'pt-BR');
  });
}

function textoCelula(escala) {
  if (!escala) return { text: '', color: COLOR_BLACK };
  switch (escala.tipo) {
    case 'trabalho':
      return { text: escala.horario ? String(escala.horario) : '', color: COLOR_BLACK };
    case 'folga':
    case 'falta':
      return { text: 'X', color: COLOR_RED };
    case 'ferias':
      return { text: 'V', color: COLOR_BLACK };
    case 'compensatoria':
      return { text: 'FC', color: COLOR_BLACK };
    case 'atestado':
      return { text: 'A', color: COLOR_BLUE };
    default:
      return { text: '', color: COLOR_BLACK };
  }
}

async function carregarDados({ lojaId, mes, ano }) {
  const { inicio, fim } = intervaloMes(mes, ano);

  const [lojaRes, funcsRes, escalasRes, feriadosRes] = await Promise.all([
    supabase.from('lojas').select('*').eq('id', lojaId).single(),
    supabase
      .from('funcionarios')
      .select('id, nome, cargo, turno_principal, horario_padrao, folga_fixa_semana, status')
      .eq('loja_id', lojaId)
      .eq('status', 'ativo')
      .order('nome'),
    supabase
      .from('escalas')
      .select('id, funcionario_id, data, tipo, horario, origem')
      .eq('loja_id', lojaId)
      .gte('data', inicio)
      .lte('data', fim),
    supabase
      .from('feriados')
      .select('id, data, nome, configuracoes:feriados_configuracao_loja(*)')
      .gte('data', inicio)
      .lte('data', fim),
  ]);

  if (lojaRes.error || !lojaRes.data) {
    throw new PdfEscalaErro('Loja não encontrada', 404);
  }
  if (funcsRes.error) throw new PdfEscalaErro(funcsRes.error.message, 500);
  if (escalasRes.error) throw new PdfEscalaErro(escalasRes.error.message, 500);
  if (feriadosRes.error) throw new PdfEscalaErro(feriadosRes.error.message, 500);

  const escalas = escalasRes.data ?? [];
  if (escalas.length === 0) {
    throw new PdfEscalaErro('Nenhuma escala encontrada para o período', 404);
  }

  const feriadosFecha = new Set();
  for (const f of feriadosRes.data ?? []) {
    const dia = Number(String(f.data).slice(8, 10));
    const cfg = (f.configuracoes ?? []).find((c) => String(c.loja_id) === String(lojaId));
    if (cfg?.loja_fecha === true) feriadosFecha.add(dia);
  }

  return {
    loja: lojaRes.data,
    funcionarios: funcsRes.data ?? [],
    escalas,
    feriadosFecha,
    totalDias: diasNoMes(mes, ano),
    mes: Number(mes),
    ano: Number(ano),
  };
}

function buildEscalasMap(escalas) {
  const map = new Map();
  for (const e of escalas) {
    const dia = Number(String(e.data).slice(8, 10));
    const key = `${e.funcionario_id}|${dia}`;
    map.set(key, e);
  }
  return map;
}

function drawCenteredText(doc, text, x, y, w, h, opts = {}) {
  const fontSize = opts.fontSize ?? 7;
  doc.font(opts.font ?? 'Helvetica').fontSize(fontSize).fillColor(opts.color ?? COLOR_BLACK);
  const tw = doc.widthOfString(text);
  const th = doc.currentLineHeight();
  const tx = x + Math.max(0, (w - tw) / 2);
  const ty = y + Math.max(0, (h - th) / 2);
  doc.text(text, tx, ty, { lineBreak: false, width: w + 2 });
}

function drawTitleBar(doc, lojaNome, y, contentW) {
  doc.rect(MARGIN, y, contentW, TITLE_H).fill(COLOR_GREEN);
  doc.rect(MARGIN, y, contentW, TITLE_H).stroke(COLOR_BORDER);
  drawCenteredText(doc, String(lojaNome).toUpperCase(), MARGIN, y, contentW, TITLE_H, {
    font: 'Helvetica-Bold',
    fontSize: 11,
    color: COLOR_BLACK,
  });
  return y + TITLE_H;
}

function drawContinuationBar(doc, lojaNome, y, contentW) {
  doc.rect(MARGIN, y, contentW, 14).fill('#F0F0F0');
  doc.rect(MARGIN, y, contentW, 14).stroke(COLOR_BORDER);
  drawCenteredText(doc, `continuação — ${String(lojaNome).toUpperCase()}`, MARGIN, y, contentW, 14, {
    font: 'Helvetica',
    fontSize: 8,
  });
  return y + 14;
}

function drawColumnHeaders(doc, y, dayColW, totalDias, feriadosFecha, mes, ano) {
  const gridX = MARGIN + NAME_COL_W;
  const gridW = totalDias * dayColW;

  // label corner
  doc.rect(MARGIN, y, NAME_COL_W, HEADER_ROW_H * 2).fill('#F5F5F5');
  doc.rect(MARGIN, y, NAME_COL_W, HEADER_ROW_H * 2).stroke(COLOR_BORDER);
  drawCenteredText(doc, 'CARGO/NOME', MARGIN, y, NAME_COL_W, HEADER_ROW_H * 2, {
    font: 'Helvetica-Bold',
    fontSize: 6,
  });

  // day numbers
  for (let d = 1; d <= totalDias; d++) {
    const x = gridX + (d - 1) * dayColW;
    const date = new Date(ano, mes - 1, d);
    const isSunday = date.getDay() === 0;
    const isHoliday = feriadosFecha.has(d);
    const bg = isSunday ? COLOR_GREEN : isHoliday ? COLOR_HOLIDAY : '#F5F5F5';
    doc.rect(x, y, dayColW, HEADER_ROW_H).fill(bg);
    doc.rect(x, y, dayColW, HEADER_ROW_H).stroke(COLOR_BORDER);
    drawCenteredText(doc, String(d), x, y, dayColW, HEADER_ROW_H, {
      font: 'Helvetica-Bold',
      fontSize: 6,
    });
  }

  // weekday labels
  const y2 = y + HEADER_ROW_H;
  for (let d = 1; d <= totalDias; d++) {
    const x = gridX + (d - 1) * dayColW;
    const date = new Date(ano, mes - 1, d);
    const isSunday = date.getDay() === 0;
    const isHoliday = feriadosFecha.has(d);
    const bg = isSunday ? COLOR_GREEN : isHoliday ? COLOR_HOLIDAY : '#F5F5F5';
    doc.rect(x, y2, dayColW, HEADER_ROW_H).fill(bg);
    doc.rect(x, y2, dayColW, HEADER_ROW_H).stroke(COLOR_BORDER);
    drawCenteredText(doc, DOW_LABELS[date.getDay()], x, y2, dayColW, HEADER_ROW_H, {
      font: 'Helvetica-Bold',
      fontSize: 5.5,
    });
  }

  return y + HEADER_ROW_H * 2;
}

function drawGroupHeader(doc, cargo, y, contentW) {
  doc.rect(MARGIN, y, contentW, GROUP_H).fill(COLOR_GROUP);
  doc.rect(MARGIN, y, contentW, GROUP_H).stroke(COLOR_BORDER);
  doc.font('Helvetica-Bold').fontSize(8).fillColor(COLOR_BLACK);
  doc.text(String(cargo).toUpperCase(), MARGIN + 4, y + 3, { lineBreak: false });
  return y + GROUP_H;
}

function drawEmployeeRow(doc, func, y, dayColW, totalDias, feriadosFecha, mes, ano, escalasMap) {
  const gridX = MARGIN + NAME_COL_W;

  doc.rect(MARGIN, y, NAME_COL_W, ROW_H).fill('#FFFFFF');
  doc.rect(MARGIN, y, NAME_COL_W, ROW_H).stroke(COLOR_BORDER);
  doc.font('Helvetica-Bold').fontSize(7).fillColor(COLOR_BLACK);
  const nome = String(func.nome ?? '').toUpperCase();
  doc.text(nome, MARGIN + 3, y + 2.5, {
    width: NAME_COL_W - 6,
    height: ROW_H - 2,
    ellipsis: true,
    lineBreak: false,
  });

  for (let d = 1; d <= totalDias; d++) {
    const x = gridX + (d - 1) * dayColW;
    const date = new Date(ano, mes - 1, d);
    const isSunday = date.getDay() === 0;
    const isHoliday = feriadosFecha.has(d);
    const bg = isSunday ? COLOR_GREEN : isHoliday ? COLOR_HOLIDAY : '#FFFFFF';
    doc.rect(x, y, dayColW, ROW_H).fill(bg);
    doc.rect(x, y, dayColW, ROW_H).stroke(COLOR_BORDER);

    const escala = escalasMap.get(`${func.id}|${d}`);
    const cell = textoCelula(escala);
    if (cell.text) {
      drawCenteredText(doc, cell.text, x, y, dayColW, ROW_H, {
        font: 'Helvetica-Bold',
        fontSize: cell.text.length > 2 ? 6 : 7,
        color: cell.color,
      });
    }
  }

  return y + ROW_H;
}

function drawFooter(doc, pageIndex, pageCount, geradoEm) {
  const y = PAGE_H - MARGIN - 12;
  doc.font('Helvetica').fontSize(7).fillColor('#555555');
  doc.text(`Gerado em ${geradoEm}`, MARGIN, y, { lineBreak: false });
  const right = `Página ${pageIndex} de ${pageCount}`;
  const tw = doc.widthOfString(right);
  doc.text(right, PAGE_W - MARGIN - tw, y, { lineBreak: false });
}

function drawLegend(doc, y, contentW) {
  doc.font('Helvetica').fontSize(6.5).fillColor('#444444');
  const line1 = 'X = folga/falta   V = férias   FC = compensatória   A = atestado';
  const line2 = 'Verde = domingo   Cinza = feriado (loja fecha)';
  doc.text(line1, MARGIN, y, { width: contentW, lineBreak: false });
  doc.text(line2, MARGIN, y + 9, { width: contentW, lineBreak: false });
}

function groupHeight(nFuncs) {
  return GROUP_H + nFuncs * ROW_H;
}

/**
 * @returns {Promise<{ buffer: Buffer, filename: string }>}
 */
export async function gerarPdfEscala({ lojaId, mes, ano }) {
  if (!lojaId || !mes || !ano) {
    throw new PdfEscalaErro('loja_id, mes e ano são obrigatórios', 400);
  }

  const dados = await carregarDados({ lojaId, mes: Number(mes), ano: Number(ano) });
  const { loja, funcionarios, escalas, feriadosFecha, totalDias } = dados;
  const escalasMap = buildEscalasMap(escalas);
  const grupos = agruparPorCargo(funcionarios);

  const contentW = PAGE_W - MARGIN * 2;
  const dayAreaW = contentW - NAME_COL_W;
  const dayColW = dayAreaW / totalDias;

  const geradoEm = new Date().toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const doc = new PDFDocument({
    size: 'A4',
    layout: 'landscape',
    margin: 0,
    bufferPages: true,
    autoFirstPage: true,
  });

  const chunks = [];
  doc.on('data', (c) => chunks.push(c));

  const bottomLimit = PAGE_H - MARGIN - FOOTER_H;

  let y = MARGIN;
  let isFirstPage = true;

  const startPageBody = () => {
    if (isFirstPage) {
      y = drawTitleBar(doc, loja.nome, MARGIN, contentW);
      isFirstPage = false;
    } else {
      doc.addPage();
      y = drawContinuationBar(doc, loja.nome, MARGIN, contentW);
    }
    y = drawColumnHeaders(doc, y, dayColW, totalDias, feriadosFecha, Number(mes), Number(ano));
  };

  startPageBody();

  for (const [cargo, funcs] of grupos) {
    if (funcs.length === 0) continue;

    const needed = groupHeight(funcs.length);
    if (y + GROUP_H > bottomLimit) {
      startPageBody();
    }

    // If whole group fits, draw together; else split rows
    if (y + needed <= bottomLimit) {
      y = drawGroupHeader(doc, cargo, y, contentW);
      for (const f of funcs) {
        y = drawEmployeeRow(doc, f, y, dayColW, totalDias, feriadosFecha, Number(mes), Number(ano), escalasMap);
      }
    } else {
      y = drawGroupHeader(doc, cargo, y, contentW);
      for (const f of funcs) {
        if (y + ROW_H > bottomLimit) {
          startPageBody();
          y = drawGroupHeader(doc, cargo, y, contentW);
        }
        y = drawEmployeeRow(doc, f, y, dayColW, totalDias, feriadosFecha, Number(mes), Number(ano), escalasMap);
      }
    }
  }

  // Legend on last page if space; otherwise new page with legend only under headers
  if (y + 22 > bottomLimit) {
    startPageBody();
  }
  drawLegend(doc, Math.min(y + 6, bottomLimit - 20), contentW);

  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    drawFooter(doc, i + 1, range.count, geradoEm);
  }

  doc.end();

  const buffer = await new Promise((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const filename = `escala_${slugifyNome(loja.nome)}_${String(mes).padStart(2, '0')}_${ano}.pdf`;
  return { buffer, filename };
}
