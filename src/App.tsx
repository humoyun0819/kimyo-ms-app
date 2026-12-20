/**
 * KimyoTest v2 — Kimyo test bazasi, DTM va Milliy Sertifikat imtihonlariga tayyorgarlik.
 * Hammasi bitta faylda: ChemText renderer, 4 ta savol formati, aqlli matn yuklash,
 * o'xshash savol tuzish (AI / parametrik), Supabase + localStorage ma'lumotlar qatlami va butun UI.
 *
 * Paketlar: npm i @supabase/supabase-js xlsx lucide-react
 * .env:     VITE_SUPABASE_URL=...   VITE_SUPABASE_ANON_KEY=...   (bo'sh bo'lsa — localStorage rejimi)
 */
import React, { useState, useEffect, useMemo, useRef, useCallback, useContext, createContext } from 'react';
import { createClient } from '@supabase/supabase-js';
import * as XLSX from 'xlsx';
import { blobToBase64, extractDocx, extractPdfText, unzipEntries, uploadLargeFileToGemini } from './GeminiChat';
import {
  FlaskConical, Atom, Timer, Upload, Download, Search, Pencil, Trash2, Moon, Sun, GraduationCap, ShieldCheck,
  ChevronLeft, ChevronRight, CheckCircle2, XCircle, Database, Plus, Filter, X, Flag, Lightbulb, RotateCcw, Save,
  FileSpreadsheet, Clock, BookOpen, Trophy, Lock, LogOut, Cloud, HardDrive, Loader2, Image as ImageIcon,
  Wand2, Sparkles, Settings, Award, ClipboardPaste, Eye, Table2, Copy,
} from 'lucide-react';

/* =====================================================================
 * 1. KIMYOVIY MATN FORMATLAGICH (oddiy matn → Unicode)
 * ===================================================================== */
const SUB_MAP = {
  0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉', '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎',
  a: 'ₐ', e: 'ₑ', h: 'ₕ', i: 'ᵢ', j: 'ⱼ', k: 'ₖ', l: 'ₗ', m: 'ₘ', n: 'ₙ', o: 'ₒ', p: 'ₚ', r: 'ᵣ', s: 'ₛ', t: 'ₜ', u: 'ᵤ', v: 'ᵥ', x: 'ₓ',
};
const SUP_MAP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '+': '⁺', '-': '⁻', '−': '⁻' };
const toSub = (s) => s.replace(/\d/g, (d) => SUB_MAP[d]);
const toSup = (s) => [...s].map((c) => SUP_MAP[c] ?? c).join('');
const EL = '[A-Z][a-z]?';
const GROUP = `\\((?:${EL}\\d*)+\\)\\d*`;
const UNIT = `(?:${EL}\\d*|${GROUP}|\\[(?:${EL}\\d*|${GROUP})+\\]\\d*)`;
const LETTER_CLS = 'A-Za-z0-9\\u00C0-\\u024F';
const FORMULA_RE = new RegExp(`(?<![${LETTER_CLS}])(\\d*)(${UNIT}+)([+\\-−]?)(?=$|[^${LETTER_CLS}])`, 'g');
const SINGLE_EL = /^([A-Z][a-z]?)(\d*)$/;

/**
 * H2SO4 → H₂SO₄ · Fe3+ → Fe³⁺ · SO4^2- → SO₄²⁻ · MnO4- → MnO₄⁻ · ^57Fe → ⁵⁷Fe · N_A → Nₐ · K_M → Kₘ
 * 1s2 2s2 2p6 → 1s² 2s² 2p⁶ · sp3 → sp³ · MgSO4*7H2O → MgSO₄·7H₂O · -> → → · <=> → ⇄
 */
export function formatChemistry(text) {
  if (text == null) return '';
  let s = String(text);
  s = s.replace(/<=>|<->|⇌/g, '⇄').replace(/-->|->/g, '→');
  // Kristallogidratlar: MgSO4*7H2O, CuSO4.5H2O
  s = s.replace(/([A-Za-z0-9)\]])\s*[*×]\s*(\d*(?:[A-Z]|\())/g, '$1·$2');
  s = s.replace(/([A-Z][a-z]?\d*|\))\.(\d+H2O)/g, '$1·$2');
  // Daraja: ^57Fe, SO4^2-, 10^23, Mn^+7, ^{14}C
  s = s.replace(/\^\{?([+\-−]?\d+[+\-−]?|[+\-−])\}?/g, (_, g) => toSup(g));
  // Pastki indeks harflar bilan: N_A → Nₐ, K_M → Kₘ, C_{m}
  s = s.replace(/(?<=\S)_(?:\{([^}]{1,10})\}|([A-Za-z0-9]{1,3}))/g, (m, a, b) => {
    const t = (a ?? b).toLowerCase();
    return [...t].every((c) => SUB_MAP[c]) ? [...t].map((c) => SUB_MAP[c]).join('') : m;
  });
  // Orbitallar: 1s2 2s2 2p6 3d10, sp3, sp3d2
  s = s.replace(/(?<![A-Za-z0-9])([1-7])([spdf])(1[0-4]|[1-9])(?![0-9A-Za-z])/g, (_, n, l, c) => n + l + toSup(c));
  s = s.replace(/(?<![A-Za-z])sp([23])(d([12])?)?(?![0-9A-Za-z])/g, (_, a, d, n) => 'sp' + toSup(a) + (d ? 'd' + (n ? toSup(n) : '') : ''));
  // Elektron: 2e-
  s = s.replace(/(^|[\s(+\d])e-(?=$|[\s,.;:)→])/g, '$1e⁻');
  // Formulalar va ion zaryadlari
  s = s.replace(FORMULA_RE, (m, coef, formula, sign) => {
    if (sign) {
      const one = formula.match(SINGLE_EL);
      if (one) return coef + one[1] + toSup(one[2] + sign);
      return coef + toSub(formula) + toSup(sign);
    }
    return coef + toSub(formula);
  });
  return s;
}

const RING_NAMES = { benzene: 'Benzol', cyclopropane: 'Siklopropan', cyclobutane: 'Siklobutan', cyclohexane: 'Siklogeksan', phenol: 'Fenol' };

/** Bir qatorli matn (jadval kataklari, ro'yxatlar) uchun */
export function plainChem(text) {
  return formatChemistry(String(text ?? '')
    .replace(/\[ring:([a-z]+)\]/g, (_, n) => `⌬${RING_NAMES[n] ? ' ' + RING_NAMES[n] : ''}`)
    .replace(/(<=>|<->|->)\[[^\]\n]{1,40}\]/g, (_, a) => a)
    .replace(/^\s*\|.*$/gm, ' ')
    .replace(/\s*\n\s*/g, ' '));
}

/* =====================================================================
 * 2. ChemText — halqalar, shartli strelkalar va Markdown jadvallar bilan renderer
 * ===================================================================== */
const hexPts = (cx, cy, r) => Array.from({ length: 6 }, (_, k) => { const a = (Math.PI / 180) * (60 * k - 90); return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });
const pts = (arr) => arr.map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' ');

export function Ring({ name, className }) {
  const common = { fill: 'none', stroke: 'currentColor', strokeWidth: 2.6, strokeLinejoin: 'round' };
  let body, vb = '0 0 60 60';
  if (name === 'benzene' || name === 'phenol') {
    const cy = name === 'phenol' ? 46 : 30;
    const h = hexPts(30, cy, 22);
    body = (<>
      <polygon points={pts(h)} {...common} />
      <circle cx="30" cy={cy} r="12" {...common} strokeWidth="2" />
      {name === 'phenol' && <><line x1="30" y1={cy - 22} x2="30" y2={cy - 33} {...common} /><text x="30" y="9" textAnchor="middle" fontSize="11" fontWeight="700" fill="currentColor">OH</text></>}
    </>);
    if (name === 'phenol') vb = '0 0 60 72';
  } else if (name === 'cyclohexane') body = <polygon points={pts(hexPts(30, 30, 22))} {...common} />;
  else if (name === 'cyclopropane') body = <polygon points="30,8 53,48 7,48" {...common} />;
  else if (name === 'cyclobutane') body = <rect x="12" y="12" width="36" height="36" {...common} />;
  else return <span className="text-rose-600">[ring:{name}]</span>;
  return (
    <svg viewBox={vb} role="img" aria-label={RING_NAMES[name]} className={cx('inline-block align-middle mx-1', name === 'phenol' ? 'h-[3.4em]' : 'h-[2.6em]', className)}>
      <title>{RING_NAMES[name]}</title>{body}
    </svg>
  );
}

function CondArrow({ sym, cond }) {
  const back = sym === '<=>' || sym === '<->' || sym === '⇄';
  const line = (dir) => (
    <span className="relative block h-[2px] bg-current my-[3px] mx-1">
      <span className={cx('absolute -top-[4px] border-y-[5px] border-y-transparent', dir > 0 ? '-right-1 border-l-[7px] border-l-current' : '-left-1 border-r-[7px] border-r-current')} />
    </span>
  );
  return (
    <span className="inline-flex flex-col items-stretch align-middle mx-1 leading-none min-w-[2.6em]">
      <span className="text-[0.72em] px-1 text-center whitespace-nowrap">{formatChemistry(cond)}</span>
      {line(1)}{back && line(-1)}
    </span>
  );
}

const INLINE_SPLIT = /(\[ring:[a-z]+\]|(?:<=>|<->|->|⇄|→)\[[^\]\n]{1,40}\])/;
function ChemInline({ text }) {
  return String(text).split(INLINE_SPLIT).map((part, i) => {
    if (i % 2 === 0) return part ? <React.Fragment key={i}>{formatChemistry(part)}</React.Fragment> : null;
    const ring = part.match(/^\[ring:([a-z]+)\]$/);
    if (ring) return <Ring key={i} name={ring[1]} />;
    const m = part.match(/^(<=>|<->|->|⇄|→)\[(.+)\]$/);
    return <CondArrow key={i} sym={m[1]} cond={m[2]} />;
  });
}

function parseBlocks(text) {
  const lines = String(text ?? '').replace(/\r/g, '').split('\n');
  const blocks = [];
  for (const line of lines) {
    const isRow = /^\s*\|.*\|\s*$/.test(line);
    const last = blocks[blocks.length - 1];
    if (isRow) {
      if (last?.type === 'table') last.lines.push(line); else blocks.push({ type: 'table', lines: [line] });
    } else if (last?.type === 'text') last.lines.push(line);
    else blocks.push({ type: 'text', lines: [line] });
  }
  return blocks.map((b) => {
    if (b.type === 'text') return { type: 'text', text: b.lines.join('\n') };
    const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
    const sep = (l) => /^\s*\|?\s*:?-{2,}/.test(l);
    const hasHead = b.lines.length > 1 && sep(b.lines[1]);
    const rows = b.lines.filter((l) => !sep(l)).map(cells);
    return { type: 'table', head: hasHead ? rows[0] : null, rows: hasHead ? rows.slice(1) : rows };
  });
}

/** Savol, variant, izoh — hammasi shu orqali chiqariladi */
export function ChemText({ text, className }) {
  const blocks = useMemo(() => parseBlocks(text), [text]);
  if (!blocks.some((b) => b.type === 'table')) return <span className={cx('whitespace-pre-wrap', className)}><ChemInline text={text ?? ''} /></span>;
  return (
    <div className={className}>
      {blocks.map((b, i) => b.type === 'text'
        ? (b.text.trim() ? <div key={i} className="whitespace-pre-wrap"><ChemInline text={b.text.replace(/^\n+|\n+$/g, '')} /></div> : null)
        : (
          <div key={i} className="overflow-x-auto my-2">
            <table className="border-collapse text-[0.92em] font-normal">
              {b.head && <thead><tr>{b.head.map((c, k) => <th key={k} className="border border-slate-300 dark:border-slate-600 bg-slate-100 dark:bg-slate-800 px-3 py-1.5 text-left font-semibold"><ChemInline text={c} /></th>)}</tr></thead>}
              <tbody>{b.rows.map((r, k) => <tr key={k}>{r.map((c, j) => <td key={j} className="border border-slate-300 dark:border-slate-600 px-3 py-1.5"><ChemInline text={c} /></td>)}</tr>)}</tbody>
            </table>
          </div>
        ))}
    </div>
  );
}

/* =====================================================================
 * 3. KONSTANTALAR, FORMATLAR, NAMUNAVIY SAVOLLAR
 * ===================================================================== */
const SECTIONS = [
  'Umumiy kimyo',
  'Anorganik kimyo',
  'Organik kimyo',
  'Kimyoviy masalalar',
  'Kimyo kitoblaridan testlar',
  'Cho‘kmalar va tuzlar rangi',
  'Moddalar nomi',
];
const TOPICS = {
  'Umumiy kimyo': ['Atom tuzilishi', 'Davriy qonun', 'Kimyoviy bog‘lanish', 'Oksidlanish-qaytarilish', 'Kimyoviy kinetika va muvozanat', 'Eritmalar', 'Elektroliz'],
  'Anorganik kimyo': ['Metallar', 'Metallmaslar', 'Kislota va asoslar', 'Tuzlar', 'Kompleks birikmalar'],
  'Organik kimyo': ['Uglevodorodlar', 'Aromatik birikmalar', 'Spirtlar va fenollar', 'Aldegid va ketonlar', 'Karbon kislotalar', 'Uglevodlar', 'Oqsillar va aminlar'],
  'Kimyoviy masalalar': ['Mol va massa', 'Gaz qonunlari', 'Eritma konsentratsiyasi', 'Tenglama bo‘yicha hisoblash'],
  'Kimyo kitoblaridan testlar': ['7-sinf darslik', '8-sinf darslik', '9-sinf darslik', '10-sinf darslik', '11-sinf darslik', 'To‘plam va qo‘llanmalar'],
  'Cho‘kmalar va tuzlar rangi': ['Cho‘kmalar rangi', 'Tuzlar va oksidlar rangi', 'Eritmalar rangi', 'Sifat reaksiyalari', 'Indikatorlar'],
  'Moddalar nomi': ['Trivial nomlar (anorganik)', 'Trivial nomlar (organik)', 'IUPAC nomenklatura', 'Formulalar va nomlar'],
};
const SPECIAL_TABS = {
  kitob: {
    bolim: SECTIONS[4],
    label: 'Kitob testlari',
    title: 'Kimyo kitoblaridan testlar',
    desc: 'Maktab darsliklari (7–11-sinf) hamda mashhur kimyo to‘plam va qo‘llanmalaridan saralangan test savollari.',
  },
  chokma: {
    bolim: SECTIONS[5],
    label: 'Cho‘kmalar va ranglar',
    title: 'Cho‘kmalar va tuzlar rangi',
    desc: 'Cho‘kmalar, tuzlar, oksidlar, eritmalar rangi va sifat reaksiyalarini mustahkamlash uchun maxsus mashq bo‘limi.',
  },
  nomlar: {
    bolim: SECTIONS[6],
    label: 'Moddalar nomi',
    title: 'Moddalar nomi',
    desc: 'Anorganik va organik moddalarning trivial nomlari, IUPAC nomenklaturasi hamda formulalarni yodlash uchun testlar.',
  },
};
const TYPES = ['Nazariy savol', 'Reaksiya tenglamasi', 'Hisoblash masalasi'];
const LEVELS = ['Oson', 'O‘rta', 'DTM / Murakkab'];
const FORMATS = ['yopiq', 'moslashtirish', 'ochiq', 'yozma'];
const FORMAT_LABEL = { yopiq: 'Yopiq test (A–D)', moslashtirish: 'Moslashtirish (A–F)', ochiq: 'Ochiq javobli', yozma: 'Yozma ish' };
const FORMAT_SHORT = { yopiq: 'Yopiq', moslashtirish: 'Moslashtirish', ochiq: 'Ochiq', yozma: 'Yozma' };
const FORMAT_COLOR = {
  yopiq: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  moslashtirish: 'bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-300',
  ochiq: 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300',
  yozma: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
};
const L4 = ['A', 'B', 'C', 'D'];
const L6 = ['A', 'B', 'C', 'D', 'E', 'F'];
const COLUMNS = ['savol', 'savol_formati', 'rasm_url', 'variant_a', 'variant_b', 'variant_c', 'variant_d', 'variant_e', 'variant_f', 'togri_javob', 'bolim', 'mavzu', 'turi', 'qiyinlik', 'izoh', 'is_national_certificate'];

const LOCAL_ADMIN_PIN = '1234';
const BATCH_SIZE = 500;
const PRACTICE_LIMIT = 100;
const PER_PAGE = 20;
const MS_PLAN = { yopiq: 32, moslashtirish: 3, ochiq: 5, yozma: 3, part1Min: 100, part2Min: 80 };
const DTM_PLAN = { count: 30, minutes: 60 };

let seq = 0;
const newId = () => 'q' + Date.now().toString(36) + (seq++).toString(36) + Math.random().toString(36).slice(2, 6);
const cx = (...c) => c.filter(Boolean).join(' ');

const BLANK_Q = { savol: '', format: 'yopiq', rasm: '', a: '', b: '', c: '', d: '', e: '', f: '', togri: 'A', bolim: SECTIONS[0], mavzu: TOPICS[SECTIONS[0]][0], turi: TYPES[0], qiyinlik: LEVELS[0], izoh: '', ms: false };

const POS = { s1: 0, s2: 2, s3: 1, s4: 3, s5: 1, s6: 2, s7: 0, s8: 3, s9: 1, s10: 2 };
const yq = (id, savol, opts, bolim, mavzu, turi, qiyinlik, izoh, ms = false) => {
  const o = [...opts], t = POS[id] ?? 0;
  [o[0], o[t]] = [o[t], o[0]];
  return { ...BLANK_Q, id, savol, format: 'yopiq', a: o[0], b: o[1], c: o[2], d: o[3], togri: L4[t], bolim, mavzu, turi, qiyinlik, izoh, ms };
};
const SAMPLE = [
  yq('s1', 'Fe3+ ionidagi elektronlar soni nechta?', ['23', '26', '29', '24'], 'Umumiy kimyo', 'Atom tuzilishi', 'Nazariy savol', 'Oson',
    'Temirning tartib raqami 26, ya’ni neytral Fe atomida 26 ta elektron bor. Fe3+ ioni hosil bo‘lganda atom 3 ta elektron beradi (avval 4s, so‘ng 3d pog‘onachadan): 26 − 3 = 23. Elektron konfiguratsiyasi: [Ar]3d5.', true),
  yq('s2', 'KMnO4 + HCl -> KCl + MnCl2 + Cl2 + H2O reaksiyasi tenglashtirilganda barcha koeffitsientlar yig‘indisi nechaga teng?', ['35', '33', '29', '37'], 'Umumiy kimyo', 'Oksidlanish-qaytarilish', 'Reaksiya tenglamasi', 'DTM / Murakkab',
    'Elektron balans: Mn^+7 + 5e- -> Mn^+2 (oksidlovchi, ×2); 2Cl- − 2e- -> Cl2 (qaytaruvchi, ×5). Tenglama: 2KMnO4 + 16HCl -> 2KCl + 2MnCl2 + 5Cl2 + 8H2O. HCl ning 10 ta molekulasi qaytaruvchi, 6 tasi esa tuz hosil qilishga (muhit) sarflanadi. Yig‘indi: 2 + 16 + 2 + 2 + 5 + 8 = 35.', true),
  yq('s3', 'Quyidagi zarrachalardan qaysi biri faqat oksidlovchilik xossasini namoyon qiladi?', ['MnO4-', 'Fe2+', 'SO3^2-', 'NO2-'], 'Umumiy kimyo', 'Oksidlanish-qaytarilish', 'Nazariy savol', 'O‘rta',
    'Element o‘zining eng yuqori oksidlanish darajasida bo‘lsa, u faqat elektron qabul qila oladi, ya’ni faqat oksidlovchi bo‘ladi. MnO4- da marganes +7 (eng yuqori) holatda. Fe2+ (+2), SO3^2- dagi oltingugurt (+4) va NO2- dagi azot (+3) oraliq holatda — ular ham oksidlovchi, ham qaytaruvchi bo‘la oladi.'),
  yq('s4', 'Ca3(PO4)2 tarkibidagi fosforning massa ulushini (%) aniqlang.', ['20,0', '41,3', '38,7', '10,0'], 'Anorganik kimyo', 'Tuzlar', 'Hisoblash masalasi', 'O‘rta',
    'M(Ca3(PO4)2) = 3·40 + 2·31 + 8·16 = 310 g/mol. Fosforning massasi: 2·31 = 62 g. ω(P) = 62 / 310 · 100% = 20,0%. (41,3% — kislorodning, 38,7% — kalsiyning ulushi.)'),
  yq('s5', 'Normal sharoitda 11,2 l karbonat angidrid (CO2) gazining massasini (g) hisoblang.', ['22', '44', '11', '33'], 'Kimyoviy masalalar', 'Gaz qonunlari', 'Hisoblash masalasi', 'Oson',
    'Normal sharoitda istalgan gazning molyar hajmi V_m = 22,4 l/mol. n(CO2) = 11,2 / 22,4 = 0,5 mol. M(CO2) = 12 + 2·16 = 44 g/mol. m = n·M = 0,5·44 = 22 g.', true),
  yq('s6', '13 g rux mo‘l miqdordagi xlorid kislota bilan to‘liq reaksiyaga kirishdi. Ajralgan vodorod hajmini (l, n.sh.) va hosil bo‘lgan tuz massasini (g) aniqlang.', ['4,48 l; 27,2 g', '2,24 l; 13,6 g', '4,48 l; 13,6 g', '8,96 l; 27,2 g'], 'Kimyoviy masalalar', 'Tenglama bo‘yicha hisoblash', 'Hisoblash masalasi', 'DTM / Murakkab',
    'Zn + 2HCl -> ZnCl2 + H2↑. n(Zn) = 13 / 65 = 0,2 mol. Tenglama bo‘yicha n(H2) = n(ZnCl2) = 0,2 mol. V(H2) = 0,2·22,4 = 4,48 l. M(ZnCl2) = 65 + 71 = 136 g/mol, m(ZnCl2) = 0,2·136 = 27,2 g.', true),
  yq('s7', 'Alkanlarning umumiy formulasini ko‘rsating.', ['CₙH₂ₙ₊₂', 'CₙH₂ₙ', 'CₙH₂ₙ₋₂', 'CₙH₂ₙ₋₆'], 'Organik kimyo', 'Uglevodorodlar', 'Nazariy savol', 'Oson',
    'Alkanlar — to‘yingan uglevodorodlar: barcha uglerod atomlari sp3-gibridlangan va faqat σ-bog‘lar bilan bog‘langan. Umumiy formulasi CₙH₂ₙ₊₂ (CH4, C2H6, C3H8). CₙH₂ₙ — alkenlar va sikloalkanlar, CₙH₂ₙ₋₂ — alkinlar va alkadiyenlar, CₙH₂ₙ₋₆ — arenlar.'),
  yq('s8', 'Propenga vodorod bromid (HBr) birikkanda asosan qaysi mahsulot hosil bo‘ladi?', ['2-brompropan', '1-brompropan', '1,2-dibrompropan', 'propan'], 'Organik kimyo', 'Uglevodorodlar', 'Reaksiya tenglamasi', 'O‘rta',
    'Markovnikov qoidasi: nosimmetrik alkenga HX birikkanda vodorod ko‘proq vodorodli uglerod atomiga, galogen esa kamroq vodorodli uglerodga birikadi. CH3-CH=CH2 + HBr -> CH3-CHBr-CH3 (2-brompropan). Sababi — oraliq ikkilamchi karbokation birlamchisiga qaraganda barqarorroq.'),
  yq('s9', 'Quyidagi moddalardan qaysi biri metall natriy bilan reaksiyaga kirishadi, lekin NaOH eritmasi bilan reaksiyaga kirishmaydi?', ['Etanol (C2H5OH)', 'Fenol [ring:phenol]', 'Sirka kislota (CH3COOH)', 'Benzol [ring:benzene]'], 'Organik kimyo', 'Spirtlar va fenollar', 'Nazariy savol', 'DTM / Murakkab',
    'Spirtlarning kislotalik xossasi juda kuchsiz (suvdan ham kuchsiz), shuning uchun etanol faqat faol metallar bilan reaksiyaga kirishadi: 2C2H5OH + 2Na -> 2C2H5ONa + H2↑, ishqor bilan esa reaksiya bermaydi. Fenolda benzol halqasi ta’sirida O–H bog‘i qutblangan, u ham Na, ham NaOH bilan reaksiyaga kirishadi. Sirka kislota ikkalasi bilan ham reaksiyaga kirishadi. Benzolda gidroksil guruh yo‘q.'),
  yq('s10', 'Fe2O3 + CO -> Fe + CO2 reaksiyasida qaytaruvchini va tenglamada uning oldidagi koeffitsientni aniqlang.', ['CO; 3', 'Fe2O3; 1', 'CO; 2', 'Fe; 2'], 'Anorganik kimyo', 'Metallar', 'Reaksiya tenglamasi', 'O‘rta',
    'C^+2 − 2e- -> C^+4 (CO qaytaruvchi); Fe^+3 + 3e- -> Fe^0 (Fe2O3 oksidlovchi). EKUK = 6: Fe2O3 + 3CO ->[t°] 2Fe + 3CO2. Qaytaruvchi — CO, koeffitsienti 3. Bu reaksiya domna pechida cho‘yan olishning asosidir.'),
  { ...BLANK_Q, id: 's11', format: 'moslashtirish', ms: true, bolim: 'Organik kimyo', mavzu: 'Uglevodorodlar', turi: 'Nazariy savol', qiyinlik: 'O‘rta',
    savol: 'Modda va u mansub bo‘lgan birikmalar sinfini moslashtiring.\n1) C6H6 [ring:benzene]\n2) C2H5OH\n3) CH3COOH',
    a: 'Alkan', b: 'Aren', c: 'Karbon kislota', d: 'Bir atomli spirt', e: 'Aldegid', f: 'Alkin', togri: 'B,D,C',
    izoh: 'C6H6 — benzol, eng oddiy aren (aromatik uglevodorod). C2H5OH — etanol, to‘yingan bir atomli spirt (–OH guruh). CH3COOH — sirka kislota, karboksil guruh (–COOH) tutgan karbon kislota.' },
  { ...BLANK_Q, id: 's12', format: 'moslashtirish', ms: true, bolim: 'Umumiy kimyo', mavzu: 'Atom tuzilishi', turi: 'Nazariy savol', qiyinlik: 'DTM / Murakkab',
    savol: 'Element va uning asosiy holatdagi valent elektronlari konfiguratsiyasini moslashtiring.\n1) Na\n2) Cl\n3) Fe',
    a: '3s2 3p6', b: '3d6 4s2', c: '3s1', d: '3d5 4s1', e: '3s2 3p5', f: '2s2 2p6', togri: 'C,E,B',
    izoh: 'Na (Z = 11): 1s2 2s2 2p6 3s1. Cl (Z = 17): [Ne]3s2 3p5. Fe (Z = 26): [Ar]3d6 4s2. 3d5 4s1 — xrom (Cr) uchun xos «elektron sakrashi».' },
  { ...BLANK_Q, id: 's13', format: 'ochiq', ms: true, bolim: 'Kimyoviy masalalar', mavzu: 'Mol va massa', turi: 'Hisoblash masalasi', qiyinlik: 'Oson',
    savol: '0,25 mol H2SO4 ning massasini (g) toping.', togri: '24,5',
    izoh: 'M(H2SO4) = 2·1 + 32 + 4·16 = 98 g/mol. m = n·M = 0,25·98 = 24,5 g.' },
  { ...BLANK_Q, id: 's14', format: 'ochiq', ms: true, bolim: 'Kimyoviy masalalar', mavzu: 'Eritma konsentratsiyasi', turi: 'Hisoblash masalasi', qiyinlik: 'O‘rta',
    savol: '200 g 15% li NaCl eritmasiga 50 g suv qo‘shildi. Hosil bo‘lgan eritmadagi tuzning massa ulushini (%) toping.', togri: '12',
    izoh: 'm(NaCl) = 200·0,15 = 30 g. Yangi eritma massasi: 200 + 50 = 250 g. ω = 30 / 250 · 100% = 12%.' },
  { ...BLANK_Q, id: 's15', format: 'ochiq', bolim: 'Kimyoviy masalalar', mavzu: 'Gaz qonunlari', turi: 'Hisoblash masalasi', qiyinlik: 'O‘rta',
    savol: 'Normal sharoitda 5,6 l ammiak (NH3) necha gramm keladi?', togri: '4,25',
    izoh: 'n(NH3) = 5,6 / 22,4 = 0,25 mol. M(NH3) = 14 + 3 = 17 g/mol. m = 0,25·17 = 4,25 g.' },
  { ...BLANK_Q, id: 's16', format: 'yozma', ms: true, bolim: 'Organik kimyo', mavzu: 'Aromatik birikmalar', turi: 'Reaksiya tenglamasi', qiyinlik: 'DTM / Murakkab', togri: '',
    savol: 'Quyidagi o‘zgarishlar zanjirini amalga oshirish uchun reaksiya tenglamalarini yozing va sharoitlarini ko‘rsating:\n[ring:benzene] -> C6H5NO2 -> C6H5NH2\n1) Benzolni nitrolash reaksiyasini yozing.\n2) Nitrobenzolning qaytarilish (Zinin) reaksiyasini yozing.\n3) 39 g benzoldan nazariy jihatdan necha gramm anilin olish mumkin?',
    izoh: '1) C6H6 + HNO3 ->[H2SO4 (kons.), t°] C6H5NO2 + H2O\n2) C6H5NO2 + 6[H] ->[Fe, HCl] C6H5NH2 + 2H2O (N. N. Zinin reaksiyasi)\n3) n(C6H6) = 39 / 78 = 0,5 mol → n(C6H5NH2) = 0,5 mol; M(C6H5NH2) = 93 g/mol; m = 0,5·93 = 46,5 g.' },
  { ...BLANK_Q, id: 's17', format: 'yozma', ms: true, bolim: 'Kimyoviy masalalar', mavzu: 'Tenglama bo‘yicha hisoblash', turi: 'Hisoblash masalasi', qiyinlik: 'DTM / Murakkab', togri: '',
    savol: 'Jadvalda ko‘rsatilgan moddalar suvda eritilib, eritmalar aralashtirildi.\n| Modda | Massa (g) |\n|---|---|\n| NaOH | 8 |\n| HCl | 3,65 |\n1) Reaksiya tenglamasini yozing.\n2) Qaysi modda ortiqcha olingan va necha mol ortib qoladi?\n3) Hosil bo‘lgan tuz massasini hisoblang.\n4) Hosil bo‘lgan eritma muhitini aniqlang.',
    izoh: '1) NaOH + HCl -> NaCl + H2O\n2) n(NaOH) = 8 / 40 = 0,2 mol; n(HCl) = 3,65 / 36,5 = 0,1 mol. NaOH ortiqcha: 0,2 − 0,1 = 0,1 mol.\n3) n(NaCl) = n(HCl) = 0,1 mol; m(NaCl) = 0,1·58,5 = 5,85 g.\n4) Ortiqcha ishqor qolgani uchun muhit ishqoriy (pH > 7).' },
];

const TEMPLATE_ROWS = [
  { savol: 'H2SO4 ning molyar massasini (g/mol) aniqlang.', savol_formati: 'yopiq', variant_a: '98', variant_b: '96', variant_c: '100', variant_d: '82', togri_javob: 'A', bolim: 'Kimyoviy masalalar', mavzu: 'Mol va massa', turi: 'Hisoblash masalasi', qiyinlik: 'Oson', izoh: 'M(H2SO4) = 2·1 + 32 + 4·16 = 98 g/mol.', is_national_certificate: 'ha' },
  { savol: 'Ion va uning nomini moslashtiring.\n1) SO4^2-\n2) NO3-\n3) PO4^3-', savol_formati: 'moslashtirish', variant_a: 'Nitrat', variant_b: 'Sulfit', variant_c: 'Sulfat', variant_d: 'Fosfat', variant_e: 'Nitrit', variant_f: 'Karbonat', togri_javob: '1-C, 2-A, 3-D', bolim: 'Anorganik kimyo', mavzu: 'Tuzlar', turi: 'Nazariy savol', qiyinlik: 'Oson', izoh: '', is_national_certificate: 'ha' },
  { savol: '4,48 l (n.sh.) kislorodning massasini (g) toping.', savol_formati: 'ochiq', togri_javob: '6,4', bolim: 'Kimyoviy masalalar', mavzu: 'Gaz qonunlari', turi: 'Hisoblash masalasi', qiyinlik: 'Oson', izoh: 'n = 4,48 / 22,4 = 0,2 mol; m = 0,2·32 = 6,4 g.', is_national_certificate: 'yo‘q' },
  { savol: 'Etilendan etanol, so‘ng etilatsetat olish reaksiyalarini yozing.\n1) Gidratlanish\n2) Eterifikatsiya', savol_formati: 'yozma', togri_javob: '', bolim: 'Organik kimyo', mavzu: 'Spirtlar va fenollar', turi: 'Reaksiya tenglamasi', qiyinlik: 'O‘rta', izoh: '1) C2H4 + H2O ->[H3PO4, t°, p] C2H5OH\n2) C2H5OH + CH3COOH <=>[H2SO4] CH3COOC2H5 + H2O', is_national_certificate: 'ha' },
];

/* =====================================================================
 * 4. JAVOBLARNI TEKSHIRISH
 * ===================================================================== */
const normOpen = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, '').replace(/,/g, '.').replace(/[−–]/g, '-');
const NUMERIC = /^-?\d*\.?\d+$/;
export function openMatches(input, key) {
  const a = normOpen(input);
  if (!a) return false;
  return String(key ?? '').split('|').some((k) => {
    const b = normOpen(k);
    if (!b) return false;
    if (a === b) return true;
    const aa = NUMERIC.test(b) ? a.replace(/[a-z%°³]+$/, '') : a; // "45,2 g" ham qabul qilinadi
    return NUMERIC.test(aa) && NUMERIC.test(b) && Math.abs(parseFloat(aa) - parseFloat(b)) < 1e-9;
  });
}
export function parseMatching(savol) {
  const lines = String(savol ?? '').split('\n');
  const items = [], context = [];
  for (const l of lines) {
    const m = l.match(/^\s*([1-3])\s*[).:]\s*(.+)$/);
    if (m && items.length < 3 && +m[1] === items.length + 1) items.push(m[2]); else context.push(l);
  }
  while (items.length < 3) items.push(`${items.length + 1}-band`);
  return { context: context.join('\n').trim(), items };
}
export const partsCount = (q) => Math.max(1, Math.min(6, (String(q.savol).match(/^\s*[1-6]\s*[).]\s+\S/gm) || []).length));
export const maxScore = (q) => (q.format === 'moslashtirish' ? 3 : q.format === 'yozma' ? partsCount(q) : 1);
export function grade(q, v, self) {
  switch (q.format) {
    case 'moslashtirish': { const key = String(q.togri).split(','); return (v || []).filter((x, i) => x && x === key[i]).length; }
    case 'ochiq': return openMatches(v, q.togri) ? 1 : 0;
    case 'yozma': return Math.min(maxScore(q), Math.max(0, Number(self) || 0));
    default: return v === q.togri ? 1 : 0;
  }
}
const isAnswered = (q, v) => (q.format === 'moslashtirish' ? Array.isArray(v) && v.filter(Boolean).length === 3 : q.format === 'yopiq' ? !!v : !!String(v ?? '').trim());

/* =====================================================================
 * 5. NORMALLASHTIRISH (CSV, aqlli matn, AI — hammasi shu orqali)
 * ===================================================================== */
const norm = (s) => String(s ?? '').toLowerCase().replace(/[’'‘ʻʼ`´]/g, '').replace(/\s+/g, ' ').trim();
const matchSection = (v) => {
  const n = norm(v);
  if (!n) return null;
  if (n.includes('kitob') || n.includes('darslik')) return SECTIONS[4];
  if (n.includes('chokma') || n.includes('rang')) return SECTIONS[5];
  if (n.includes('moddalar nomi') || n.includes('trivial') || n.includes('nomi') || n.includes('nomenklatura')) return SECTIONS[6];
  if (n.includes('anorganik') || n.includes('noorganik')) return SECTIONS[1];
  if (n.includes('organik')) return SECTIONS[2];
  if (n.includes('masala') || n.includes('hisob')) return SECTIONS[3];
  if (n.includes('umumiy')) return SECTIONS[0];
  return null;
};
const matchType = (v) => { const n = norm(v); if (!n) return null; if (n.includes('nazar')) return TYPES[0]; if (n.includes('reaksiya') || n.includes('tenglama')) return TYPES[1]; if (n.includes('hisob') || n.includes('masala')) return TYPES[2]; return null; };
const matchLevel = (v) => { const n = norm(v); if (!n) return null; if (n.includes('oson') || n === '1') return LEVELS[0]; if (n.includes('orta') || n === '2') return LEVELS[1]; if (n.includes('dtm') || n.includes('murakkab') || n.includes('qiyin') || n === '3') return LEVELS[2]; return null; };
const matchFormat = (v) => { const n = norm(v); if (!n) return null; if (n.startsWith('yop') || n.includes('test') || n === 'closed') return 'yopiq'; if (n.startsWith('mosl') || n.includes('match')) return 'moslashtirish'; if (n.startsWith('ochiq') || n.includes('open') || n.includes('qisqa')) return 'ochiq'; if (n.startsWith('yozma') || n.includes('written')) return 'yozma'; return null; };
const matchBool = (v) => /^(1|true|ha|yes|x|✓|\+|ms|bor)$/i.test(norm(v));
const matchLetter4 = (v) => { const n = norm(v).replace(/[).\s]/g, '').toUpperCase(); if (L4.includes(n)) return n; if (['1', '2', '3', '4'].includes(n)) return L4[+n - 1]; return null; };
export function parseMatchAnswer(v) {
  const s = String(v ?? '').toUpperCase();
  const pairs = [...s.matchAll(/([1-3])\s*[-–—:=)→>]+\s*([A-F])/g)];
  if (pairs.length === 3) { const out = []; pairs.forEach(([, n, l]) => { out[+n - 1] = l; }); if (out.filter(Boolean).length === 3) return out.join(','); }
  const letters = s.replace(/[^A-F]/g, '');
  return letters.length === 3 ? letters.split('').join(',') : null;
}
const safeImg = (u) => { const s = String(u ?? '').trim(); return /^(https?:\/\/|data:image\/(png|jpe?g|webp|gif|svg\+xml);base64,)/i.test(s) ? s : ''; };

/** DB uslubidagi maydonlardan ilova savoli: { q, error, warn } */
export function normalizeQuestion(r, defaults = {}) {
  const get = (k) => String(r[k] ?? '').trim();
  const v = { a: get('variant_a'), b: get('variant_b'), c: get('variant_c'), d: get('variant_d'), e: get('variant_e'), f: get('variant_f') };
  const savol = get('savol');
  if (!savol) return { error: 'Savol matni bo‘sh' };
  let format = matchFormat(r.savol_formati);
  if (!format) format = v.e || v.f ? 'moslashtirish' : v.a && v.b ? 'yopiq' : get('togri_javob') ? 'ochiq' : 'yozma';
  let togri = '';
  if (format === 'yopiq') {
    const miss = L4.filter((L) => !v[L.toLowerCase()]);
    if (miss.length) return { error: `Yopiq test uchun variant(lar) bo‘sh: ${miss.join(', ')}` };
    togri = matchLetter4(r.togri_javob);
    if (!togri) return { error: `To‘g‘ri javob noto‘g‘ri: “${get('togri_javob') || '—'}” (A–D bo‘lishi kerak)` };
    v.e = ''; v.f = '';
  } else if (format === 'moslashtirish') {
    const miss = L6.filter((L) => !v[L.toLowerCase()]);
    if (miss.length) return { error: `Moslashtirish uchun A–F variantlar kerak, bo‘sh: ${miss.join(', ')}` };
    togri = parseMatchAnswer(r.togri_javob);
    if (!togri) return { error: `Moslashtirish javobi noto‘g‘ri: “${get('togri_javob') || '—'}” (masalan: 1-B, 2-D, 3-C)` };
  } else if (format === 'ochiq') {
    togri = get('togri_javob');
    if (!togri) return { error: 'Ochiq savol uchun to‘g‘ri javob kerak' };
    Object.keys(v).forEach((k) => { v[k] = ''; });
  } else Object.keys(v).forEach((k) => { v[k] = ''; });
  const bolim = matchSection(r.bolim) || defaults.bolim;
  const turi = matchType(r.turi) || defaults.turi;
  const qiyinlik = matchLevel(r.qiyinlik) || defaults.qiyinlik;
  const warn = !bolim || !turi || !qiyinlik;
  return {
    warn,
    q: {
      savol, format, rasm: safeImg(r.rasm_url), ...v, togri,
      bolim: bolim || SECTIONS[0], mavzu: get('mavzu') || defaults.mavzu || 'Boshqa', turi: turi || TYPES[0], qiyinlik: qiyinlik || LEVELS[1],
      izoh: get('izoh'), ms: r.is_national_certificate === true || matchBool(r.is_national_certificate),
    },
  };
}
const questionToRow = (q) => ({
  savol: q.savol, savol_formati: q.format, rasm_url: q.rasm || '', variant_a: q.a, variant_b: q.b, variant_c: q.c, variant_d: q.d, variant_e: q.e, variant_f: q.f,
  togri_javob: q.togri, bolim: q.bolim, mavzu: q.mavzu, turi: q.turi, qiyinlik: q.qiyinlik, izoh: q.izoh, is_national_certificate: q.ms ? 'ha' : 'yo‘q',
});

/* ---------- CSV ---------- */
function parseCSV(text) {
  text = text.replace(/^\uFEFF/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  const count = (ch) => firstLine.split(ch).length - 1;
  const delim = [';', '\t', ','].sort((a, b) => count(b) - count(a))[0];
  const rows = [];
  let row = [], field = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) { if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false; } else field += c; }
    else if (c === '"') inQ = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(field); rows.push(row); row = []; field = ''; }
    else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const nonEmpty = rows.filter((r) => r.some((v) => String(v).trim() !== ''));
  if (!nonEmpty.length) return [];
  const header = nonEmpty[0];
  return nonEmpty.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}
const csvEsc = (v) => { const s = String(v ?? ''); return /[";\n\r,]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const toCSV = (rows) => '\uFEFF' + [COLUMNS.join(';'), ...rows.map((o) => COLUMNS.map((c) => csvEsc(o[c])).join(';'))].join('\r\n');

const HEADER_ALIASES = {
  savol: ['savol', 'savol_matni', 'question'], savol_formati: ['savol_formati', 'format', 'formati'], rasm_url: ['rasm_url', 'rasm', 'image', 'image_url'],
  variant_a: ['variant_a', 'a'], variant_b: ['variant_b', 'b'], variant_c: ['variant_c', 'c'], variant_d: ['variant_d', 'd'], variant_e: ['variant_e', 'e'], variant_f: ['variant_f', 'f'],
  togri_javob: ['togri_javob', 'javob', 'togri', 'answer'], bolim: ['bolim', 'section'], mavzu: ['mavzu', 'topic'], turi: ['turi', 'savol_turi', 'type'],
  qiyinlik: ['qiyinlik', 'qiyinlik_darajasi', 'daraja', 'difficulty'], izoh: ['izoh', 'nazariy_izoh', 'namuna_yechim', 'explanation'],
  is_national_certificate: ['is_national_certificate', 'milliy_sertifikat', 'ms'],
};
function pickColumns(row) {
  const map = {};
  for (const k of Object.keys(row)) map[norm(k).replace(/[\s-]+/g, '_')] = row[k];
  const out = {};
  for (const [col, aliases] of Object.entries(HEADER_ALIASES)) { const key = aliases.find((a) => map[a] !== undefined); out[col] = key ? map[key] : ''; }
  return out;
}
type ParsedQuestion = Extract<ReturnType<typeof normalizeQuestion>, { q: unknown }>['q'];
type DirectImportAttachment = {
  name: string;
  mimeType: string;
  data?: string;
  fileUri?: string;
  isText?: boolean;
  isFileApi?: boolean;
  imageAssets?: Array<{ name: string; mimeType: string; data: string; sourcePage?: number }>;
};
type ImportPreview = {
  name: string;
  valid: ParsedQuestion[];
  errors: Array<{ row: number; msg: string }>;
  warnings: number;
  note: string | null;
};
type ImportProgress = { done: number; total: number; label: string };

function rowsToQuestions(rows: Record<string, unknown>[]) {
  const valid: ParsedQuestion[] = [], errors: Array<{ row: number; msg: string }> = [];
  let warnings = 0;
  rows.forEach((raw, i) => {
    const r = pickColumns(raw);
    if (!Object.values(r).some((x) => String(x ?? '').trim())) return;
    const res = normalizeQuestion(r);
    if (res.error) errors.push({ row: i + 2, msg: res.error });
    else if (res.q) { valid.push(res.q); if (res.warn) warnings++; }
  });
  return { valid, errors, warnings };
}

const IMPORT_FILE_LIMIT = 2 * 1024 * 1024;
const IMPORT_FILE_TYPES = /\.(csv|txt|docx|pdf|xlsx|xls)$/i;
const getErrorMessage = (error: unknown, fallback = 'Noma’lum xatolik') =>
  error instanceof Error ? error.message : fallback;

async function collectImportFiles(file: File): Promise<File[]> {
  if (!/\.zip$/i.test(file.name)) {
    if (!IMPORT_FILE_TYPES.test(file.name)) {
      throw new Error('Qo‘llanadigan formatlar: .docx, .pdf, .zip, .xlsx, .xls, .csv va .txt. Eski .doc faylni .docx yoki PDF qilib saqlang.');
    }
    return [file];
  }
  const entries = await unzipEntries(file, true);
  const supported = [...entries.entries()]
    .filter(([path]) => !/(^|\/)(__macosx)\//i.test(path) && IMPORT_FILE_TYPES.test(path))
    .sort(([a], [b]) => a.localeCompare(b));
  if (!supported.length) {
    throw new Error('ZIP ichida .docx, .pdf, .xlsx, .xls, .csv yoki .txt fayllari topilmadi.');
  }
  if (supported.length > 50) {
    throw new Error(`ZIP ichida ${supported.length} ta mos fayl bor. Bir safarda ko‘pi bilan 50 ta fayl import qilinadi.`);
  }
  return supported.map(([path, bytes]) => {
    const name = path.split('/').filter(Boolean).pop() || path;
    const buffer = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(buffer).set(bytes);
    return new File([buffer], name);
  });
}

async function importFileText(file: File): Promise<{ text: string; imageAssets: Array<{ name: string; mimeType: string; data: string; sourcePage?: number }> }> {
  if (/\.docx$/i.test(file.name)) return extractDocx(file);
  if (/\.pdf$/i.test(file.name)) return { text: await extractPdfText(file), imageAssets: [] };
  if (/\.xlsx?$/i.test(file.name)) {
    const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    const text = workbook.SheetNames.map((name) => {
      const rows = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[name], { header: 1, raw: false, defval: '' });
      return `Varaq: ${name}\n${rows.map((row) => row.map((cell) => String(cell ?? '')).join(' | ')).join('\n')}`;
    }).join('\n\n');
    return { text, imageAssets: [] };
  }
  return { text: await file.text(), imageAssets: [] };
}

async function directImportFile(file: File, adminPin: string): Promise<DirectImportAttachment> {
  if (/\.pdf$/i.test(file.name)) {
    if (file.size > IMPORT_FILE_LIMIT) {
      const uploaded = await uploadLargeFileToGemini(file, file.name, 'application/pdf', adminPin);
      return { name: file.name, ...uploaded, isFileApi: true };
    }
    return { name: file.name, mimeType: 'application/pdf', isText: false, data: await blobToBase64(file) };
  }
  const extracted = await importFileText(file);
  return {
    name: file.name,
    mimeType: 'text/plain',
    isText: true,
    data: extracted.text,
    imageAssets: extracted.imageAssets
  };
}

/* =====================================================================
 * 6. AQLLI MATN YUKLASH — aralash matndan savollarni ajratish va formatini aniqlash
 * ===================================================================== */
const RX_OPT = /^\s*[*+]?\s*([A-F])\s*[).]\s*(.*)$/;
const RX_ANS = /^\s*(?:to['‘’ʻ`]?g['‘’ʻ`]?ri\s+javob|javob|answer)\s*[:\-–—]\s*(.*)$/i;
const RX_IZOH = /^\s*(?:izoh|yechim|namuna\s+yechim|tushuntirish)\s*[:\-–—]\s*(.*)$/i;
const RX_QSTART = /^\s*(?:\d{1,3}\s*\.\s+\S|\d{1,3}\s*-\s*savol|savol\s*\d{1,3})/i;
const RX_QNUM = /^\s*(?:\d{1,3}\s*-\s*savol\s*[.:)]?|savol\s*\d{1,3}\s*[.:)]?|\d{1,3}\s*\.)\s*/i;

function splitQuestionBlocks(raw) {
  const blocks = [];
  let cur = null;
  const flags = (b) => b.hasOpt || b.hasAns || b.hasIzoh;
  for (const line of String(raw).replace(/\r/g, '').split('\n')) {
    if (!line.trim()) { if (cur) cur.blank = true; continue; }
    const isOpt = RX_OPT.test(line), isAns = RX_ANS.test(line), isIz = RX_IZOH.test(line);
    const isCont = isOpt || isAns || isIz || /^\s*\|/.test(line) || (/^\s*[1-6]\s*\)/.test(line) && cur && !cur.hasOpt && !cur.hasAns);
    const isStart = RX_QSTART.test(line);
    const fresh = !cur || (isStart && (flags(cur) || cur.blank)) || (cur.blank && !isCont && !cur.inIzoh && flags(cur)) || (cur.blank && cur.inIzoh && !isCont);
    if (fresh) { cur = { lines: [], hasOpt: false, hasAns: false, hasIzoh: false, inIzoh: false, blank: false }; blocks.push(cur); }
    cur.blank = false;
    cur.lines.push(line);
    if (isOpt && !cur.inIzoh) cur.hasOpt = true;
    if (isAns) cur.hasAns = true;
    if (isIz) { cur.hasIzoh = true; cur.inIzoh = true; }
  }
  return blocks.map((b) => b.lines.join('\n'));
}

function guessMeta(text) {
  const t = String(text);
  const turi = /\d+(?:[.,]\d+)?\s*(?:g|kg|mg|l|ml|mol|%|litr)(?![a-z])/i.test(t) ? TYPES[2] : /->|→|⇄|<=>|reaksiya|tenglama/i.test(t) ? TYPES[1] : TYPES[0];
  const organic = /(alkan|alken|alkin|aren|benzol|toluol|spirt|fenol|aldegid|keton|efir|karbon kislota|uglevod|glyukoza|saxaroza|kraxmal|oqsil|aminokislota|amin|anilin|izomer|polimer|CH3|C2H5|C6H\d|\[ring:)/i.test(t);
  const inorganic = /(metall|oksid|gidroksid|tuz|kislota|ishqor|NaOH|HCl|H2SO4|HNO3|CaCO3|Fe|Cu|Al)/.test(t);
  const bolim = organic ? SECTIONS[2] : turi === TYPES[2] ? SECTIONS[3] : inorganic ? SECTIONS[1] : SECTIONS[0];
  return { bolim, turi };
}

/** Xom matn → [{ q, error, warn, detected }] */
export function classifyText(raw, defaults = {}) {
  return splitQuestionBlocks(raw).map((block) => {
    const stem = [], opts = {}, izoh = [];
    let answer = '', marked = '', inIzoh = false;
    for (const line of block.split('\n')) {
      const iz = line.match(RX_IZOH), an = line.match(RX_ANS), op = !inIzoh && line.match(RX_OPT);
      if (iz) { inIzoh = true; if (iz[1]) izoh.push(iz[1]); continue; }
      if (an) { answer = an[1].trim(); inIzoh = false; continue; }
      if (inIzoh) { izoh.push(line); continue; }
      if (op) {
        // bir qatorda bir nechta variant: "A) 23  B) 26  C) 29  D) 24"
        const parts = line.trim().split(/\s+(?=[*+]?[A-F]\s*\))/);
        for (const p of parts) { const m = p.match(RX_OPT); if (m) { opts[m[1]] = m[2].trim(); if (/^\s*[*+]/.test(p)) marked = m[1]; } }
        continue;
      }
      stem.push(line);
    }
    const savol = stem.join('\n').replace(RX_QNUM, '').trim();
    const letters = Object.keys(opts);
    let format;
    if (letters.some((L) => L === 'E' || L === 'F') || (/moslashtir/i.test(savol) && letters.length)) format = 'moslashtirish';
    else if (letters.length >= 2) format = 'yopiq';
    else if (answer && answer.length <= 40 && !/\n/.test(answer) && (savol.match(/^\s*[1-6]\s*[).]\s+\S/gm) || []).length < 2) format = 'ochiq';
    else format = 'yozma';
    const meta = guessMeta(block);
    const fields = {
      savol, savol_formati: format, togri_javob: answer || marked,
      variant_a: opts.A, variant_b: opts.B, variant_c: opts.C, variant_d: opts.D, variant_e: opts.E, variant_f: opts.F,
      bolim: defaults.bolim || meta.bolim, mavzu: defaults.mavzu || '', turi: defaults.turi || meta.turi, qiyinlik: defaults.qiyinlik || LEVELS[1],
      izoh: izoh.join('\n').trim() || (format === 'yozma' && answer ? answer : ''), is_national_certificate: defaults.ms,
    };
    const res = normalizeQuestion(fields);
    return { ...res, detected: format, fields, raw: block };
  });
}

/* =====================================================================
 * 7. O'XSHASH SAVOL TUZISH — parametrik (oflayn) va AI (Gemini / Claude)
 * ===================================================================== */
const EXT_UNITS = '(?:kg|mg|g|ml|l|litr|kmol|mmol|mol|m³|dm³|sm³)';
const NUM_UNIT_RE = new RegExp(`(\\d+(?:[.,]\\d+)?)(\\s*)(${EXT_UNITS})(?![A-Za-zА-я/])`, 'g');
const fmtScaled = (raw, k) => {
  const x = parseFloat(String(raw).replace(',', '.')) * k;
  const r = Math.round(x * 1000) / 1000;
  return String(r).replace('.', ',');
};
const asksExtensive = (s) => /(massa|hajm|miqdor|necha\s+(gramm|litr|mol|g\b|l\b)|\((g|l|mol|kg|ml)[,)])/i.test(s) && !/(ulush|%|konsentratsiya|molyar\s+massa|nisbiy|koeffitsient|zichlik)/i.test(s);

export function makeSimilarParametric(q, k) {
  const scaleText = (t) => String(t ?? '').replace(NUM_UNIT_RE, (m, n, sp, u) => fmtScaled(n, k) + sp + u);
  const changes = (String(q.savol).match(NUM_UNIT_RE) || []).length;
  if (!changes || (q.format === 'yozma' && !/\d/.test(q.savol))) return null;
  const ext = asksExtensive(q.savol);
  const scaleOpt = (o) => {
    if (!o) return o;
    if (NUM_UNIT_RE.test(o)) { NUM_UNIT_RE.lastIndex = 0; return scaleText(o); }
    NUM_UNIT_RE.lastIndex = 0;
    return ext && /^\s*\d+(?:[.,]\d+)?\s*$/.test(o) ? fmtScaled(o.trim(), k) : o;
  };
  const out = { ...q, id: undefined, savol: scaleText(q.savol), ms: false };
  if (q.format === 'yopiq' || q.format === 'moslashtirish') L6.forEach((L) => { out[L.toLowerCase()] = scaleOpt(q[L.toLowerCase()]); });
  if (q.format === 'ochiq') out.togri = String(q.togri).split('|').map(scaleOpt).join('|');
  out.izoh = `Parametrik variant: asl savoldagi miqdorlar ${String(k).replace('.', ',')} marta o‘zgartirildi. Yechish usuli asl savol bilan bir xil:\n${q.izoh || ''}`;
  if (q.format === 'yopiq' && new Set([out.a, out.b, out.c, out.d]).size < 4) return null;
  return out;
}

const AI_KEY = 'kimyo-ai-settings';
const AI_DEFAULT_MODEL = { gemini: 'gemini-2.5-flash', claude: 'claude-sonnet-5-5' };
const loadAI = () => { try { return { provider: 'offline', key: '', model: '', ...JSON.parse(localStorage.getItem(AI_KEY) || '{}') }; } catch { return { provider: 'offline', key: '', model: '' }; } };

async function aiGenerate(q, s) {
  const src = questionToRow(q);
  delete src.rasm_url;
  const prompt = [
    'You write chemistry exam questions for Uzbekistan\'s DTM and Milliy Sertifikat exams.',
    'Create ONE new question similar to the source question: same format, topic and difficulty, but different substances and/or numbers.',
    'All text must be in Uzbek (Latin script). Write formulas as plain text: H2SO4, Fe3+, SO4^2-, ->, <=>, ->[t°, kat] for conditions.',
    'Solve it yourself and double-check that the chemistry and the answer are correct.',
    'Format rules: "yopiq" = variant_a..variant_d and togri_javob A-D. "moslashtirish" = savol contains context plus lines "1) ...", "2) ...", "3) ...", variant_a..variant_f, togri_javob like "1-B, 2-D, 3-C".',
    '"ochiq" = no variants, togri_javob is a short answer (numbers with comma decimals). "yozma" = numbered parts "1) ...", izoh is the full model solution, togri_javob "".',
    'Return ONLY a JSON object with keys: savol, savol_formati, variant_a, variant_b, variant_c, variant_d, variant_e, variant_f, togri_javob, izoh.',
    'Source question JSON:', JSON.stringify(src),
  ].join('\n');
  let text = '';
  if (s.provider === 'gemini') {
    const model = s.model || AI_DEFAULT_MODEL.gemini;
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(s.key)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.9 } }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error?.message || `Gemini xatosi (${r.status})`);
    text = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
  } else {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': s.key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
      body: JSON.stringify({ model: s.model || AI_DEFAULT_MODEL.claude, max_tokens: 2000, messages: [{ role: 'user', content: prompt }] }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error?.message || `Claude xatosi (${r.status})`);
    text = (j.content || []).map((c) => c.text || '').join('');
  }
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('AI javobidan JSON topilmadi.');
  const res = normalizeQuestion({ ...JSON.parse(m[0]), savol_formati: q.format, bolim: q.bolim, mavzu: q.mavzu, turi: q.turi, qiyinlik: q.qiyinlik });
  if (res.error) throw new Error('AI savoli yaroqsiz: ' + res.error);
  return res.q;
}

/* =====================================================================
 * 8. MA'LUMOTLAR QATLAMI — Supabase yoki localStorage (bir xil interfeys)
 * ===================================================================== */
const ENV = import.meta.env ?? {};
const SB_URL = String(ENV.VITE_SUPABASE_URL ?? '').trim();
const SB_KEY = String(ENV.VITE_SUPABASE_ANON_KEY ?? '').trim();
const CLOUD = Boolean(SB_URL && SB_KEY);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const NO_PERMISSION = 'Ruxsat yo‘q: admin PIN tasdiqlanmagan. Admin paneldan chiqib, qayta kiring.';
const ls = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); return true; } catch { return false; } } };
const ss = { get(k) { try { return sessionStorage.getItem(k); } catch { return null; } }, set(k, v) { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch { /* */ } } };

const toDb = (q) => ({
  savol: q.savol, savol_formati: q.format, rasm_url: q.rasm || null,
  variant_a: q.a || null, variant_b: q.b || null, variant_c: q.c || null, variant_d: q.d || null, variant_e: q.e || null, variant_f: q.f || null,
  togri_javob: q.togri || '', bolim: q.bolim, mavzu: q.mavzu || 'Boshqa', turi: q.turi, qiyinlik: q.qiyinlik, izoh: q.izoh || '', is_national_certificate: !!q.ms,
});
const fromDb = (r) => ({
  id: r.id, savol: r.savol, format: r.savol_formati || 'yopiq', rasm: r.rasm_url || '', hasRasm: r.has_rasm ?? !!r.rasm_url,
  a: r.variant_a || '', b: r.variant_b || '', c: r.variant_c || '', d: r.variant_d || '', e: r.variant_e || '', f: r.variant_f || '',
  togri: r.togri_javob || '', bolim: r.bolim, mavzu: r.mavzu, turi: r.turi, qiyinlik: r.qiyinlik, izoh: r.izoh || '', ms: !!r.is_national_certificate,
});
const filterParams = (f = {}) => ({ p_bolim: f.bolim || null, p_mavzu: f.mavzu || null, p_turi: f.turi || null, p_qiyinlik: f.qiyinlik || null, p_format: f.format || null });

function friendlyError(error) {
  const m = `${error?.message || ''} ${error?.code || ''} ${error?.details || ''}`;
  if (/row-level security|permission denied|42501/i.test(m)) return new Error(NO_PERMISSION);
  if (/questions_answer_check|questions_format_check|23514/i.test(m)) return new Error('Savol formati yoki to‘g‘ri javob noto‘g‘ri (bazadagi tekshiruvdan o‘tmadi).');
  if (/PGRST202|42883|42P01|42703|does not exist|schema cache/i.test(m)) return new Error('Supabase’da jadval yoki funksiya topilmadi — supabase_schema.sql skriptini SQL Editor’da qayta ishga tushiring.');
  if (/Failed to fetch|NetworkError|network/i.test(m)) return new Error('Serverga ulanib bo‘lmadi. Internet aloqasini tekshiring.');
  if (/JWT|apikey|Invalid API key/i.test(m)) return new Error('Supabase kaliti noto‘g‘ri (VITE_SUPABASE_ANON_KEY).');
  if (/payload|too large|413/i.test(m)) return new Error('So‘rov hajmi juda katta (rasmlar ko‘p bo‘lishi mumkin).');
  return new Error(error?.message || 'Noma’lum xatolik');
}

function createCloudRepo() {
  const make = (pin) => createClient(SB_URL, SB_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, storageKey: pin ? 'kimyo-admin' : 'kimyo-public' },
    global: { headers: pin ? { 'x-admin-pin': pin } : {} },
  });
  const publicClient = make(null);
  let client = publicClient;
  const rpc = async (fn, args) => { const { data, error } = await client.rpc(fn, args); if (error) throw friendlyError(error); return data ?? []; };
  return {
    mode: 'cloud',
    async unlock(pin) { const ok = await rpc('check_admin_pin', { p_pin: pin }); if (ok === true) client = make(pin); return ok === true; },
    lock() { client = publicClient; },
    async stats() { return (await rpc('question_stats')).map((r) => ({ ...r, n: Number(r.n), n_ms: Number(r.n_ms) })); },
    async random(filter, limit, { format, preferNational } = {}) {
      return (await rpc('random_questions', { ...filterParams({ ...filter, format: format || filter?.format }), p_prefer_national: !!preferNational, p_limit: limit })).map(fromDb);
    },
    async page({ filter, term, page, perPage }) {
      const data = await rpc('search_questions', { ...filterParams(filter), p_term: term || null, p_limit: perPage, p_offset: (page - 1) * perPage });
      return { rows: data.map(fromDb), total: data.length ? Number(data[0].total_count) : 0 };
    },
    async get(id) {
      const { data, error } = await client.from('questions').select('*').eq('id', id).maybeSingle();
      if (error) throw friendlyError(error);
      if (!data) throw new Error('Savol topilmadi.');
      return fromDb(data);
    },
    async save(q) {
      if (q.id) {
        const { error, count } = await client.from('questions').update(toDb(q), { count: 'exact' }).eq('id', q.id);
        if (error) throw friendlyError(error);
        if (!count) throw new Error(NO_PERMISSION);
      } else {
        const { error } = await client.from('questions').insert(toDb(q));
        if (error) throw friendlyError(error);
      }
    },
    async remove(id) {
      const { error, count } = await client.from('questions').delete({ count: 'exact' }).eq('id', id);
      if (error) throw friendlyError(error);
      if (!count) throw new Error(NO_PERMISSION);
    },
    async insertMany(list, onProgress) {
      onProgress?.(0, list.length);
      for (let i = 0; i < list.length; i += BATCH_SIZE) {
        const chunk = list.slice(i, i + BATCH_SIZE).map(toDb);
        let res = await client.from('questions').insert(chunk);
        for (let attempt = 1; res.error && attempt <= 2; attempt++) {
          if (/row-level security|42501|23514/i.test(`${res.error.message} ${res.error.code}`)) break;
          await sleep(1000 * attempt);
          res = await client.from('questions').insert(chunk);
        }
        if (res.error) { const e = friendlyError(res.error); e.inserted = i; throw e; }
        onProgress?.(Math.min(i + BATCH_SIZE, list.length), list.length);
      }
    },
    async clear() {
      const { error } = await client.from('questions').delete().not('id', 'is', null);
      if (error) throw friendlyError(error);
      if ((await this.stats()).reduce((s, r) => s + r.n, 0) > 0) throw new Error(NO_PERMISSION);
    },
    async exportAll(onProgress, total) {
      const out = [];
      for (let off = 0; ; off += 1000) {
        const data = await rpc('export_questions', { p_limit: 1000, p_offset: off });
        out.push(...data.map(fromDb));
        onProgress?.(out.length, Math.max(total || 0, out.length));
        if (data.length < 1000) break;
      }
      return out;
    },
  };
}

function createLocalRepo() {
  const KEY = 'kimyo-dtm-baza-v2';
  let list;
  try { list = JSON.parse(ls.get(KEY)); } catch { list = null; }
  if (!Array.isArray(list)) list = SAMPLE.map((x) => ({ ...x }));
  let unlocked = false;
  const persist = () => { if (!ls.set(KEY, JSON.stringify(list))) throw new Error('Brauzer xotirasi to‘ldi (localStorage ~5 MB). Katta baza va rasmlar uchun Supabase’ni ulang.'); };
  const match = (q, f = {}) => (!f.bolim || q.bolim === f.bolim) && (!f.mavzu || q.mavzu === f.mavzu) && (!f.turi || q.turi === f.turi) && (!f.qiyinlik || q.qiyinlik === f.qiyinlik) && (!f.format || q.format === f.format);
  const guard = () => { if (!unlocked) throw new Error(NO_PERMISSION); };
  const unformat = (s) => s.replace(/[₀-₉]/g, (c) => String(c.charCodeAt(0) - 0x2080)).replace(/[⁰¹²³⁴-⁹]/g, (c) => String('⁰¹²³⁴⁵⁶⁷⁸⁹'.indexOf(c))).replace(/⁺/g, '+').replace(/⁻/g, '-');
  return {
    mode: 'local',
    async unlock(pin) { unlocked = pin === LOCAL_ADMIN_PIN; return unlocked; },
    lock() { unlocked = false; },
    async stats() {
      const m = new Map();
      for (const q of list) {
        const k = [q.bolim, q.mavzu, q.turi, q.qiyinlik, q.format].join('\u0001');
        const v = m.get(k) || { n: 0, n_ms: 0 };
        v.n++; if (q.ms) v.n_ms++;
        m.set(k, v);
      }
      return [...m].map(([k, v]) => { const [bolim, mavzu, turi, qiyinlik, savol_formati] = k.split('\u0001'); return { bolim, mavzu, turi, qiyinlik, savol_formati, ...v }; });
    },
    async random(filter, limit, { format, preferNational } = {}) {
      const pool = shuffle(list.filter((q) => match(q, { ...filter, format: format || filter?.format })));
      if (preferNational) pool.sort((x, y) => Number(!!y.ms) - Number(!!x.ms));
      return pool.slice(0, limit).map((q) => ({ ...q }));
    },
    async page({ filter, term, page, perPage }) {
      const t = unformat(String(term || '').trim()).toLowerCase();
      const rows = list.filter((q) => match(q, filter) && (!t || `${q.savol} ${q.mavzu} ${q.izoh}`.toLowerCase().includes(t)));
      return { rows: rows.slice((page - 1) * perPage, page * perPage).map((q) => ({ ...q, hasRasm: !!q.rasm })), total: rows.length };
    },
    async get(id) { const q = list.find((x) => x.id === id); if (!q) throw new Error('Savol topilmadi.'); return { ...q }; },
    async save(q) {
      guard();
      const prev = list;
      list = q.id ? list.map((x) => (x.id === q.id ? { ...q } : x)) : [{ ...q, id: newId() }, ...list];
      try { persist(); } catch (e) { list = prev; throw e; }
    },
    async remove(id) { guard(); list = list.filter((x) => x.id !== id); persist(); },
    async insertMany(items, onProgress) {
      guard();
      const fresh = [];
      onProgress?.(0, items.length);
      for (let i = 0; i < items.length; i += BATCH_SIZE) {
        fresh.push(...items.slice(i, i + BATCH_SIZE).map((q) => ({ ...q, id: newId() })));
        onProgress?.(Math.min(i + BATCH_SIZE, items.length), items.length);
        await sleep(0);
      }
      const prev = list;
      list = [...fresh, ...list];
      try { persist(); } catch (e) { list = prev; throw e; }
    },
    async clear() { guard(); list = []; persist(); },
    async exportAll(onProgress) { onProgress?.(list.length, list.length); return list.map((q) => ({ ...q })); },
  };
}

const repo = CLOUD ? createCloudRepo() : createLocalRepo();

/* =====================================================================
 * 9. UI YORDAMCHILARI
 * ===================================================================== */
function shuffle(arr) { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const fmtTime = (s) => { s = Math.max(0, Math.floor(s)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
const fmtNum = (n) => Number(n || 0).toLocaleString('ru-RU');
const fmtScore = (n) => String(Math.round(n * 10) / 10).replace('.', ',');
const lk = (L) => L.toLowerCase();

function useDebounced(value, ms) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}
const AppCtx = createContext({ openSimilar: () => {}, admin: false, notify: (_message: string, _type?: string) => {}, bump: () => {} });

function downloadFile(filename, data, mime) {
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function xlsxBlob(rows, sheetName) {
  const ws = XLSX.utils.json_to_sheet(rows, { header: COLUMNS });
  ws['!cols'] = COLUMNS.map((c) => ({ wch: c === 'savol' || c === 'izoh' ? 60 : c === 'rasm_url' ? 20 : c.startsWith('variant') ? 18 : 16 }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  return new Blob([XLSX.write(wb, { type: 'array', bookType: 'xlsx' })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
/** Rasmni siqib data URL ga aylantiradi (Ctrl+V skrinshot yoki fayl) */
async function compressImage(file, maxW = 1000) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Rasmni o‘qib bo‘lmadi.')); i.src = url; });
    const scale = Math.min(1, maxW / img.width);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.width * scale)); c.height = Math.max(1, Math.round(img.height * scale));
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    let out = c.toDataURL('image/webp', 0.82);
    if (!out.startsWith('data:image/webp')) out = c.toDataURL('image/jpeg', 0.85);
    return out;
  } finally { URL.revokeObjectURL(url); }
}

const Btn = ({ variant = 'primary', size, className, children, ...p }) => {
  const v = {
    primary: 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm shadow-emerald-900/20',
    cyan: 'bg-cyan-600 hover:bg-cyan-500 text-white',
    violet: 'bg-violet-600 hover:bg-violet-500 text-white',
    ghost: 'bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200',
    outline: 'border border-slate-300 dark:border-slate-700 hover:border-emerald-500 hover:text-emerald-700 dark:hover:text-emerald-300 text-slate-700 dark:text-slate-200 bg-white/60 dark:bg-slate-900/60',
    danger: 'bg-rose-600 hover:bg-rose-500 text-white',
  }[variant];
  return <button className={cx('inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition disabled:opacity-40 disabled:pointer-events-none focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400', size === 'sm' ? 'px-3 min-h-[38px] text-[14px]' : 'px-4 min-h-[44px] text-[15px]', v, className)} {...p}>{children}</button>;
};
const Card = ({ className, children }) => <div className={cx('rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm', className)}>{children}</div>;
const Label = ({ children }) => <span className="block text-[13px] font-semibold text-slate-500 dark:text-slate-400 mb-1.5">{children}</span>;
const inputCls = 'w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 min-h-[44px] text-[16px] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/60 focus:border-emerald-500';
const Spinner = ({ className }) => <Loader2 className={cx('animate-spin', className)} size={18} />;
const Select = ({ label, value, onChange, options, all = 'Barchasi', labels }) => (
  <label className="block">
    <Label>{label}</Label>
    <select className={inputCls} value={value} onChange={(e) => onChange(e.target.value)}>
      {all != null && <option value="">{all}</option>}
      {options.map((o) => <option key={o} value={o}>{labels?.[o] ?? o}</option>)}
    </select>
  </label>
);
const LevelBadge = ({ level }) => {
  const c = level === LEVELS[0] ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300'
    : level === LEVELS[1] ? 'bg-cyan-100 text-cyan-800 dark:bg-cyan-900/50 dark:text-cyan-300' : 'bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-300';
  return <span className={cx('inline-flex items-center rounded-full px-2.5 py-0.5 text-[13px] font-semibold whitespace-nowrap', c)}>{level}</span>;
};
const FormatBadge = ({ format }) => <span className={cx('inline-flex items-center rounded-full px-2.5 py-0.5 text-[13px] font-semibold whitespace-nowrap', FORMAT_COLOR[format])}>{FORMAT_SHORT[format] || format}</span>;
const MsBadge = () => <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 text-white px-2.5 py-0.5 text-[12.5px] font-semibold whitespace-nowrap"><Award size={13} /> MS</span>;
const Tag = ({ children }) => <span className="inline-flex items-center rounded-full bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 text-[13px] font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap">{children}</span>;

function ProgressBar({ done, total, label = 'Yuklanmoqda' }) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className="rounded-xl border border-cyan-300/60 dark:border-cyan-700/50 bg-cyan-50 dark:bg-cyan-950/30 p-4" role="status" aria-live="polite">
      <div className="flex items-center justify-between gap-2 mb-2 text-[15px] font-semibold text-cyan-800 dark:text-cyan-200">
        <span className="inline-flex items-center gap-2"><Spinner /> {label}: {fmtNum(done)} / {fmtNum(total)}...</span>
        <span className="tabular-nums">{pct}%</span>
      </div>
      <div className="h-3 rounded-full bg-white dark:bg-slate-800 overflow-hidden"><div className="h-full bg-gradient-to-r from-emerald-500 to-cyan-500 transition-[width] duration-300" style={{ width: `${pct}%` }} /></div>
    </div>
  );
}
function Modal({ open, title, children, onClose, actions, wide }) {
  useEffect(() => {
    if (!open) return undefined;
    const h = (e) => e.key === 'Escape' && onClose && onClose();
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center p-3 sm:p-4 bg-slate-950/60 backdrop-blur-sm overflow-y-auto" onClick={onClose}>
      <div className={cx('w-full rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-5 sm:p-6 shadow-2xl my-6', wide ? 'max-w-3xl' : 'max-w-md')} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="flex items-start justify-between gap-3 mb-3"><h3 className="text-xl font-bold">{title}</h3>{wide && <button aria-label="Yopish" onClick={onClose} className="w-10 h-10 grid place-items-center rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"><X size={18} /></button>}</div>
        <div className="text-slate-600 dark:text-slate-300 mb-5">{children}</div>
        {actions && <div className="flex flex-wrap justify-end gap-2">{actions}</div>}
      </div>
    </div>
  );
}
function Toast({ toast }) {
  if (!toast) return null;
  return (
    <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[60] max-w-[92vw]">
      <div className={cx('rounded-xl px-4 py-3 shadow-xl text-white font-medium flex items-center gap-2', toast.type === 'error' ? 'bg-rose-600' : 'bg-slate-900 dark:bg-emerald-700')}>
        {toast.type === 'error' ? <XCircle size={18} /> : <CheckCircle2 size={18} />}{toast.msg}
      </div>
    </div>
  );
}

/* ---------- Statistika va filtr ---------- */
const EMPTY_FILTER = { bolim: '', mavzu: '', turi: '', qiyinlik: '', format: '' };
const statMatch = (r, f) => (!f.bolim || r.bolim === f.bolim) && (!f.mavzu || r.mavzu === f.mavzu) && (!f.turi || r.turi === f.turi) && (!f.qiyinlik || r.qiyinlik === f.qiyinlik) && (!f.format || r.savol_formati === f.format);
const countFor = (stats, f, key = 'n') => stats.reduce((s, r) => s + (statMatch(r, f) ? r[key] : 0), 0);
function topicOptions(stats, bolim) {
  const set = new Set(bolim ? TOPICS[bolim] || [] : Object.values(TOPICS).flat());
  stats.forEach((r) => { if (!bolim || r.bolim === bolim) set.add(r.mavzu); });
  return [...set].filter(Boolean);
}
function useStats(version) {
  const [stats, setStats] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    repo.stats().then((s) => { if (alive) { setStats(s); setError(''); } }).catch((e) => { if (alive) { setError(e.message); setStats((p) => p || []); } });
    return () => { alive = false; };
  }, [version]);
  return { stats, error };
}
function FilterPanel({ stats, filter, setFilter, showFormat = true, lockedSection = '' }) {
  const activeBolim = lockedSection || filter.bolim;
  const topics = useMemo(() => topicOptions(stats, activeBolim), [stats, activeBolim]);
  const cols = (lockedSection ? 0 : 1) + (showFormat ? 4 : 3);
  return (
    <div className={cx('grid gap-3 grid-cols-1 sm:grid-cols-2', cols === 5 ? 'lg:grid-cols-5' : cols === 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3')}>
      {!lockedSection && <Select label="Bo‘lim" value={filter.bolim} onChange={(v) => setFilter({ ...filter, bolim: v, mavzu: '' })} options={SECTIONS} />}
      <Select label="Mavzu" value={filter.mavzu} onChange={(v) => setFilter({ ...filter, mavzu: v })} options={topics} />
      <Select label="Savol turi" value={filter.turi} onChange={(v) => setFilter({ ...filter, turi: v })} options={TYPES} />
      <Select label="Qiyinlik darajasi" value={filter.qiyinlik} onChange={(v) => setFilter({ ...filter, qiyinlik: v })} options={LEVELS} />
      {showFormat && <Select label="Savol formati" value={filter.format} onChange={(v) => setFilter({ ...filter, format: v })} options={FORMATS} labels={FORMAT_LABEL} />}
    </div>
  );
}

/* =====================================================================
 * 10. SAVOL KARTASI — 4 format uchun yagona komponent
 *     mode: 'practice' | 'exam' | 'review' | 'preview'
 * ===================================================================== */
function OptionButton({ L, text, state, onClick, disabled, compact }) {
  const s = {
    idle: 'border-slate-200 dark:border-slate-700 hover:border-emerald-400 hover:bg-emerald-50/60 dark:hover:bg-emerald-950/30',
    picked: 'border-cyan-500 bg-cyan-50 dark:bg-cyan-950/40 ring-1 ring-cyan-500',
    correct: 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/50 ring-1 ring-emerald-500',
    wrong: 'border-rose-500 bg-rose-50 dark:bg-rose-950/40 ring-1 ring-rose-500',
    dim: 'border-slate-200 dark:border-slate-800 opacity-60',
  }[state];
  const badge = { idle: 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300', picked: 'bg-cyan-600 text-white', correct: 'bg-emerald-600 text-white', wrong: 'bg-rose-600 text-white', dim: 'bg-slate-100 dark:bg-slate-800 text-slate-400' }[state];
  return (
    <button type="button" disabled={disabled} onClick={onClick} className={cx('w-full text-left flex items-start gap-3 rounded-xl border-2 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400', compact ? 'p-2 min-h-[44px]' : 'p-3 min-h-[52px]', s, disabled && 'cursor-default')}>
      <span className={cx('flex-none w-8 h-8 rounded-lg grid place-items-center font-bold', badge)}>{L}</span>
      <span className="pt-1 text-[16px] leading-snug flex-1"><ChemText text={text} /></span>
      {state === 'correct' && <CheckCircle2 className="flex-none mt-1.5 text-emerald-600" size={20} />}
      {state === 'wrong' && <XCircle className="flex-none mt-1.5 text-rose-600" size={20} />}
    </button>
  );
}
const Explanation = ({ text, title = 'Nazariy izoh' }) => (
  <div className="mt-4 rounded-xl border border-amber-300/60 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-950/30 p-4">
    <div className="flex items-center gap-2 font-bold text-amber-800 dark:text-amber-300 mb-1"><Lightbulb size={18} /> {title}</div>
    <div className="text-[15.5px] leading-relaxed text-slate-700 dark:text-slate-200"><ChemText text={text || 'Izoh kiritilmagan.'} /></div>
  </div>
);
const QuestionImage = ({ src }) => { const s = safeImg(src); return s ? <img src={s} alt="Savol rasmi" loading="lazy" className="my-3 max-h-[380px] max-w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white" /> : null; };

function QuestionCard({ q, number, mode, value, onChange, revealed, onReveal, self, onSelf, hideSimilar }) {
  const { openSimilar } = useContext(AppCtx);
  const isPrev = mode === 'preview';
  const show = isPrev || !!revealed || (mode === 'review' && revealed === undefined);
  const score = grade(q, value, self), max = maxScore(q);
  const matching = q.format === 'moslashtirish' ? parseMatching(q.savol) : null;
  const key = q.format === 'moslashtirish' ? String(q.togri).split(',') : [];
  const mv = Array.isArray(value) ? value : [null, null, null];
  const [draft, setDraft] = useState('');

  return (
    <div>
      <div className="flex flex-wrap items-center gap-1.5 mb-3">
        {number != null && <span className="font-bold text-emerald-700 dark:text-emerald-400 mr-1">{number}-savol</span>}
        <FormatBadge format={q.format} />{q.ms && <MsBadge />}<Tag>{q.bolim}</Tag><Tag>{q.mavzu}</Tag><LevelBadge level={q.qiyinlik} />
        {!hideSimilar && !isPrev && mode !== 'exam' && (
          <button type="button" onClick={() => openSimilar(q)} className="ml-auto inline-flex items-center gap-1.5 rounded-lg px-2.5 min-h-[36px] text-[13.5px] font-semibold text-violet-700 dark:text-violet-300 hover:bg-violet-50 dark:hover:bg-violet-950/40">
            <Wand2 size={15} /> O‘xshash savol tuzish
          </button>
        )}
      </div>

      <div className="text-[18px] sm:text-[20px] font-semibold leading-snug mb-2"><ChemText text={matching ? matching.context : q.savol} /></div>
      <QuestionImage src={q.rasm} />

      {q.format === 'yopiq' && (
        <div className="grid gap-2.5 mt-4">
          {L4.map((L) => {
            let state = 'idle';
            if (isPrev) state = L === q.togri ? 'correct' : 'idle';
            else if (show) state = L === q.togri ? 'correct' : L === value ? 'wrong' : 'dim';
            else if (value === L) state = 'picked';
            return <OptionButton key={L} L={L} text={q[lk(L)]} state={state} disabled={show} onClick={() => { onChange?.(L); if (mode === 'practice') onReveal?.(); }} />;
          })}
        </div>
      )}

      {q.format === 'moslashtirish' && (
        <div className="mt-4 grid gap-4">
          <div className="grid sm:grid-cols-2 gap-2">
            {L6.map((L) => <div key={L} className="flex gap-2 items-start rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2"><b className="text-violet-700 dark:text-violet-300 w-5">{L})</b><span className="flex-1"><ChemText text={q[lk(L)]} /></span></div>)}
          </div>
          <div className="grid gap-2.5">
            {matching.items.map((item, k) => (
              <div key={k} className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3">
                <div className="font-semibold mb-2"><span className="text-violet-700 dark:text-violet-300">{k + 1})</span> <ChemText text={item} /></div>
                <div className="flex flex-wrap gap-1.5">
                  {L6.map((L) => {
                    const picked = mv[k] === L, right = key[k] === L;
                    let c = 'border-slate-300 dark:border-slate-700 hover:border-violet-500';
                    if (isPrev) c = right ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-slate-300 dark:border-slate-700 opacity-60';
                    else if (show) c = right ? 'bg-emerald-600 border-emerald-600 text-white' : picked ? 'bg-rose-600 border-rose-600 text-white' : 'border-slate-200 dark:border-slate-800 opacity-50';
                    else if (picked) c = 'bg-violet-600 border-violet-600 text-white';
                    return <button type="button" key={L} disabled={show} aria-label={`${k + 1}-band: ${L}`} onClick={() => { const n = [...mv]; n[k] = L; onChange?.(n); }} className={cx('w-11 h-11 rounded-xl border-2 font-bold transition', c)}>{L}</button>;
                  })}
                </div>
              </div>
            ))}
          </div>
          {mode === 'practice' && !show && <Btn variant="violet" className="justify-self-start" disabled={!isAnswered(q, value)} onClick={onReveal}><CheckCircle2 size={18} /> Tekshirish</Btn>}
        </div>
      )}

      {q.format === 'ochiq' && (
        <div className="mt-4">
          {isPrev ? <div className="rounded-xl border-2 border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-3 font-semibold">To‘g‘ri javob: <ChemText text={q.togri.split('|').join('  yoki  ')} /></div> : (
            <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (mode === 'practice' && isAnswered(q, value)) onReveal?.(); }}>
              <input aria-label="Javobingiz" disabled={show} value={value ?? ''} onChange={(e) => onChange?.(e.target.value)} placeholder="Javobingizni kiriting (masalan: 45,2)" className={cx(inputCls, 'flex-1 min-w-[200px] text-[18px] font-semibold', show && (score ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40' : 'border-rose-500 bg-rose-50 dark:bg-rose-950/40'))} />
              {mode === 'practice' && !show && <Btn type="submit" variant="cyan" disabled={!isAnswered(q, value)}><CheckCircle2 size={18} /> Tekshirish</Btn>}
            </form>
          )}
          {show && !isPrev && !score && <div className="mt-2 font-semibold text-emerald-700 dark:text-emerald-400">To‘g‘ri javob: <ChemText text={q.togri.split('|')[0]} /></div>}
          {!show && <p className="text-[13px] text-slate-500 mt-1.5">Bo‘sh joy va vergul/nuqta farqi hisobga olinmaydi: 45,2 = 45.2</p>}
        </div>
      )}

      {q.format === 'yozma' && (
        <div className="mt-4">
          {!isPrev && (
            <>
              <Label>Yechimingiz (qoralama)</Label>
              <textarea rows={mode === 'exam' ? 8 : 5} value={value ?? (mode === 'practice' ? draft : '')} readOnly={mode === 'review'}
                onChange={(e) => (onChange ? onChange(e.target.value) : setDraft(e.target.value))}
                placeholder="Reaksiya tenglamalari va hisoblashlarni shu yerga yozing…" className={cx(inputCls, 'py-2 font-mono text-[15px]')} />
            </>
          )}
          {(mode === 'practice' || mode === 'review') && !show && <Btn variant="outline" className="mt-3" onClick={onReveal}><Eye size={18} /> Namuna yechimni ko‘rish</Btn>}
        </div>
      )}

      {show && !isPrev && (
        <div className={cx('mt-4 flex flex-wrap items-center gap-2 font-bold', q.format === 'yozma' ? 'text-slate-700 dark:text-slate-200' : score === max ? 'text-emerald-600' : score > 0 ? 'text-amber-600' : 'text-rose-600')}>
          {q.format === 'yozma' ? null : score === max ? <><CheckCircle2 size={18} /> To‘g‘ri javob!</>
            : q.format === 'moslashtirish' ? <><XCircle size={18} /> {score} / 3 band to‘g‘ri. To‘g‘ri javob: {key.map((l, i) => `${i + 1}–${l}`).join(', ')}</>
              : q.format === 'yopiq' ? <><XCircle size={18} /> {value ? 'Noto‘g‘ri.' : 'Javob berilmagan.'} To‘g‘ri javob: {q.togri}</> : <><XCircle size={18} /> {value ? 'Noto‘g‘ri.' : 'Javob berilmagan.'}</>}
        </div>
      )}
      {show && <Explanation text={q.izoh} title={q.format === 'yozma' ? 'Namuna yechim' : 'Nazariy izoh'} />}
      {show && !isPrev && q.format === 'yozma' && onSelf && (
        <div className="mt-3 rounded-xl border border-slate-200 dark:border-slate-700 p-3">
          <div className="text-[14px] font-semibold mb-2">O‘zingizni baholang: namuna yechim bilan solishtiring (har bir band — 1 ball)</div>
          <div className="flex flex-wrap gap-1.5">
            {Array.from({ length: max + 1 }, (_, k) => <button type="button" key={k} onClick={() => onSelf(k)} className={cx('min-w-[44px] h-11 px-3 rounded-xl border-2 font-bold', self === k ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-slate-300 dark:border-slate-700 hover:border-emerald-500')}>{k}</button>)}
            <span className="self-center text-[14px] text-slate-500 ml-1">/ {max} ball</span>
          </div>
        </div>
      )}
    </div>
  );
}

/* =====================================================================
 * 11. O'QUVCHI REJIMI: mashq, imtihon, natija, Milliy Sertifikat
 * ===================================================================== */
function Practice({ list, onExit }) {
  const [i, setI] = useState(0);
  const [vals, setVals] = useState({});
  const [rev, setRev] = useState({});
  const [self, setSelf] = useState({});
  const q = list[i];
  const checked = list.filter((x) => rev[x.id] && x.format !== 'yozma');
  const right = checked.reduce((s, x) => s + (grade(x, vals[x.id]) === maxScore(x) ? 1 : 0), 0);
  useEffect(() => {
    const h = (e) => {
      if (e.target.closest('input,textarea,select')) return;
      if (e.key === 'ArrowRight') setI((v) => Math.min(list.length - 1, v + 1));
      if (e.key === 'ArrowLeft') setI((v) => Math.max(0, v - 1));
      const cur = list[i], L = e.key.toUpperCase();
      if (cur.format === 'yopiq' && L4.includes(L) && !rev[cur.id]) { setVals((v) => ({ ...v, [cur.id]: L })); setRev((r) => ({ ...r, [cur.id]: true })); }
    };
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  }, [i, list, rev]);
  return (
    <div className="max-w-3xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <Btn variant="ghost" onClick={onExit}><ChevronLeft size={18} /> Orqaga</Btn>
        <div className="flex gap-2 text-[14px] font-semibold">
          <span className="rounded-full bg-emerald-100 dark:bg-emerald-900/40 text-emerald-800 dark:text-emerald-300 px-3 py-1">To‘g‘ri: {right}</span>
          <span className="rounded-full bg-rose-100 dark:bg-rose-900/40 text-rose-800 dark:text-rose-300 px-3 py-1">Xato: {checked.length - right}</span>
        </div>
      </div>
      <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden mb-4"><div className="h-full bg-gradient-to-r from-emerald-500 to-cyan-500 transition-all" style={{ width: `${((i + 1) / list.length) * 100}%` }} /></div>
      <Card className="p-5 sm:p-7">
        <div className="text-[14px] text-slate-500 mb-2">{i + 1} / {list.length}</div>
        <QuestionCard key={q.id} q={q} mode="practice" value={vals[q.id]} onChange={(v) => setVals({ ...vals, [q.id]: v })}
          revealed={!!rev[q.id]} onReveal={() => setRev({ ...rev, [q.id]: true })} self={self[q.id]} onSelf={(v) => setSelf({ ...self, [q.id]: v })} />
        <div className="flex justify-between gap-2 mt-6">
          <Btn variant="outline" disabled={i === 0} onClick={() => setI(i - 1)}><ChevronLeft size={18} /> Oldingi</Btn>
          {i < list.length - 1 ? <Btn onClick={() => setI(i + 1)}>Keyingi <ChevronRight size={18} /></Btn> : <Btn variant="cyan" onClick={onExit}><CheckCircle2 size={18} /> Yakunlash</Btn>}
        </div>
      </Card>
      <p className="text-center text-[13px] text-slate-500 mt-3">Klaviatura: A–D — yopiq testga javob, ← → — savollar orasida o‘tish</p>
    </div>
  );
}

function Exam({ list, minutes, title, startNumber = 1, onFinish, onExit }) {
  const total = minutes * 60;
  const [start] = useState(() => Date.now());
  const [now, setNow] = useState(Date.now());
  const [i, setI] = useState(0);
  const [ans, setAns] = useState({});
  const [flags, setFlags] = useState({});
  const [confirm, setConfirm] = useState(false);
  const done = useRef(false);
  const left = total - (now - start) / 1000;
  const finish = useCallback(() => {
    if (done.current) return;
    done.current = true; setConfirm(false);
    onFinish({ answers: ans, spent: Math.min(total, (Date.now() - start) / 1000), total });
    window.scrollTo({ top: 0 });
  }, [ans, start, total, onFinish]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t); }, []);
  useEffect(() => { if (left <= 0) finish(); }, [left, finish]);
  const q = list[i];
  const answered = list.filter((x) => isAnswered(x, ans[x.id])).length;
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_330px] items-start">
      <Card className="p-5 sm:p-7">
        <div className="flex items-center justify-between gap-2 mb-3">
          <div className="text-[14px] font-semibold text-slate-500">{title}</div>
          <button onClick={() => setFlags({ ...flags, [q.id]: !flags[q.id] })} className={cx('inline-flex items-center gap-1.5 rounded-lg px-3 min-h-[40px] text-[14px] font-semibold border transition', flags[q.id] ? 'border-amber-500 bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300' : 'border-slate-300 dark:border-slate-700 text-slate-500 hover:text-amber-600')}>
            <Flag size={16} /> {flags[q.id] ? 'Belgilangan' : 'Belgilash'}
          </button>
        </div>
        <QuestionCard key={q.id} q={q} number={startNumber + i} mode="exam" value={ans[q.id]} onChange={(v) => setAns((a) => ({ ...a, [q.id]: v }))} />
        <div className="flex justify-between gap-2 mt-6">
          <Btn variant="outline" disabled={i === 0} onClick={() => setI(i - 1)}><ChevronLeft size={18} /> Oldingi</Btn>
          {i < list.length - 1 ? <Btn onClick={() => setI(i + 1)}>Keyingi <ChevronRight size={18} /></Btn> : <Btn variant="cyan" onClick={() => setConfirm(true)}>Imtihonni yakunlash</Btn>}
        </div>
      </Card>
      <Card className="p-5 lg:sticky lg:top-24">
        <div className={cx('flex items-center justify-center gap-2 rounded-xl py-3 mb-4 text-[30px] font-extrabold tabular-nums', left < 300 ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300 animate-pulse' : 'bg-slate-900 text-emerald-300 dark:bg-slate-950')}>
          <Timer size={26} /> {fmtTime(left)}
        </div>
        <div className="flex justify-between text-[14px] text-slate-500 mb-2"><span>Javob berildi: <b className="text-slate-800 dark:text-slate-100">{answered}</b> / {list.length}</span><span className="inline-flex items-center gap-1"><Flag size={14} className="text-amber-500" /> {Object.values(flags).filter(Boolean).length}</span></div>
        <div className="grid grid-cols-6 sm:grid-cols-8 lg:grid-cols-6 gap-1.5 max-h-[320px] overflow-y-auto p-0.5">
          {list.map((x, k) => (
            <button key={x.id} onClick={() => setI(k)} aria-label={`${startNumber + k}-savol`} title={FORMAT_SHORT[x.format]}
              className={cx('relative h-10 rounded-lg text-[14px] font-bold border transition', k === i ? 'ring-2 ring-cyan-500 border-cyan-500' : 'border-transparent',
                isAnswered(x, ans[x.id]) ? 'bg-emerald-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700',
                x.format !== 'yopiq' && !isAnswered(x, ans[x.id]) && 'underline decoration-2 decoration-violet-500 underline-offset-2')}>
              {startNumber + k}{flags[x.id] && <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-amber-500 border-2 border-white dark:border-slate-900" />}
            </button>
          ))}
        </div>
        <Btn variant="cyan" className="w-full mt-4" onClick={() => setConfirm(true)}><CheckCircle2 size={18} /> Imtihonni yakunlash</Btn>
        <Btn variant="ghost" className="w-full mt-1" onClick={onExit}>Chiqish (natija saqlanmaydi)</Btn>
      </Card>
      <Modal open={confirm} title="Imtihonni yakunlaysizmi?" onClose={() => setConfirm(false)}
        actions={<><Btn variant="outline" onClick={() => setConfirm(false)}>Davom etish</Btn><Btn variant="cyan" onClick={finish}>Ha, yakunlash</Btn></>}>
        {list.length - answered > 0 ? <>Siz hali <b>{list.length - answered} ta</b> savolga javob bermadingiz.</> : 'Barcha savollarga javob berdingiz.'}
      </Modal>
    </div>
  );
}

function ResultView({ title, list, answers, spent, total, startNumber = 1, dtm, prev, nextLabel, onNext, onExit }) {
  const [self, setSelf] = useState({});
  const [rev, setRev] = useState({});
  const [showAll, setShowAll] = useState(false);
  const rows = list.map((q) => ({ q, s: grade(q, answers[q.id], self[q.id]), m: maxScore(q) }));
  const score = rows.reduce((a, r) => a + r.s, 0), max = rows.reduce((a, r) => a + r.m, 0);
  const pct = max ? Math.round((score / max) * 100) : 0;
  const byFormat = FORMATS.map((f) => { const rs = rows.filter((r) => r.q.format === f); return { f, n: rs.length, s: rs.reduce((a, r) => a + r.s, 0), m: rs.reduce((a, r) => a + r.m, 0) }; }).filter((x) => x.n);
  const wrong = rows.filter((r) => r.q.format === 'yozma' || r.s < r.m);
  const review = showAll ? rows : wrong;
  const hasWritten = rows.some((r) => r.q.format === 'yozma');
  const R = 52, C = 2 * Math.PI * R;
  const grand = prev ? { s: prev.score + score, m: prev.max + max } : null;
  return (
    <div className="max-w-3xl mx-auto">
      <Card className="p-6 sm:p-8 mb-5">
        <div className="text-[14px] font-semibold text-slate-500 mb-3">{title}</div>
        <div className="flex flex-col sm:flex-row items-center gap-6">
          <svg width="140" height="140" viewBox="0 0 140 140" className="flex-none">
            <circle cx="70" cy="70" r={R} fill="none" strokeWidth="14" className="stroke-slate-200 dark:stroke-slate-800" />
            <circle cx="70" cy="70" r={R} fill="none" strokeWidth="14" strokeLinecap="round" stroke="url(#natija)" strokeDasharray={`${(C * pct) / 100} ${C}`} transform="rotate(-90 70 70)" />
            <defs><linearGradient id="natija"><stop offset="0" stopColor="#10b981" /><stop offset="1" stopColor="#06b6d4" /></linearGradient></defs>
            <text x="70" y="78" textAnchor="middle" className="fill-slate-900 dark:fill-white" style={{ font: '800 30px Manrope, sans-serif' }}>{pct}%</text>
          </svg>
          <div className="flex-1 w-full">
            <h2 className="text-[30px] font-extrabold leading-tight mb-3 text-center sm:text-left">{fmtScore(score)} / {max} ball</h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-center mb-2">
              <div className="rounded-xl bg-slate-100 dark:bg-slate-800 p-2"><div className="text-[13px] text-slate-500">Sarflangan vaqt</div><div className="font-bold tabular-nums">{fmtTime(spent)}</div></div>
              <div className="rounded-xl bg-slate-100 dark:bg-slate-800 p-2"><div className="text-[13px] text-slate-500">Ajratilgan</div><div className="font-bold tabular-nums">{fmtTime(total)}</div></div>
              {dtm && <div className="rounded-xl bg-slate-100 dark:bg-slate-800 p-2"><div className="text-[13px] text-slate-500">Taxminiy DTM ball</div><div className="font-bold">{fmtScore(score * 3.1)}</div></div>}
            </div>
            <div className="grid gap-1 text-[14px]">
              {byFormat.map((b) => <div key={b.f} className="flex justify-between border-b border-slate-100 dark:border-slate-800 py-1"><span>{FORMAT_LABEL[b.f]} ({b.n} ta)</span><b className="tabular-nums">{fmtScore(b.s)} / {b.m}</b></div>)}
            </div>
            {dtm && <p className="text-[12.5px] text-slate-500 mt-2">Taxminiy DTM ball: asosiy fan sifatida har bir to‘g‘ri javob uchun 3,1 ball.</p>}
            {hasWritten && <p className="text-[12.5px] text-slate-500 mt-2">Yozma savollar ballini quyida namuna yechim bilan solishtirib o‘zingiz qo‘yasiz.</p>}
            {!dtm && <p className="text-[12.5px] text-slate-500 mt-1">Bu taxminiy mashq natijasi (har bir band — 1 ball), rasmiy Milliy Sertifikat bali emas.</p>}
          </div>
        </div>
        {grand && (
          <div className="mt-5 rounded-xl bg-gradient-to-r from-emerald-600 to-cyan-700 text-white p-4 flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold inline-flex items-center gap-2"><Trophy size={18} /> Umumiy natija (1-qism + 2-qism)</span>
            <span className="text-[24px] font-extrabold">{fmtScore(grand.s)} / {grand.m} · {grand.m ? Math.round((grand.s / grand.m) * 100) : 0}%</span>
          </div>
        )}
        <div className="flex flex-wrap gap-2 mt-5">
          {onNext && <Btn variant="cyan" onClick={() => onNext({ score, max })}>{nextLabel} <ChevronRight size={18} /></Btn>}
          <Btn variant="outline" onClick={onExit}><RotateCcw size={18} /> Bosh sahifaga</Btn>
        </div>
      </Card>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <h3 className="text-[22px] font-bold">{showAll ? 'Barcha savollar tahlili' : `Xatolar tahlili (${wrong.length})`}</h3>
        <Btn variant="outline" onClick={() => setShowAll(!showAll)}>{showAll ? 'Faqat xatolar' : 'Barchasini ko‘rish'}</Btn>
      </div>
      {review.length === 0 && <Card className="p-6 text-center text-emerald-700 dark:text-emerald-400 font-semibold">Ajoyib! Birorta ham xato yo‘q.</Card>}
      <div className="grid gap-4">
        {review.map(({ q }) => (
          <Card key={q.id} className="p-5">
            <QuestionCard q={q} number={startNumber + list.indexOf(q)} mode="review" value={answers[q.id]}
              revealed={q.format !== 'yozma' || !!rev[q.id]} onReveal={() => setRev({ ...rev, [q.id]: true })}
              self={self[q.id]} onSelf={(v) => setSelf({ ...self, [q.id]: v })} />
          </Card>
        ))}
      </div>
    </div>
  );
}

function MsFlow({ onlyPart2, onExit, notify }) {
  const [stage, setStage] = useState('loading');
  const [p1, setP1] = useState([]);
  const [p2, setP2] = useState([]);
  const [r1, setR1] = useState(null);
  const [r2, setR2] = useState(null);
  const [sum1, setSum1] = useState(null);
  const [short, setShort] = useState('');
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const opt = (format) => ({ format, preferNational: true });
        const [y, m, o, w] = await Promise.all([
          onlyPart2 ? [] : repo.random({}, MS_PLAN.yopiq, opt('yopiq')),
          onlyPart2 ? [] : repo.random({}, MS_PLAN.moslashtirish, opt('moslashtirish')),
          onlyPart2 ? [] : repo.random({}, MS_PLAN.ochiq, opt('ochiq')),
          repo.random({}, MS_PLAN.yozma, opt('yozma')),
        ]);
        if (!alive) return;
        const miss = [];
        if (!onlyPart2) { if (y.length < MS_PLAN.yopiq) miss.push(`yopiq: ${y.length}/32`); if (m.length < 3) miss.push(`moslashtirish: ${m.length}/3`); if (o.length < 5) miss.push(`ochiq: ${o.length}/5`); }
        if (w.length < 3) miss.push(`yozma: ${w.length}/3`);
        setShort(miss.join(', '));
        setP1([...y, ...m, ...o]); setP2(w);
        setStage(onlyPart2 ? (w.length ? 'p2' : 'empty') : y.length + m.length + o.length ? 'p1' : 'empty');
      } catch (e) { notify(e.message, 'error'); onExit(); }
    })();
    return () => { alive = false; };
  }, [onlyPart2, notify, onExit]);

  if (stage === 'loading') return <div className="grid place-items-center py-24"><Spinner className="text-emerald-600" /></div>;
  if (stage === 'empty') return <Card className="p-8 text-center"><p className="mb-4">Bazada Milliy Sertifikat uchun yetarli savol yo‘q.</p><Btn onClick={onExit}>Orqaga</Btn></Card>;
  const banner = short && (stage === 'p1' || stage === 'p2') ? <div className="mb-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 p-3 text-[14px]">Bazada savollar yetarli emas ({short}) — imtihon mavjud savollar bilan o‘tkaziladi.</div> : null;
  if (stage === 'p1') return <>{banner}<Exam list={p1} minutes={MS_PLAN.part1Min} title="Milliy Sertifikat · 1-qism (1–40), 100 daqiqa" onFinish={(r) => { setR1(r); setStage('r1'); }} onExit={onExit} /></>;
  if (stage === 'r1') return <ResultView title="Milliy Sertifikat · 1-qism natijasi" list={p1} {...r1} nextLabel={p2.length ? '2-qism: Yozma ishni boshlash (80 daqiqa)' : null} onNext={p2.length ? (s) => { setSum1(s); setStage('p2'); window.scrollTo({ top: 0 }); } : null} onExit={onExit} />;
  if (stage === 'p2') return <>{banner}<Exam list={p2} minutes={MS_PLAN.part2Min} startNumber={41} title="Milliy Sertifikat · 2-qism, yozma ish (41–43), 80 daqiqa" onFinish={(r) => { setR2(r); setStage('r2'); }} onExit={onExit} /></>;
  return <ResultView title="Milliy Sertifikat · 2-qism (yozma) natijasi" list={p2} {...r2} startNumber={41} prev={sum1} onExit={onExit} />;
}

function Molecule() {
  const atoms = [[300, 110, 34, '#10b981'], [190, 70, 22, '#e2e8f0'], [205, 190, 22, '#e2e8f0'], [420, 70, 26, '#06b6d4'], [430, 180, 26, '#06b6d4'], [520, 120, 18, '#e2e8f0']];
  const bonds = [[0, 1], [0, 2], [0, 3], [0, 4], [3, 5], [4, 5]];
  return (
    <svg className="absolute right-[-60px] top-1/2 -translate-y-1/2 w-[620px] max-w-none opacity-40 sm:opacity-90 pointer-events-none" viewBox="150 20 420 220" aria-hidden="true">
      <defs>{atoms.map((a, k) => <radialGradient key={k} id={`atom${k}`} cx="35%" cy="30%" r="70%"><stop offset="0" stopColor="#fff" stopOpacity=".9" /><stop offset=".35" stopColor={a[3]} /><stop offset="1" stopColor={a[3]} stopOpacity=".55" /></radialGradient>)}</defs>
      {bonds.map(([p, r], k) => <line key={k} x1={atoms[p][0]} y1={atoms[p][1]} x2={atoms[r][0]} y2={atoms[r][1]} stroke="#94a3b8" strokeOpacity=".5" strokeWidth="7" strokeLinecap="round" />)}
      {atoms.map((a, k) => <circle key={k} cx={a[0]} cy={a[1]} r={a[2]} fill={`url(#atom${k})`} />)}
    </svg>
  );
}

function StudentView({ version }) {
  const { notify } = useContext(AppCtx);
  const { stats, error } = useStats(version);
  const [tab, setTab] = useState('mashq');
  const [filter, setFilter] = useState(EMPTY_FILTER);
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState('');
  const st = stats || [];
  const totalAll = countFor(st, EMPTY_FILTER);
  const special = SPECIAL_TABS[tab] || null;
  const dtmFilter = { ...filter, format: 'yopiq' };
  const activeFilter = tab === 'dtm' ? dtmFilter : special ? { ...filter, bolim: special.bolim } : filter;
  const pool = countFor(st, activeFilter);
  const hasFilter = Object.entries(filter).some(([k, v]) => (!special || k !== 'bolim') && Boolean(v));
  const msAvail = Object.fromEntries(FORMATS.map((f) => [f, countFor(st, { ...EMPTY_FILTER, format: f })]));
  const msMarked = Object.fromEntries(FORMATS.map((f) => [f, countFor(st, { ...EMPTY_FILTER, format: f }, 'n_ms')]));
  const exit = useCallback(() => { setSession(null); window.scrollTo({ top: 0 }); }, []);

  const selectTab = (id) => {
    setTab(id);
    setFilter((f) => ({ ...f, bolim: SPECIAL_TABS[id] ? '' : f.bolim, mavzu: '' }));
  };

  const start = async (kind) => {
    setLoading(kind);
    try {
      const list = kind === 'dtm'
        ? await repo.random(dtmFilter, DTM_PLAN.count)
        : await repo.random(activeFilter, PRACTICE_LIMIT);
      if (!list.length) throw new Error('Filtrga mos savol topilmadi.');
      setSession({ kind, list }); window.scrollTo({ top: 0 });
    } catch (e) { notify(e.message, 'error'); }
    setLoading('');
  };
  if (session?.kind === 'practice') return <Practice list={session.list} onExit={exit} />;
  if (session?.kind === 'dtm') {
    if (session.result) return <ResultView title={`DTM imtihon natijasi (${session.list.length} savol)`} list={session.list} {...session.result} dtm onExit={exit} />;
    return <Exam list={session.list} minutes={DTM_PLAN.minutes} title={`DTM imtihon · ${session.list.length} savol · ${DTM_PLAN.minutes} daqiqa`} onFinish={(r) => setSession((s) => ({ ...s, result: r }))} onExit={exit} />;
  }
  if (session?.kind === 'ms') return <MsFlow onlyPart2={session.onlyPart2} onExit={exit} notify={notify} />;

  const TabBtn = ({ id, icon, children }) => (
    <button type="button" onClick={() => selectTab(id)} className={cx('w-full inline-flex items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 min-h-[48px] font-semibold text-[14px] leading-tight transition text-center', tab === id ? 'bg-white dark:bg-slate-800 shadow text-emerald-700 dark:text-emerald-300' : 'text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-800/60')}>{icon}<span>{children}</span></button>
  );
  return (
    <div>
      <section className="relative overflow-hidden rounded-3xl bg-slate-900 text-white p-6 sm:p-10 mb-6">
        <Molecule />
        <div className="relative max-w-xl">
          <h1 className="text-[34px] sm:text-[46px] font-extrabold leading-[1.05] tracking-tight mb-3" style={{ textWrap: 'balance' }}>Kimyodan DTM va Milliy Sertifikatga tayyorlaning</h1>
          <p className="text-slate-300 text-[17px] mb-5">Bazada {stats ? <b className="text-emerald-300">{fmtNum(totalAll)}</b> : <Spinner className="inline text-emerald-300" />} ta savol: yopiq, moslashtirish, ochiq va yozma formatlarda.</p>
          <div className="flex flex-wrap gap-2 text-[15px] text-cyan-100">
            {['MgSO4*7H2O', '^57Fe', '1s2 2s2 2p6', 'N_A', 'SO4^2-'].map((t) => <span key={t} className="rounded-lg bg-white/10 px-2.5 py-1">{formatChemistry(t)}</span>)}
            <span className="rounded-lg bg-white/10 px-2.5 py-1 inline-flex items-center"><Ring name="benzene" className="!h-[1.6em]" /></span>
          </div>
        </div>
      </section>
      {error && <div className="mb-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 p-3 font-medium">{error}</div>}

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-1 rounded-2xl bg-slate-200/70 dark:bg-slate-900 p-1 mb-5" role="tablist">
        <TabBtn id="mashq" icon={<GraduationCap size={18} />}>Mashq rejimi</TabBtn>
        <TabBtn id="dtm" icon={<Clock size={18} />}>DTM Imtihon</TabBtn>
        <TabBtn id="ms" icon={<Award size={18} />}>Milliy Sertifikat</TabBtn>
        <TabBtn id="kitob" icon={<BookOpen size={18} />}>Kitob testlari</TabBtn>
        <TabBtn id="chokma" icon={<FlaskConical size={18} />}>Cho‘kmalar va ranglar</TabBtn>
        <TabBtn id="nomlar" icon={<Atom size={18} />}>Moddalar nomi</TabBtn>
      </div>

      {tab !== 'ms' && (
        <Card className="p-5 sm:p-6 mb-5">
          <div className="flex items-center justify-between gap-2 mb-4">
            <h2 className="text-[20px] font-bold flex items-center gap-2"><Filter size={20} className="text-emerald-600" /> {special ? `${special.title} — saralash` : 'Testlarni saralash'}</h2>
            {hasFilter && <Btn variant="ghost" size="sm" onClick={() => setFilter(EMPTY_FILTER)}><X size={16} /> Tozalash</Btn>}
          </div>
          <FilterPanel stats={st} filter={filter} setFilter={setFilter} showFormat={tab !== 'dtm'} lockedSection={special?.bolim || ''} />
          <p className="mt-4 text-[15px] text-slate-600 dark:text-slate-300">Mos savollar: <b className="text-emerald-700 dark:text-emerald-400 text-[18px]">{fmtNum(pool)}</b> ta{tab === 'dtm' && ' (faqat yopiq testlar)'}</p>
        </Card>
      )}

      {tab === 'mashq' && (
        <Card className="p-6">
          <h3 className="text-[22px] font-bold mb-1">Mashq rejimi</h3>
          <p className="text-slate-600 dark:text-slate-300 mb-5">Vaqt cheklovisiz, barcha 4 formatda. Yopiq testda javob darhol tekshiriladi; moslashtirish va ochiq savollarda «Tekshirish», yozma ishda «Namuna yechimni ko‘rish» tugmasi bor.{pool > PRACTICE_LIMIT && ` Har safar ${PRACTICE_LIMIT} ta tasodifiy savol tanlanadi.`}</p>
          <Btn disabled={!pool || !!loading} onClick={() => start('practice')}>{loading === 'practice' && <Spinner />} Mashqni boshlash <ChevronRight size={18} /></Btn>
        </Card>
      )}
      {tab === 'dtm' && (
        <Card className="p-6">
          <h3 className="text-[22px] font-bold mb-1">DTM Imtihon — 30 savol, 60 daqiqa</h3>
          <p className="text-slate-600 dark:text-slate-300 mb-5">Faqat yopiq (A–D) testlar. Savollar navigatsiyasi va taymer. Javoblar imtihon yakunlangach ko‘rsatiladi.</p>
          {pool > 0 && pool < DTM_PLAN.count && <p className="text-[14px] text-amber-700 dark:text-amber-400 mb-3">Filtrga mos faqat {pool} ta yopiq savol bor — imtihon {pool} ta savoldan iborat bo‘ladi.</p>}
          <Btn variant="cyan" disabled={!pool || !!loading} onClick={() => start('dtm')}>{loading === 'dtm' && <Spinner />} Imtihonni boshlash <ChevronRight size={18} /></Btn>
        </Card>
      )}
      {special && (
        <Card className="p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
            <h3 className="text-[22px] font-bold">{special.title}</h3>
            <span className="rounded-full bg-emerald-100 dark:bg-emerald-900/40 text-emerald-800 dark:text-emerald-300 px-3 py-1 text-[14px] font-semibold">{fmtNum(pool)} ta savol</span>
          </div>
          <p className="text-slate-600 dark:text-slate-300 mb-5">{special.desc}{pool > PRACTICE_LIMIT && ` Har safar ${PRACTICE_LIMIT} ta tasodifiy savol tanlanadi.`}</p>
          {pool === 0 && (
            <p className="text-[14px] text-amber-700 dark:text-amber-400 mb-4">Hozircha bu bo‘limda savollar yo‘q. Admin panel orqali «{special.bolim}» bo‘limiga savollar qo‘shishingiz mumkin.</p>
          )}
          <Btn disabled={!pool || !!loading} onClick={() => start('practice')}>{loading === 'practice' && <Spinner />} Mashqni boshlash <ChevronRight size={18} /></Btn>
        </Card>
      )}
      {tab === 'ms' && (
        <div className="grid gap-5 md:grid-cols-2">
          <Card className="p-6 flex flex-col">
            <div className="w-12 h-12 rounded-xl bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 grid place-items-center mb-3"><Award size={24} /></div>
            <h3 className="text-[22px] font-bold mb-1">1-qism: 1–40 savol, 100 daqiqa</h3>
            <ul className="text-slate-600 dark:text-slate-300 mb-4 grid gap-1 text-[15px]">
              <li>1–32: yopiq test (A–D) — bazada {fmtNum(msAvail.yopiq)} ta, MS belgili {fmtNum(msMarked.yopiq)}</li>
              <li>33–35: moslashtirish (A–F) — {fmtNum(msAvail.moslashtirish)} ta, MS {fmtNum(msMarked.moslashtirish)}</li>
              <li>36–40: ochiq javobli — {fmtNum(msAvail.ochiq)} ta, MS {fmtNum(msMarked.ochiq)}</li>
            </ul>
            <p className="text-[13px] text-slate-500 mb-4 flex-1">«Milliy sertifikat» belgisi qo‘yilgan savollar birinchi navbatda tanlanadi. 1-qismdan so‘ng 2-qismga o‘tishingiz mumkin.</p>
            <Btn disabled={!stats || !(msAvail.yopiq + msAvail.moslashtirish + msAvail.ochiq)} onClick={() => setSession({ kind: 'ms', onlyPart2: false })}>Imtihonni boshlash <ChevronRight size={18} /></Btn>
          </Card>
          <Card className="p-6 flex flex-col">
            <div className="w-12 h-12 rounded-xl bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 grid place-items-center mb-3"><Pencil size={24} /></div>
            <h3 className="text-[22px] font-bold mb-1">2-qism (Yozma): 41–43 savol, 80 daqiqa</h3>
            <p className="text-slate-600 dark:text-slate-300 mb-4 flex-1">Ko‘p bandli masalalar va organik reaksiyalar zanjiri. Yakunlagach har bir savol uchun «Namuna yechimni ko‘rish» va o‘zini baholash. Bazada {fmtNum(msAvail.yozma)} ta yozma savol.</p>
            <Btn variant="outline" disabled={!msAvail.yozma} onClick={() => setSession({ kind: 'ms', onlyPart2: true })}>Faqat 2-qismni ishlash <ChevronRight size={18} /></Btn>
          </Card>
        </div>
      )}
    </div>
  );
}

/* =====================================================================
 * 12. O'XSHASH SAVOL OYNASI
 * ===================================================================== */
function SimilarModal({ source, onClose }) {
  const { admin, notify, bump } = useContext(AppCtx);
  const [state, setState] = useState({ busy: true });
  const [val, setVal] = useState();
  const [rev, setRev] = useState(false);
  const [self, setSelf] = useState();
  const [saving, setSaving] = useState(false);
  const run = useCallback(async () => {
    setState({ busy: true }); setVal(undefined); setRev(false); setSelf(undefined);
    const ai = loadAI();
    if (ai.provider !== 'offline' && ai.key) {
      try { const q = await aiGenerate(source, ai); setState({ q: { ...q, id: 'gen-' + newId() }, mode: ai.provider === 'gemini' ? 'Gemini AI' : 'Claude AI' }); return; }
      catch (e) { notify(`AI xatosi: ${e.message}. Parametrik rejim ishlatildi.`, 'error'); }
    }
    const k = shuffle([2, 3, 1.5, 0.5, 2.5, 4])[0];
    const q = makeSimilarParametric(source, k);
    setState(q ? { q: { ...q, id: 'gen-' + newId() }, mode: 'Parametrik (oflayn)', warn: true } : { error: 'Bu savolda o‘zgartirsa bo‘ladigan miqdorlar (g, l, mol …) topilmadi. AI rejimini Admin panel → Sozlamalar bo‘limida yoqing.' });
  }, [source, notify]);
  useEffect(() => { run(); }, [run]);
  const saveIt = async () => {
    setSaving(true);
    try { const { id, hasRasm, ...rest } = state.q; await repo.save(rest); notify('Yangi savol bazaga saqlandi.'); bump(); }
    catch (e) { notify(e.message, 'error'); }
    setSaving(false);
  };
  return (
    <Modal open wide title={<span className="inline-flex items-center gap-2"><Sparkles size={20} className="text-violet-600" /> O‘xshash savol</span>} onClose={onClose}
      actions={<>
        <Btn variant="outline" onClick={run} disabled={state.busy}><RotateCcw size={18} /> Yana tuzish</Btn>
        {admin && state.q && <Btn onClick={saveIt} disabled={saving}>{saving ? <Spinner /> : <Save size={18} />} Bazaga saqlash</Btn>}
        <Btn variant="ghost" onClick={onClose}>Yopish</Btn>
      </>}>
      {state.busy && <div className="grid place-items-center py-12"><Spinner className="text-violet-600" /></div>}
      {state.error && <p className="text-rose-600 font-medium">{state.error}</p>}
      {state.q && (
        <div className="text-slate-900 dark:text-slate-100">
          <div className="flex flex-wrap gap-2 mb-3 text-[13px]">
            <span className="rounded-full bg-violet-100 dark:bg-violet-900/40 text-violet-800 dark:text-violet-300 px-2.5 py-0.5 font-semibold">{state.mode}</span>
            {state.warn && <span className="rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 px-2.5 py-0.5 font-semibold">Avtomatik variant — javobni tekshirib ko‘ring</span>}
          </div>
          <QuestionCard q={state.q} mode="practice" hideSimilar value={val} onChange={setVal} revealed={rev} onReveal={() => setRev(true)} self={self} onSelf={setSelf} />
        </div>
      )}
    </Modal>
  );
}

/* =====================================================================
 * 13. ADMIN PANEL
 * ===================================================================== */
function PinGate({ onUnlock }) {
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (!pin) return;
    setBusy(true); setErr('');
    try { if (await repo.unlock(pin)) onUnlock(pin); else setErr('PIN noto‘g‘ri. Qaytadan urinib ko‘ring.'); }
    catch (ex) { setErr(ex.message); }
    setBusy(false);
  };
  return (
    <div className="max-w-sm mx-auto mt-6 sm:mt-14">
      <Card className="p-7 text-center">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-gradient-to-br from-emerald-500 to-cyan-600 grid place-items-center text-white mb-4"><Lock size={26} /></div>
        <h1 className="text-[26px] font-extrabold mb-1">Admin panel</h1>
        <p className="text-slate-500 mb-5">Davom etish uchun admin PIN kodini kiriting</p>
        <form onSubmit={submit} className="grid gap-3">
          <input autoFocus type="password" inputMode="numeric" autoComplete="current-password" aria-label="Admin PIN" className={cx(inputCls, 'text-center text-[22px] tracking-[0.5em] font-bold')} value={pin} onChange={(e) => setPin(e.target.value)} placeholder="••••" />
          {err && <p className="text-rose-600 font-medium text-[15px]">{err}</p>}
          <Btn type="submit" disabled={busy || !pin}>{busy ? <Spinner /> : <ShieldCheck size={18} />} Kirish</Btn>
        </form>
      </Card>
    </div>
  );
}

const TOOLBAR = [
  { t: 'Indeks', s: ['₀', '₁', '₂', '₃', '₄', '₅', '₆', '₇', '₈', '₉'] },
  { t: 'Zaryad', s: ['⁺', '⁻', '²⁺', '³⁺', '²⁻', '·'] },
  { t: 'Strelka', s: ['→', '⇄', '↑', '↓', '->[t°]'] },
  { t: 'Belgi', s: ['η', 'φ', 'σ', 'π', 'Δ', '°'] },
];
const TABLE_TEMPLATE = '\n| Modda | Massa (g) |\n|---|---|\n| NaOH | 8 |\n| HCl | 3,65 |\n';

function QuestionForm({ editing, onSave, onCancel, stats }) {
  const { notify } = useContext(AppCtx);
  const [f, setF] = useState(() => (editing ? { ...BLANK_Q, ...editing } : BLANK_Q));
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [imgBusy, setImgBusy] = useState(false);
  const refs = useRef({});
  const lastField = useRef('savol');
  const fileRef = useRef();
  const topics = useMemo(() => topicOptions(stats, f.bolim), [stats, f.bolim]);
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));
  const optsFor = f.format === 'moslashtirish' ? L6 : f.format === 'yopiq' ? L4 : [];
  const matchArr = String(f.togri || '').split(',').concat(['', '', '']).slice(0, 3).map((x) => (L6.includes(x) ? x : ''));

  const insert = (sym) => {
    const k = lastField.current, el = refs.current[k];
    if (!el) return;
    const cur = f[k] ?? '';
    const s = el.selectionStart ?? cur.length, e = el.selectionEnd ?? s;
    setF((p) => ({ ...p, [k]: cur.slice(0, s) + sym + cur.slice(e) }));
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(s + sym.length, s + sym.length); });
  };
  const bind = (k) => ({ ref: (el) => { refs.current[k] = el; }, value: f[k] ?? '', onChange: set(k), onFocus: () => { lastField.current = k; } });
  const setImage = async (file) => {
    if (!file) return;
    setImgBusy(true);
    try {
      const url = await compressImage(file);
      setF((p) => ({ ...p, rasm: url }));
      const kb = Math.round((url.length * 3) / 4 / 1024);
      notify(`Rasm qo‘shildi (${kb} KB).`, kb > 600 ? 'error' : 'ok');
    } catch (e) { notify(e.message, 'error'); }
    setImgBusy(false);
  };
  const onPaste = (e) => {
    const item = [...(e.clipboardData?.items || [])].find((it) => it.type.startsWith('image/'));
    if (!item) return;
    e.preventDefault();
    setImage(item.getAsFile());
  };
  const changeFormat = (fmt) => setF((p) => ({ ...p, format: fmt, togri: fmt === 'yopiq' ? (L4.includes(p.togri) ? p.togri : 'A') : fmt === 'moslashtirish' ? (/^[A-F],[A-F],[A-F]$/.test(p.togri) ? p.togri : '') : fmt === 'ochiq' ? (/^[A-F](,|$)/.test(p.togri) ? '' : p.togri) : '' }));
  const submit = async (e) => {
    e.preventDefault();
    const res = normalizeQuestion({ ...questionToRow(f), rasm_url: f.rasm, is_national_certificate: f.ms });
    if (res.error) { setErr(res.error); return; }
    setBusy(true); setErr('');
    try {
      await onSave({ ...res.q, bolim: f.bolim, turi: f.turi, qiyinlik: f.qiyinlik, mavzu: f.mavzu.trim() || 'Boshqa', id: f.id });
      if (!editing) setF({ ...BLANK_Q, format: f.format, togri: f.format === 'yopiq' ? 'A' : '', bolim: f.bolim, mavzu: f.mavzu, turi: f.turi, qiyinlik: f.qiyinlik, ms: f.ms });
    } catch (ex) { setErr(ex.message); }
    setBusy(false);
  };
  const preview = { ...f, id: 'preview' };

  return (
    <form onSubmit={submit} onPaste={onPaste} className="grid gap-4">
      <div>
        <Label>Savol formati</Label>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          {FORMATS.map((fmt) => <button type="button" key={fmt} onClick={() => changeFormat(fmt)} className={cx('min-h-[44px] rounded-xl border-2 px-2 text-[14px] font-semibold', f.format === fmt ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-slate-300 dark:border-slate-700 hover:border-emerald-500')}>{FORMAT_LABEL[fmt]}</button>)}
        </div>
      </div>

      <div className="rounded-xl border border-dashed border-emerald-400/60 bg-emerald-50/50 dark:bg-emerald-950/20 p-3">
        <div className="text-[13px] font-semibold text-slate-500 mb-2">Tezkor belgilar — kursor turgan maydonga qo‘shiladi</div>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {TOOLBAR.map((g) => (
            <div key={g.t} className="flex flex-wrap items-center gap-1">
              <span className="text-[13px] text-slate-500 mr-1">{g.t}:</span>
              {g.s.map((s) => <button type="button" key={s} onMouseDown={(e) => e.preventDefault()} onClick={() => insert(s)} className="min-w-[36px] h-9 px-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-emerald-500 hover:text-emerald-600 text-[16px] font-semibold">{s}</button>)}
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-[13px] text-slate-500 mr-1">Halqa:</span>
            {Object.keys(RING_NAMES).map((r) => <button type="button" key={r} title={`[ring:${r}] — ${RING_NAMES[r]}`} onMouseDown={(e) => e.preventDefault()} onClick={() => insert(`[ring:${r}]`)} className="h-9 px-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-emerald-500 text-slate-700 dark:text-slate-200"><Ring name={r} className="!h-7 !mx-0" /></button>)}
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => insert(TABLE_TEMPLATE)} className="h-9 px-2 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-emerald-500 inline-flex items-center gap-1 text-[14px] font-semibold"><Table2 size={16} /> Jadval</button>
          </div>
        </div>
        <div className="text-[13px] text-slate-500 mt-2">Oddiy yozish kifoya: <code>H2SO4</code>, <code>Fe3+</code>, <code>SO4^2-</code>, <code>^57Fe</code>, <code>N_A</code>, <code>1s2 2s2</code>, <code>MgSO4*7H2O</code>, <code>-&gt;[t°, kat]</code>, <code>&lt;=&gt;</code>.</div>
      </div>

      <label><Label>{f.format === 'moslashtirish' ? 'Savol konteksti va 3 ta band (1), 2), 3) bilan alohida qatorlarda)' : f.format === 'yozma' ? 'Masala sharti va bandlar (1), 2), 3), 4))' : 'Savol matni'}</Label>
        <textarea rows={f.format === 'yopiq' || f.format === 'ochiq' ? 3 : 6} className={cx(inputCls, 'py-2')} placeholder={f.format === 'moslashtirish' ? 'Modda va sinfini moslashtiring.\n1) C6H6\n2) C2H5OH\n3) CH3COOH' : 'Masalan: 2KMnO4 + 16HCl -> ... reaksiyasida oksidlovchi qaysi?'} {...bind('savol')} />
      </label>

      <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <ImageIcon size={18} className="text-cyan-600" />
          <span className="text-[14px] font-semibold">Rasm</span>
          <span className="text-[13px] text-slate-500">— skrinshotni <kbd className="px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-600 text-[12px]">Ctrl</kbd>+<kbd className="px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-600 text-[12px]">V</kbd> bilan qo‘ying, faylni tanlang yoki havola kiriting</span>
        </div>
        <div className="flex flex-wrap gap-2 mt-2">
          <input type="file" accept="image/*" ref={fileRef} className="hidden" onChange={(e) => { setImage(e.target.files[0]); e.target.value = ''; }} />
          <Btn type="button" size="sm" variant="outline" onClick={() => fileRef.current.click()} disabled={imgBusy}>{imgBusy ? <Spinner /> : <Upload size={16} />} Fayl yuklash</Btn>
          <input className={cx(inputCls, '!min-h-[38px] flex-1 min-w-[180px] text-[14px]')} placeholder="https://… (rasm_url)" value={f.rasm.startsWith('data:') ? '' : f.rasm} onChange={(e) => setF((p) => ({ ...p, rasm: e.target.value.trim() }))} />
          {f.rasm && <Btn type="button" size="sm" variant="ghost" className="!text-rose-600" onClick={() => setF((p) => ({ ...p, rasm: '' }))}><Trash2 size={16} /> Olib tashlash</Btn>}
        </div>
        {safeImg(f.rasm) && <img src={safeImg(f.rasm)} alt="" className="mt-2 max-h-40 rounded-lg border border-slate-200 dark:border-slate-700 bg-white" />}
      </div>

      {optsFor.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {optsFor.map((L) => <label key={L}><Label>Variant {L}</Label><input className={inputCls} {...bind(lk(L))} /></label>)}
        </div>
      )}

      <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
        {f.format === 'yopiq' && (
          <label><Label>To‘g‘ri javob</Label>
            <div className="flex gap-1.5">{L4.map((L) => <button type="button" key={L} onClick={() => setF((p) => ({ ...p, togri: L }))} className={cx('flex-1 h-11 rounded-xl font-bold border-2', f.togri === L ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-slate-300 dark:border-slate-700')}>{L}</button>)}</div>
          </label>
        )}
        {f.format === 'moslashtirish' && (
          <div className="sm:col-span-2 lg:col-span-3"><Label>To‘g‘ri javoblar (har bir band uchun)</Label>
            <div className="flex flex-wrap gap-3">
              {[0, 1, 2].map((k) => (
                <label key={k} className="inline-flex items-center gap-2 font-semibold">{k + 1})
                  <select aria-label={`${k + 1}-band javobi`} className={cx(inputCls, '!w-24')} value={matchArr[k] || ''} onChange={(e) => { const n = [...matchArr]; n[k] = e.target.value; setF((p) => ({ ...p, togri: n.every(Boolean) ? n.join(',') : n.map((x) => x || '').join(',') })); }}>
                    <option value="">—</option>{L6.map((L) => <option key={L}>{L}</option>)}
                  </select>
                </label>
              ))}
            </div>
          </div>
        )}
        {f.format === 'ochiq' && (
          <label className="sm:col-span-2"><Label>To‘g‘ri javob (muqobil javoblarni | bilan ajrating: 45,2|45.20)</Label><input className={inputCls} {...bind('togri')} /></label>
        )}
        <Select label="Bo‘lim" all={null} value={f.bolim} onChange={(v) => setF((p) => ({ ...p, bolim: v, mavzu: (TOPICS[v] || [''])[0] }))} options={SECTIONS} />
        <label><Label>Mavzu</Label><input list="mavzular" className={inputCls} value={f.mavzu} onChange={set('mavzu')} /><datalist id="mavzular">{topics.map((t) => <option key={t} value={t} />)}</datalist></label>
        <Select label="Savol turi" all={null} value={f.turi} onChange={(v) => setF((p) => ({ ...p, turi: v }))} options={TYPES} />
        <Select label="Qiyinlik" all={null} value={f.qiyinlik} onChange={(v) => setF((p) => ({ ...p, qiyinlik: v }))} options={LEVELS} />
        <label className="flex items-center gap-3 rounded-xl border border-slate-300 dark:border-slate-700 px-3 min-h-[44px] self-end cursor-pointer">
          <input type="checkbox" className="w-5 h-5 accent-emerald-600" checked={!!f.ms} onChange={(e) => setF((p) => ({ ...p, ms: e.target.checked }))} />
          <span className="font-semibold text-[15px]">Milliy Sertifikat savoli</span>
        </label>
      </div>
      <label><Label>{f.format === 'yozma' ? 'Namuna yechim (har bir band uchun)' : 'Nazariy izoh'}</Label><textarea rows={f.format === 'yozma' ? 6 : 4} className={cx(inputCls, 'py-2')} placeholder={f.format === 'yozma' ? '1) C6H6 + HNO3 ->[H2SO4, t°] C6H5NO2 + H2O\n2) …' : 'Javobning nazariy asoslanishi...'} {...bind('izoh')} /></label>
      {err && <p className="text-rose-600 font-medium">{err}</p>}

      <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4">
        <div className="text-[13px] font-semibold text-cyan-700 dark:text-cyan-400 mb-3">Jonli ko‘rinish</div>
        {f.savol.trim() ? <QuestionCard q={preview} mode="preview" hideSimilar /> : <p className="text-slate-500">Savol matni shu yerda formatlangan holda ko‘rinadi.</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        <Btn type="submit" disabled={busy}>{busy ? <Spinner /> : <Save size={18} />} {editing ? 'O‘zgarishlarni saqlash' : 'Savolni qo‘shish'}</Btn>
        {editing && <Btn type="button" variant="outline" onClick={onCancel}><X size={18} /> Bekor qilish</Btn>}
      </div>
    </form>
  );
}

const SMART_EXAMPLE = `1. Fe3+ ionidagi elektronlar soni nechta?
A) 23  B) 26  C) 29  D) 24
Javob: A
Izoh: 26 − 3 = 23

2. Modda va uning sinfini moslashtiring.
1) C2H5OH
2) CH3COOH
3) C6H6
A) Aren B) Alkan C) Karbon kislota D) Spirt E) Aldegid F) Alkin
Javob: 1-D, 2-C, 3-A

3. 0,5 mol CO2 ning massasini (g) toping.
Javob: 22

4. Quyidagi o'zgarishlarni amalga oshiruvchi reaksiya tenglamalarini yozing: CH4 -> C2H2 -> C6H6
1) Metandan atsetilen olish
2) Atsetilen trimerlanishi
Yechim:
1) 2CH4 ->[1500°C] C2H2 + 3H2
2) 3C2H2 ->[C (akt.), t°] C6H6`;

function SmartImport({ stats }) {
  const { notify, bump } = useContext(AppCtx);
  const [raw, setRaw] = useState('');
  const [defaults, setDefaults] = useState({ bolim: '', mavzu: '', turi: '', qiyinlik: '', ms: false });
  const [items, setItems] = useState(null);
  const [progress, setProgress] = useState(null);
  const topics = useMemo(() => topicOptions(stats, defaults.bolim), [stats, defaults.bolim]);
  const analyze = () => {
    const res = classifyText(raw, { ...defaults, bolim: defaults.bolim || undefined, turi: defaults.turi || undefined, qiyinlik: defaults.qiyinlik || undefined, mavzu: defaults.mavzu || undefined });
    setItems(res.map((r, i) => ({ ...r, key: i, include: !r.error })));
    if (!res.length) notify('Matndan savol topilmadi.', 'error');
  };
  const update = (k, patch) => setItems((list) => list.map((it) => {
    if (it.key !== k) return it;
    const fields = { ...it.fields, ...patch };
    const res = normalizeQuestion(fields);
    return { ...it, ...res, fields, error: res.error, q: res.q, include: patch.include ?? (res.error ? false : it.include) };
  }));
  const save = async () => {
    const list = items.filter((it) => it.include && it.q).map((it) => it.q);
    try {
      await repo.insertMany(list, (done, total) => setProgress({ done, total }));
      notify(`${fmtNum(list.length)} ta savol bazaga qo‘shildi.`);
      setItems(null); setRaw(''); bump();
    } catch (e) { notify(e.message + (e.inserted ? ` (${fmtNum(e.inserted)} tasi yuklandi)` : ''), 'error'); }
    setProgress(null);
  };
  const counts = items ? FORMATS.map((f) => [f, items.filter((it) => it.fields.savol_formati === f).length]) : [];
  const ok = items ? items.filter((it) => it.include && it.q).length : 0;
  return (
    <div className="grid gap-5">
      <Card className="p-5 sm:p-6">
        <h2 className="text-[20px] font-bold mb-1 flex items-center gap-2"><ClipboardPaste size={20} className="text-violet-600" /> Aqlli matn yuklash</h2>
        <p className="text-slate-500 mb-4 text-[15px]">Word, PDF yoki Telegramdan aralash savollarni joylang. Format avtomatik aniqlanadi: A–D variantlar → yopiq; A–F yoki «moslashtiring» → moslashtirish; variantsiz «Javob:» → ochiq; 1), 2), 3) bandlar yoki «tenglamalarini yozing» → yozma. Savollarni bo‘sh qator yoki raqam (1., 2.) bilan ajrating.</p>
        <textarea rows={12} className={cx(inputCls, 'py-2 font-mono text-[14px]')} value={raw} onChange={(e) => setRaw(e.target.value)} placeholder={SMART_EXAMPLE} />
        <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 mt-3">
          <Select label="Bo‘lim (bo‘sh — avtomatik)" all="Avtomatik" value={defaults.bolim} onChange={(v) => setDefaults({ ...defaults, bolim: v, mavzu: '' })} options={SECTIONS} />
          <label><Label>Mavzu</Label><input list="smart-mavzu" className={inputCls} value={defaults.mavzu} onChange={(e) => setDefaults({ ...defaults, mavzu: e.target.value })} placeholder="Boshqa" /><datalist id="smart-mavzu">{topics.map((t) => <option key={t} value={t} />)}</datalist></label>
          <Select label="Savol turi" all="Avtomatik" value={defaults.turi} onChange={(v) => setDefaults({ ...defaults, turi: v })} options={TYPES} />
          <Select label="Qiyinlik" all="O‘rta (standart)" value={defaults.qiyinlik} onChange={(v) => setDefaults({ ...defaults, qiyinlik: v })} options={LEVELS} />
          <label className="flex items-center gap-3 rounded-xl border border-slate-300 dark:border-slate-700 px-3 min-h-[44px] self-end cursor-pointer"><input type="checkbox" className="w-5 h-5 accent-emerald-600" checked={defaults.ms} onChange={(e) => setDefaults({ ...defaults, ms: e.target.checked })} /><span className="font-semibold text-[14px]">MS savollari</span></label>
        </div>
        <div className="flex flex-wrap gap-2 mt-4">
          <Btn variant="violet" disabled={!raw.trim()} onClick={analyze}><Wand2 size={18} /> Tahlil qilish</Btn>
          <Btn variant="ghost" onClick={() => setRaw(SMART_EXAMPLE)}><Copy size={18} /> Namuna matn</Btn>
        </div>
      </Card>
      {progress && <ProgressBar {...progress} />}
      {items && items.length > 0 && (
        <Card className="p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h3 className="text-[19px] font-bold">Oldindan ko‘rish: {items.length} ta savol</h3>
              <div className="flex flex-wrap gap-1.5 mt-1">{counts.filter(([, n]) => n).map(([f, n]) => <span key={f} className={cx('rounded-full px-2.5 py-0.5 text-[13px] font-semibold', FORMAT_COLOR[f])}>{FORMAT_SHORT[f]}: {n}</span>)}</div>
            </div>
            <Btn disabled={!ok || !!progress} onClick={save}><Save size={18} /> Saqlash ({ok} ta)</Btn>
          </div>
          <div className="grid gap-3">
            {items.map((it) => (
              <div key={it.key} className={cx('rounded-xl border p-4', it.error ? 'border-rose-300 dark:border-rose-800 bg-rose-50/50 dark:bg-rose-950/20' : 'border-slate-200 dark:border-slate-700')}>
                <div className="flex flex-wrap items-center gap-2 mb-2">
                  <input type="checkbox" aria-label="Saqlashga qo‘shish" className="w-5 h-5 accent-emerald-600" disabled={!!it.error} checked={it.include && !it.error} onChange={(e) => update(it.key, { include: e.target.checked })} />
                  <select aria-label="Format" className={cx(inputCls, '!w-auto !min-h-[38px] text-[14px]')} value={it.fields.savol_formati} onChange={(e) => update(it.key, { savol_formati: e.target.value })}>
                    {FORMATS.map((f) => <option key={f} value={f}>{FORMAT_LABEL[f]}</option>)}
                  </select>
                  {it.fields.savol_formati !== 'yozma' && <input aria-label="To‘g‘ri javob" className={cx(inputCls, '!w-40 !min-h-[38px] text-[14px]')} value={it.fields.togri_javob || ''} placeholder="Javob" onChange={(e) => update(it.key, { togri_javob: e.target.value })} />}
                  {it.q && <Tag>{it.q.bolim}</Tag>}{it.q && <Tag>{it.q.turi}</Tag>}
                </div>
                <div className="text-[15px] line-clamp-4"><ChemText text={it.fields.savol} /></div>
                {it.error && <p className="text-rose-600 text-[14px] font-medium mt-2">{it.error}</p>}
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

function ImportExport({ total, onReset, onClear }) {
  const { notify, bump } = useContext(AppCtx);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [sourceFiles, setSourceFiles] = useState<File[]>([]);
  const [markMs, setMarkMs] = useState(false);
  const [reading, setReading] = useState(false);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [drag, setDrag] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const busy = reading || !!progress;
  const readFile = async (file: File | null) => {
    if (!file || busy) return;
    setReading(true);
    setPreview(null);
    setSourceFiles([]);
    try {
      const files = await collectImportFiles(file);
      const rows: Record<string, unknown>[] = [];
      const textDocuments = [];
      let hasVisualDocuments = false;
      for (const candidate of files) {
        if (/\.csv$/i.test(candidate.name)) {
          rows.push(...parseCSV(new TextDecoder('utf-8').decode(await candidate.arrayBuffer())));
        } else if (/\.xlsx?$/i.test(candidate.name)) {
          const workbook = XLSX.read(await candidate.arrayBuffer(), { type: 'array' });
          for (const sheetName of workbook.SheetNames) {
            rows.push(...XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[sheetName], { defval: '', raw: false }));
          }
        } else {
          const extracted = await importFileText(candidate);
          if (/\.(docx|pdf)$/i.test(candidate.name)) hasVisualDocuments = true;
          textDocuments.push({ name: candidate.name, text: extracted.text });
        }
      }
      const tableQuestions = rowsToQuestions(rows);
      const textResults = textDocuments.flatMap(({ name, text }) =>
        classifyText(text).map((result, index) => ({ name, index, result }))
      );
      const textValid = textResults.flatMap(({ result }) => result.q ? [result.q] : []);
      const textErrors = textResults.filter(({ result }) => result.error).map(({ name, index, result }) => ({
        row: index + 1,
        msg: `${name}: ${result.error}`
      }));
      const emptyDocuments = textDocuments.filter(({ text }) => !text.trim()).map(({ name }) => name);
      const notes = [];
      if (emptyDocuments.length) notes.push(`${emptyDocuments.join(', ')} faylidan matn olinmadi.`);
      if (hasVisualDocuments) notes.push('Matnli oldindan ko‘rish rasm va skanlarni import qilmaydi; ularni saqlash uchun AI importdan foydalaning.');
      setSourceFiles(files);
      setPreview({
        name: file.name,
        valid: [...tableQuestions.valid, ...textValid],
        errors: [...tableQuestions.errors, ...textErrors],
        warnings: tableQuestions.warnings,
        note: notes.length ? notes.join(' ') : null
      });
    } catch (e) { notify(getErrorMessage(e, 'Faylni o‘qib bo‘lmadi.'), 'error'); }
    finally {
      setReading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };
  const runImport = async (replace: boolean) => {
    if (!preview) return;
    const items = markMs ? preview.valid.map((question) => ({ ...question, ms: true })) : preview.valid;
    setPreview(null);
    setSourceFiles([]);
    try {
      if (replace) { setProgress({ done: 0, total: items.length, label: 'Eski baza tozalanmoqda' }); await repo.clear(); }
      await repo.insertMany(items, (done, all) => setProgress({ done, total: all, label: 'Yuklanmoqda' }));
      notify(`${fmtNum(items.length)} ta savol ${replace ? 'bilan baza almashtirildi' : 'bazaga qo‘shildi'}.`);
    } catch (e) {
      const inserted = typeof e === 'object' && e !== null && 'inserted' in e ? Number(e.inserted) : 0;
      notify(getErrorMessage(e) + (inserted ? ` ${fmtNum(inserted)} ta savol yuklandi, qolganlari to‘xtatildi.` : ''), 'error');
    }
    setProgress(null); bump();
  };
  const runDirectImport = async () => {
    const adminPin = sessionStorage.getItem('kimyo-admin-pin') || '';
    if (!adminPin) {
      notify('Admin PIN sessiyada topilmadi. Admin panelga qayta kiring.', 'error');
      return;
    }
    const files = sourceFiles;
    let completed = 0;
    let questionCount = 0;
    setProgress({ done: 0, total: files.length, label: 'AI orqali import qilinmoqda' });
    try {
      for (const file of files) {
        setProgress({ done: completed, total: files.length, label: `${file.name} — AI import` });
        const attached = await directImportFile(file, adminPin);
        const requestBody = JSON.stringify({
          prompt: `Yuklangan fayldagi barcha kimyo savollarini variantlari, to‘g‘ri javoblari va izohlari bilan bazaga qo‘sh. Hech bir savolni tashlab ketma.${markMs ? ' Barcha savollarni milliy sertifikat savoli deb belgilab is_national_certificate=true qil.' : ''}`,
          adminPin,
          file: attached
        });
        if (new TextEncoder().encode(requestBody).byteLength > 4 * 1024 * 1024) {
          throw new Error(`${file.name}: fayl mazmuni server so‘rovi uchun juda katta. Faylni kichikroq qismlarga ajrating yoki oldindan ko‘rib import qiling.`);
        }
        const response = await fetch('/api/gemini', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: requestBody
        });
        const raw = await response.text();
        let body: { reply?: string; error?: string };
        try { body = JSON.parse(raw); } catch { throw new Error(`Server javobini o‘qib bo‘lmadi (${response.status}): ${raw.slice(0, 180)}`); }
        if (!response.ok || !body.reply) throw new Error(body.error || `Server xatosi (${response.status}).`);
        const imported = body.reply.match(/✅\s*(\d+)\s+ta savol bazaga qo‘shildi/i);
        if (!imported) throw new Error(body.reply);
        questionCount += Number(imported[1]);
        completed++;
      }
      setSourceFiles([]);
      setPreview(null);
      notify(`${fmtNum(questionCount)} ta savol AI orqali bazaga qo‘shildi.`);
      bump();
    } catch (e) {
      setSourceFiles(files.slice(completed));
      if (completed) setPreview(null);
      notify(`${completed ? `${completed} ta fayl import bo‘ldi. ` : ''}${getErrorMessage(e, 'Fayl import qilinmadi.')}`, 'error');
      if (completed) bump();
    }
    setProgress(null);
  };
  const runExport = async (kind: 'csv' | 'xlsx') => {
    try {
      setProgress({ done: 0, total, label: 'Eksport qilinmoqda' });
      const all = await repo.exportAll((done, t) => setProgress({ done, total: t, label: 'Eksport qilinmoqda' }), total);
      const rows = all.map(questionToRow), stamp = new Date().toISOString().slice(0, 10);
      if (kind === 'csv') downloadFile(`kimyo_baza_${stamp}.csv`, toCSV(rows), 'text/csv;charset=utf-8');
      else downloadFile(`kimyo_baza_${stamp}.xlsx`, xlsxBlob(rows, 'Baza'));
      notify(`${fmtNum(all.length)} ta savol eksport qilindi.`);
    } catch (e) { notify(e.message, 'error'); }
    setProgress(null);
  };
  return (
    <Card className="p-5 sm:p-6">
      <h2 className="text-[20px] font-bold mb-4 flex items-center gap-2"><FileSpreadsheet size={20} className="text-cyan-600" /> Fayl importi va eksporti</h2>
      <div className="grid gap-4">
        <div onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={(e) => { e.preventDefault(); setDrag(false); readFile(e.dataTransfer.files[0]); }}
          className={cx('rounded-2xl border-2 border-dashed p-6 text-center transition', drag ? 'border-cyan-500 bg-cyan-50 dark:bg-cyan-950/30' : 'border-slate-300 dark:border-slate-700')}>
          <Upload className="mx-auto mb-2 text-cyan-600" size={30} />
          <p className="font-semibold mb-1">CSV, Excel, Word (.docx), PDF yoki ZIP faylni shu yerga tashlang</p>
          <p className="text-[14px] text-slate-500 mb-3">Minglab savollar {BATCH_SIZE} tadan bo‘lib yuklanadi</p>
          <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv,.txt,.docx,.pdf,.zip" className="hidden" onChange={(e) => readFile(e.currentTarget.files?.[0] ?? null)} id="file-in" />
          <Btn variant="cyan" onClick={() => fileRef.current?.click()} disabled={busy}>{reading ? <Spinner /> : <FileSpreadsheet size={18} />} {reading ? 'O‘qilmoqda…' : 'Fayl tanlash'}</Btn>
        </div>
        <label className="flex items-center gap-2 text-[14px] font-medium">
          <input type="checkbox" className="w-4 h-4 accent-emerald-600" checked={markMs} onChange={(e) => setMarkMs(e.target.checked)} />
          Import qilinayotgan savollarni Milliy Sertifikat (MS) savollari deb belgilash
        </label>
        {progress && <ProgressBar {...progress} />}
        {preview && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-4">
            <div className="font-semibold mb-2 break-all">{preview.name}</div>
            {preview.note && <p className="text-amber-700 dark:text-amber-300 text-[14px] mb-3">{preview.note}</p>}
            <div className="flex flex-wrap gap-2 mb-3 text-[14px]">
              <span className="rounded-full bg-emerald-100 dark:bg-emerald-900/40 text-emerald-800 dark:text-emerald-300 px-3 py-1 font-semibold">Yaroqli: {fmtNum(preview.valid.length)}</span>
              <span className="rounded-full bg-rose-100 dark:bg-rose-900/40 text-rose-800 dark:text-rose-300 px-3 py-1 font-semibold">Xatolik: {fmtNum(preview.errors.length)}</span>
              {preview.warnings > 0 && <span className="rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 px-3 py-1 font-semibold">Standart qiymat berildi: {fmtNum(preview.warnings)}</span>}
              {FORMATS.map((f) => { const n = preview.valid.filter((q) => q.format === f).length; return n ? <span key={f} className={cx('rounded-full px-3 py-1 font-semibold', FORMAT_COLOR[f])}>{FORMAT_SHORT[f]}: {fmtNum(n)}</span> : null; })}
            </div>
            {preview.valid.length > 0 && (
              <div className="max-h-64 overflow-auto rounded-lg border border-slate-200 dark:border-slate-700 mb-3 divide-y divide-slate-200 dark:divide-slate-700">
                {preview.valid.slice(0, 100).map((question, index) => (
                  <div key={`${index}-${question.savol}`} className="p-3 text-[13px]">
                    <p className="font-semibold">{index + 1}. <ChemText className="" text={question.savol} /></p>
                    <p className="text-slate-500 mt-1">
                      {[[ 'A', question.a ], [ 'B', question.b ], [ 'C', question.c ], [ 'D', question.d ], [ 'E', question.e ], [ 'F', question.f ]]
                        .filter(([, value]) => value)
                        .map(([letter, value]) => `${letter}) ${value}`)
                        .join(' · ')}
                      {question.togri ? ` — Javob: ${question.togri}` : ''}
                    </p>
                  </div>
                ))}
                {preview.valid.length > 100 && <p className="p-3 text-slate-500">… va yana {preview.valid.length - 100} ta savol</p>}
              </div>
            )}
            {preview.errors.length > 0 && (
              <ul className="max-h-36 overflow-auto text-[14px] text-rose-700 dark:text-rose-300 mb-3 space-y-0.5">
                {preview.errors.slice(0, 100).map((e, k) => <li key={k}>{e.row}-qator: {e.msg}</li>)}
                {preview.errors.length > 100 && <li>… va yana {preview.errors.length - 100} ta</li>}
              </ul>
            )}
            <div className="flex flex-wrap gap-2">
              <Btn disabled={!preview.valid.length} onClick={() => runImport(false)}><Plus size={18} /> Bazaga qo‘shish</Btn>
              <Btn variant="outline" disabled={!preview.valid.length} onClick={() => runImport(true)}>Bazani almashtirish</Btn>
              <Btn variant="violet" disabled={!sourceFiles.length || busy} onClick={runDirectImport}><Wand2 size={18} /> AI orqali darhol import</Btn>
              <Btn variant="ghost" onClick={() => { setPreview(null); setSourceFiles([]); }}>Bekor qilish</Btn>
            </div>
            <p className="text-[13px] text-slate-500 mt-2">“Bazaga qo‘shish” — savollarni ko‘rib tasdiqlaydi. “AI orqali darhol import” — faylni AI tahlil qilib, savollarni darhol bazaga yozadi. Katta PDF fayllar uchun Supabase’dagi “ai-uploads” ombori sozlangan bo‘lishi kerak.</p>
          </div>
        )}
        {sourceFiles.length > 0 && !preview && (
          <div className="rounded-xl border border-amber-300 dark:border-amber-800 p-4">
            <p className="text-sm mb-3">Qolgan fayllar: {sourceFiles.map((file) => file.name).join(', ')}</p>
            <Btn variant="violet" disabled={busy} onClick={runDirectImport}><Wand2 size={18} /> Importni davom ettirish</Btn>
          </div>
        )}
        <div>
          <Label>Namuna faylni yuklab olish (4 formatning har biridan misol)</Label>
          <div className="flex flex-wrap gap-2">
            <Btn variant="outline" onClick={() => downloadFile('kimyo_namuna.csv', toCSV(TEMPLATE_ROWS), 'text/csv;charset=utf-8')}><Download size={18} /> CSV (;)</Btn>
            <Btn variant="outline" onClick={() => downloadFile('kimyo_namuna.xlsx', xlsxBlob(TEMPLATE_ROWS, 'Savollar'))}><Download size={18} /> Excel</Btn>
          </div>
          <p className="text-[13px] text-slate-500 mt-2 break-words">Ustunlar: <code className="text-[12.5px]">{COLUMNS.join('; ')}</code>. savol_formati: yopiq / moslashtirish / ochiq / yozma. Moslashtirish javobi: «1-B, 2-D, 3-C». is_national_certificate: ha / yo‘q.</p>
        </div>
        <div>
          <Label>Bazani eksport qilish (zaxira nusxa, rasmlar bilan)</Label>
          <div className="flex flex-wrap gap-2">
            <Btn variant="outline" disabled={!total || busy} onClick={() => runExport('csv')}><Database size={18} /> CSV</Btn>
            <Btn variant="outline" disabled={!total || busy} onClick={() => runExport('xlsx')}><Database size={18} /> Excel</Btn>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
          <Btn variant="ghost" disabled={busy} onClick={onReset}><RotateCcw size={18} /> Namunaviy savollarni tiklash</Btn>
          <Btn variant="ghost" disabled={busy} className="!text-rose-600" onClick={onClear}><Trash2 size={18} /> Bazani tozalash</Btn>
        </div>
      </div>
    </Card>
  );
}

function SettingsPanel() {
  const { notify } = useContext(AppCtx);
  const [s, setS] = useState(loadAI);
  const save = () => { try { localStorage.setItem(AI_KEY, JSON.stringify(s)); notify('Sozlamalar saqlandi.'); } catch { notify('Saqlab bo‘lmadi.', 'error'); } };
  return (
    <Card className="p-5 sm:p-6 max-w-2xl">
      <h2 className="text-[20px] font-bold mb-1 flex items-center gap-2"><Settings size={20} className="text-violet-600" /> O‘xshash savol tuzish sozlamalari</h2>
      <p className="text-slate-500 mb-4 text-[15px]">Oflayn rejim hisoblash masalalaridagi miqdorlarni (g, l, mol …) o‘zgartirib yangi variant tuzadi. AI rejimi istalgan formatdagi savolga mazmunan yangi variant yaratadi.</p>
      <div className="grid gap-2 mb-4">
        {[['offline', 'Oflayn parametrik rejim (kalit kerak emas)'], ['gemini', 'Google Gemini API'], ['claude', 'Anthropic Claude API']].map(([id, label]) => (
          <label key={id} className={cx('flex items-center gap-3 rounded-xl border-2 px-4 min-h-[48px] cursor-pointer', s.provider === id ? 'border-violet-500 bg-violet-50 dark:bg-violet-950/30' : 'border-slate-200 dark:border-slate-700')}>
            <input type="radio" name="provider" className="w-5 h-5 accent-violet-600" checked={s.provider === id} onChange={() => setS({ ...s, provider: id, model: '' })} />
            <span className="font-semibold">{label}</span>
          </label>
        ))}
      </div>
      {s.provider !== 'offline' && (
        <div className="grid gap-3 mb-4">
          <label><Label>API kalit</Label><input type="password" autoComplete="off" className={inputCls} value={s.key} onChange={(e) => setS({ ...s, key: e.target.value.trim() })} placeholder={s.provider === 'gemini' ? 'AIza…' : 'sk-ant-…'} /></label>
          <label><Label>Model (bo‘sh qoldirsangiz: {AI_DEFAULT_MODEL[s.provider]})</Label><input className={inputCls} value={s.model} onChange={(e) => setS({ ...s, model: e.target.value.trim() })} placeholder={AI_DEFAULT_MODEL[s.provider]} /></label>
          <p className="text-[13px] text-amber-700 dark:text-amber-400">Kalit faqat shu brauzerda (localStorage) saqlanadi va so‘rovlar to‘g‘ridan-to‘g‘ri brauzerdan yuboriladi. Uni faqat o‘zingizning qurilmangizda kiriting.</p>
        </div>
      )}
      <Btn variant="violet" onClick={save}><Save size={18} /> Saqlash</Btn>
    </Card>
  );
}

function Stats({ stats }) {
  const agg = (key, keys) => keys.map((k) => [k, stats.reduce((s, r) => s + (r[key] === k ? r.n : 0), 0)]);
  const total = countFor(stats, EMPTY_FILTER), ms = countFor(stats, EMPTY_FILTER, 'n_ms');
  const Bars = ({ title, data, color, labels }) => {
    const max = Math.max(1, ...data.map((x) => x[1]));
    return (
      <Card className="p-5">
        <h3 className="font-bold mb-3">{title}</h3>
        <div className="grid gap-2.5">
          {data.map(([k, n]) => (
            <div key={k}>
              <div className="flex justify-between text-[14px] mb-1"><span className="text-slate-600 dark:text-slate-300">{labels?.[k] ?? k}</span><b className="tabular-nums">{fmtNum(n)}</b></div>
              <div className="h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden"><div className={cx('h-full rounded-full', color)} style={{ width: `${(n / max) * 100}%` }} /></div>
            </div>
          ))}
        </div>
      </Card>
    );
  };
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
      <Card className="p-5 bg-gradient-to-br from-emerald-600 to-cyan-700 !border-transparent text-white">
        <Database size={26} className="mb-2 opacity-80" />
        <div className="text-[44px] font-extrabold leading-none tabular-nums">{fmtNum(total)}</div>
        <div className="text-white/90 mt-1">ta savol bazada</div>
        <div className="text-[13px] text-white/80 mt-3">{new Set(stats.map((r) => r.mavzu)).size} ta mavzu · {fmtNum(ms)} ta Milliy Sertifikat savoli</div>
      </Card>
      <Bars title="Savol formati bo‘yicha" data={agg('savol_formati', FORMATS)} color="bg-violet-500" labels={FORMAT_LABEL} />
      <Bars title="Bo‘limlar bo‘yicha" data={agg('bolim', SECTIONS)} color="bg-emerald-500" />
      <Bars title="Qiyinlik bo‘yicha" data={agg('qiyinlik', LEVELS)} color="bg-cyan-500" />
    </div>
  );
}

function QuestionTable({ stats, version, onEdit, onDelete }) {
  const { notify, openSimilar } = useContext(AppCtx);
  const [term, setTerm] = useState('');
  const [filter, setFilter] = useState(EMPTY_FILTER);
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ rows: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const dTerm = useDebounced(term, 300);
  useEffect(() => setPage(1), [dTerm, filter]);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    repo.page({ filter, term: dTerm, page, perPage: PER_PAGE })
      .then((d) => { if (!alive) return; if (!d.rows.length && page > 1) setPage(Math.max(1, Math.ceil(d.total / PER_PAGE) || page - 1)); else setData(d); })
      .catch((e) => alive && notify(e.message, 'error'))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [filter, dTerm, page, version, notify]);
  const pages = Math.max(1, Math.ceil(data.total / PER_PAGE));
  const similar = async (row) => { try { openSimilar(row.hasRasm ? await repo.get(row.id) : row); } catch (e) { notify(e.message, 'error'); } };
  const ansText = (q) => (q.format === 'yozma' ? '—' : q.format === 'moslashtirish' ? q.togri.split(',').map((l, i) => `${i + 1}${l}`).join(' ') : q.togri.split('|')[0]);
  return (
    <div>
      <div className="relative mb-3">
        <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <input className={cx(inputCls, 'pl-10')} placeholder="Kalit so‘z bo‘yicha qidirish (masalan: KMnO4, alkan, Markovnikov)…" value={term} onChange={(e) => setTerm(e.target.value)} />
      </div>
      <FilterPanel stats={stats} filter={filter} setFilter={setFilter} />
      <div className="text-[14px] text-slate-500 my-3 flex items-center gap-2">Topildi: <b className="text-slate-800 dark:text-slate-100">{fmtNum(data.total)}</b> ta savol {loading && <Spinner className="text-cyan-600" />}</div>
      <div className={cx('overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 transition-opacity', loading && 'opacity-60')}>
        <table className="w-full text-[15px] min-w-[860px]">
          <thead className="bg-slate-50 dark:bg-slate-950 text-left text-[13px] text-slate-500">
            <tr><th className="p-3 w-14">№</th><th className="p-3">Savol</th><th className="p-3">Format</th><th className="p-3">Bo‘lim / Mavzu</th><th className="p-3">Qiyinlik</th><th className="p-3">Javob</th><th className="p-3 text-right">Amallar</th></tr>
          </thead>
          <tbody>
            {data.rows.map((q, k) => (
              <tr key={q.id} className="border-t border-slate-100 dark:border-slate-800 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 align-top">
                <td className="p-3 text-slate-400 tabular-nums">{(page - 1) * PER_PAGE + k + 1}</td>
                <td className="p-3 max-w-[360px]"><div className="line-clamp-2">{plainChem(q.savol)}</div>{(q.hasRasm || q.ms) && <div className="flex gap-1.5 mt-1">{q.hasRasm && <span className="inline-flex items-center gap-1 text-[12.5px] text-cyan-700 dark:text-cyan-400"><ImageIcon size={13} /> rasm</span>}{q.ms && <MsBadge />}</div>}</td>
                <td className="p-3"><FormatBadge format={q.format} /></td>
                <td className="p-3"><div className="font-medium whitespace-nowrap">{q.bolim}</div><div className="text-[13px] text-slate-500">{q.mavzu}</div></td>
                <td className="p-3"><LevelBadge level={q.qiyinlik} /></td>
                <td className="p-3 font-bold text-emerald-600 whitespace-nowrap">{plainChem(ansText(q))}</td>
                <td className="p-3">
                  <div className="flex justify-end gap-1">
                    <button aria-label="O‘xshash savol tuzish" title="O‘xshash savol tuzish" onClick={() => similar(q)} className="w-10 h-10 grid place-items-center rounded-lg hover:bg-violet-50 dark:hover:bg-violet-950/40 text-violet-700 dark:text-violet-400"><Wand2 size={17} /></button>
                    <button aria-label="Tahrirlash" onClick={() => onEdit(q)} className="w-10 h-10 grid place-items-center rounded-lg hover:bg-cyan-50 dark:hover:bg-cyan-950/40 text-cyan-700 dark:text-cyan-400"><Pencil size={17} /></button>
                    <button aria-label="O‘chirish" onClick={() => onDelete(q)} className="w-10 h-10 grid place-items-center rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-600"><Trash2 size={17} /></button>
                  </div>
                </td>
              </tr>
            ))}
            {!data.rows.length && !loading && <tr><td colSpan={7} className="p-8 text-center text-slate-500">Hech narsa topilmadi.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 mt-3">
        <span className="text-[14px] text-slate-500">{fmtNum(page)}-sahifa / {fmtNum(pages)}</span>
        <div className="flex gap-1.5">
          <Btn variant="outline" disabled={page <= 1 || loading} onClick={() => setPage(1)}>«</Btn>
          <Btn variant="outline" disabled={page <= 1 || loading} onClick={() => setPage(page - 1)}><ChevronLeft size={18} /></Btn>
          <Btn variant="outline" disabled={page >= pages || loading} onClick={() => setPage(page + 1)}><ChevronRight size={18} /></Btn>
          <Btn variant="outline" disabled={page >= pages || loading} onClick={() => setPage(pages)}>»</Btn>
        </div>
      </div>
    </div>
  );
}

function AdminView({ version, onLock }) {
  const { notify, bump } = useContext(AppCtx);
  const { stats, error } = useStats(version);
  const [tab, setTab] = useState('savollar');
  const [editing, setEditing] = useState(null);
  const [del, setDel] = useState(null);
  const [danger, setDanger] = useState(null);
  const [working, setWorking] = useState(false);
  const formRef = useRef();
  const st = stats || [];
  const save = async (q) => { await repo.save(q); notify(q.id ? 'Savol yangilandi.' : 'Yangi savol qo‘shildi.'); setEditing(null); bump(); };
  const edit = async (row) => {
    try { setEditing(await repo.get(row.id)); setTab('savollar'); requestAnimationFrame(() => formRef.current?.scrollIntoView({ behavior: 'smooth' })); }
    catch (e) { notify(e.message, 'error'); }
  };
  const doDelete = async () => {
    setWorking(true);
    try { await repo.remove(del.id); if (editing?.id === del.id) setEditing(null); notify('Savol o‘chirildi.'); bump(); } catch (e) { notify(e.message, 'error'); }
    setWorking(false); setDel(null);
  };
  const doDanger = async () => {
    setWorking(true);
    try {
      await repo.clear();
      if (danger === 'reset') await repo.insertMany(SAMPLE.map(({ id, ...rest }) => rest));
      notify(danger === 'clear' ? 'Baza tozalandi.' : `Namunaviy ${SAMPLE.length} ta savol tiklandi.`);
      setEditing(null);
    } catch (e) { notify(e.message, 'error'); }
    setWorking(false); setDanger(null); bump();
  };
  const TABS = [['savollar', 'Savollar', <Database size={17} key="i" />], ['aqlli', 'Aqlli matn yuklash', <ClipboardPaste size={17} key="i" />], ['import', 'Import / Eksport', <FileSpreadsheet size={17} key="i" />], ['sozlamalar', 'Sozlamalar', <Settings size={17} key="i" />]];
  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div><h1 className="text-[32px] font-extrabold leading-tight">Admin panel</h1><p className="text-slate-500">Test bazasini boshqarish</p></div>
        <Btn variant="outline" onClick={onLock}><LogOut size={18} /> Chiqish</Btn>
      </div>
      {error && <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 p-3 font-medium">{error}</div>}
      {stats ? <Stats stats={st} /> : <Card className="p-8 grid place-items-center"><Spinner className="text-emerald-600" /></Card>}
      <div className="flex flex-wrap gap-1 rounded-2xl bg-slate-200/70 dark:bg-slate-900 p-1" role="tablist">
        {TABS.map(([id, label, icon]) => <button key={id} onClick={() => setTab(id)} className={cx('flex-1 min-w-[140px] inline-flex items-center justify-center gap-2 rounded-xl px-3 min-h-[46px] font-semibold text-[15px]', tab === id ? 'bg-white dark:bg-slate-800 shadow text-emerald-700 dark:text-emerald-300' : 'text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-800/60')}>{icon}{label}</button>)}
      </div>
      {tab === 'savollar' && (
        <>
          <Card className="p-5 sm:p-6">
            <div ref={formRef} className="scroll-mt-24" />
            <h2 className="text-[20px] font-bold mb-4 flex items-center gap-2">{editing ? <><Pencil size={20} className="text-cyan-600" /> Savolni tahrirlash</> : <><Plus size={20} className="text-emerald-600" /> Yangi savol qo‘shish</>}</h2>
            <QuestionForm key={editing?.id || 'yangi'} editing={editing} stats={st} onSave={save} onCancel={() => setEditing(null)} />
          </Card>
          <Card className="p-5 sm:p-6">
            <h2 className="text-[20px] font-bold mb-4 flex items-center gap-2"><Database size={20} className="text-emerald-600" /> Savollar bazasi</h2>
            <QuestionTable stats={st} version={version} onEdit={edit} onDelete={setDel} />
          </Card>
        </>
      )}
      {tab === 'aqlli' && <SmartImport stats={st} />}
      {tab === 'import' && <ImportExport total={countFor(st, EMPTY_FILTER)} onReset={() => setDanger('reset')} onClear={() => setDanger('clear')} />}
      {tab === 'sozlamalar' && <SettingsPanel />}
      <Modal open={!!del} title="Savolni o‘chirasizmi?" onClose={() => !working && setDel(null)}
        actions={<><Btn variant="outline" disabled={working} onClick={() => setDel(null)}>Bekor qilish</Btn><Btn variant="danger" disabled={working} onClick={doDelete}>{working ? <Spinner /> : <Trash2 size={18} />} O‘chirish</Btn></>}>
        {del && <span className="line-clamp-3">{plainChem(del.savol)}</span>}
      </Modal>
      <Modal open={!!danger} title={danger === 'clear' ? 'Butun bazani tozalaysizmi?' : 'Namunaviy savollarni tiklaysizmi?'} onClose={() => !working && setDanger(null)}
        actions={<><Btn variant="outline" disabled={working} onClick={() => setDanger(null)}>Bekor qilish</Btn><Btn variant="danger" disabled={working} onClick={doDanger}>{working && <Spinner />} Tasdiqlash</Btn></>}>
        {danger === 'clear' ? `Barcha ${fmtNum(countFor(st, EMPTY_FILTER))} ta savol butunlay o‘chiriladi. Avval eksport qilib zaxira nusxa olishni tavsiya qilamiz.` : `Joriy baza to‘liq o‘chirilib, o‘rniga ${SAMPLE.length} ta namunaviy savol (4 formatda) qo‘yiladi.`}
      </Modal>
    </div>
  );
}

/* =====================================================================
 * 14. ILOVA
 * ===================================================================== */
const THEME_KEY = 'kimyo-dtm-theme';
const PIN_KEY = 'kimyo-admin-pin';
const viewFromHash = () => (window.location.hash === '#admin' ? 'admin' : 'student');

export default function App() {
  const [view, setView] = useState(viewFromHash);
  const [version, setVersion] = useState(0);
  const bump = useCallback(() => setVersion((v) => v + 1), []);
  const [admin, setAdmin] = useState(false);
  const [restoring, setRestoring] = useState(() => !!ss.get(PIN_KEY));
  const [similar, setSimilar] = useState(null);
  const [dark, setDark] = useState(() => { const s = ls.get(THEME_KEY); if (s) return s === 'dark'; return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true; });
  const [toast, setToast] = useState(null);
  const timer = useRef();
  const notify = useCallback((msg, type = 'ok') => { setToast({ msg, type }); clearTimeout(timer.current); timer.current = setTimeout(() => setToast(null), 4000); }, []);
  const ctx = useMemo(() => ({ openSimilar: setSimilar, admin, notify, bump }), [admin, notify, bump]);

  useEffect(() => { document.documentElement.classList.toggle('dark', dark); ls.set(THEME_KEY, dark ? 'dark' : 'light'); }, [dark]);
  useEffect(() => { const h = () => setView(viewFromHash()); window.addEventListener('hashchange', h); return () => window.removeEventListener('hashchange', h); }, []);
  useEffect(() => {
    const pin = ss.get(PIN_KEY);
    if (!pin) return;
    repo.unlock(pin).then((ok) => { setAdmin(ok); if (!ok) ss.set(PIN_KEY, null); }).catch(() => {}).finally(() => setRestoring(false));
  }, []);
  const go = (v) => { setView(v); try { window.history.replaceState(null, '', v === 'admin' ? '#admin' : '#student'); } catch { window.location.hash = v; } window.scrollTo({ top: 0 }); };
  const unlock = (pin) => { ss.set(PIN_KEY, pin); setAdmin(true); };
  const lock = () => { repo.lock(); ss.set(PIN_KEY, null); setAdmin(false); notify('Admin paneldan chiqildi.'); };

  const NavTab = ({ id, icon, children }) => (
    <button onClick={() => go(id)} className={cx('inline-flex items-center gap-2 rounded-xl px-3 sm:px-4 min-h-[44px] font-semibold text-[15px] transition', view === id ? 'bg-emerald-600 text-white shadow' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800')}>{icon}<span>{children}</span></button>
  );
  return (
    <AppCtx.Provider value={ctx}>
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 transition-colors" style={{ fontFamily: 'Manrope, system-ui, sans-serif' }}>
        <header className="sticky top-0 z-40 bg-white/85 dark:bg-slate-950/85 backdrop-blur border-b border-slate-200 dark:border-slate-800">
          <div className="max-w-[1240px] mx-auto px-4 h-[68px] flex items-center gap-3">
            <div className="flex items-center gap-2.5 mr-auto min-w-0">
              <div className="w-10 h-10 flex-none rounded-xl bg-gradient-to-br from-emerald-500 to-cyan-600 grid place-items-center text-white shadow"><FlaskConical size={22} /></div>
              <div className="min-w-0 hidden sm:block"><div className="font-extrabold leading-tight">KimyoTest</div><div className="text-[12.5px] text-slate-500 leading-tight">DTM va Milliy Sertifikat</div></div>
            </div>
            <span title={CLOUD ? 'Ma’lumotlar Supabase bulut bazasida' : 'Supabase kalitlari kiritilmagan — ma’lumotlar shu brauzerda saqlanadi'}
              className={cx('hidden md:inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[13px] font-semibold', CLOUD ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300' : 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300')}>
              {CLOUD ? <><Cloud size={15} /> Bulut bazasi</> : <><HardDrive size={15} /> Lokal rejim</>}
            </span>
            <nav className="flex gap-1">
              <NavTab id="student" icon={<GraduationCap size={19} />}>O‘quvchi rejimi</NavTab>
              <NavTab id="admin" icon={<ShieldCheck size={19} />}>Admin panel</NavTab>
            </nav>
            <button aria-label={dark ? 'Yorug‘ rejim' : 'Tungi rejim'} onClick={() => setDark(!dark)} className="w-11 h-11 flex-none grid place-items-center rounded-xl border border-slate-200 dark:border-slate-700 hover:border-emerald-500 text-slate-600 dark:text-slate-300">{dark ? <Sun size={19} /> : <Moon size={19} />}</button>
          </div>
        </header>
        <main className="max-w-[1240px] mx-auto px-4 py-6 sm:py-8">
          {view === 'admin'
            ? (admin ? <AdminView version={version} onLock={lock} /> : restoring ? <div className="grid place-items-center py-20"><Spinner className="text-emerald-600" /></div> : <PinGate onUnlock={unlock} />)
            : <StudentView version={version} />}
        </main>
        <footer className="max-w-[1240px] mx-auto px-4 pb-8 text-[13px] text-slate-500 flex items-center gap-2">
          <Atom size={15} /> {CLOUD ? 'Ma’lumotlar Supabase (PostgreSQL) bulut bazasida saqlanadi.' : 'Lokal rejim: ma’lumotlar shu brauzer xotirasida (localStorage). Supabase kalitlarini .env fayliga kiriting.'}
        </footer>
        {similar && <SimilarModal source={similar} onClose={() => setSimilar(null)} />}
        <Toast toast={toast} />
      </div>
    </AppCtx.Provider>
  );
}
