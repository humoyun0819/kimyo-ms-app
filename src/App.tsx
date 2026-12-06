/**
 * KIMYO MS — Kimyo test bazasi, DTM va Milliy Sertifikat imtihonlariga tayyorgarlik.
 * Hammasi bitta faylda: ChemText renderer, 4 ta savol formati, aqlli matn yuklash,
 * o'xshash savol tuzish (AI / parametrik), Supabase + localStorage ma'lumotlar qatlami va butun UI.
 *
 * Paketlar: npm i @supabase/supabase-js xlsx lucide-react
 * .env:     VITE_SUPABASE_URL=...   VITE_SUPABASE_ANON_KEY=...   (bo'sh bo'lsa — localStorage rejimi)
 */
import React, { useState, useEffect, useMemo, useRef, useCallback, useContext, createContext } from 'react';
import { createClient } from '@supabase/supabase-js';
import * as XLSX from 'xlsx';
import {
  FlaskConical, Atom, Timer, Upload, Download, Search, Pencil, Trash2, Moon, Sun, GraduationCap, ShieldCheck,
  ChevronLeft, ChevronRight, CheckCircle2, XCircle, Database, Plus, Filter, X, Flag, Lightbulb, RotateCcw, Save,
  FileSpreadsheet, Clock, BookOpen, Trophy, Lock, LogOut, Cloud, HardDrive, Loader2, Image as ImageIcon,
  Wand2, Sparkles, Settings, Award, ClipboardPaste, Eye, Table2, Copy,
} from 'lucide-react';

/* =====================================================================
 * 1. KIMYOVIY MATN FORMATLAGICH (oddiy matn → Unicode)
 * ===================================================================== */
const SUB_MAP = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉', '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎',
  a: 'ₐ', e: 'ₑ', h: 'ₕ', i: 'ᵢ', j: 'ⱼ', k: 'ₖ', l: 'ₗ', m: 'ₘ', n: 'ₙ', o: 'ₒ', p: 'ₚ', r: 'ᵣ', s: 'ₛ', t: 'ₜ', u: 'ᵤ', v: 'ᵥ', x: 'ₓ' };
const SUP_MAP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '+': '⁺', '-': '⁻', '−': '⁻' };
const toSub = (s) => s.replace(/\d/g, (d) => SUB_MAP[d]);
const toSup = (s) => [...s].map((c) => SUP_MAP[c] ?? c).join('');
const EL = '[A-Z][a-z]?';
const GROUP = `\\((?:${EL}\\d*)+\\)\\d*`;
const UNIT = `(?:${EL}\\d*\vert{}${GROUP}|\\[(?:${EL}\\d*\vert{}${GROUP})+\\]\\d*)`;
const LETTER_CLS = 'A-Za-z0-9\\u00C0-\\u024F';
const FORMULA_RE = new RegExp(`(?<![${LETTER_CLS}])(\\d*)(${UNIT}+)([+\\-−]?)(?=$\vert{}[^${LETTER_CLS}])`, 'g');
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
    .replace(/\[ring:([a-z]+)\]/g, (_, n) => `⌬${RING_NAMES[n] ? ' ' + RING_NAMES[n] : ''}`) .replace(/(<=>\vert{}<->\vert{}->)\[[^\]\n]{1,40}\]/g, (_, a) => a) .replace(/^\s*\Vert{}.*$/gm, ' ') .replace(/\s*\n\s*/g, ' ')); }  /* ===================================================================== * 2. ChemText — halqalar, shartli strelkalar va Markdown jadvallar bilan renderer * ===================================================================== */ const hexPts = (cx, cy, r) => Array.from({ length: 6 }, (_, k) => { const a = (Math.PI / 180) * (60 * k - 90); return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; }); const pts = (arr) => arr.map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' ');  export function Ring({ name, className }) { const common = { fill: 'none', stroke: 'currentColor', strokeWidth: 2.6, strokeLinejoin: 'round' }; let body, vb = '0 0 60 60'; if (name === 'benzene' \vert{}\vert{} name === 'phenol') { const cy = name === 'phenol' ? 46 : 30; const h = hexPts(30, cy, 22); body = (<> <polygon points={pts(h)} {...common} /> <circle cx="30" cy={cy} r="12" {...common} strokeWidth="2" /> {name === 'phenol' && <><line x1="30" y1={cy - 22} x2="30" y2={cy - 33} {...common} /><text x="30" y="9" textAnchor="middle" fontSize="11" fontWeight="700" fill="currentColor">OH</text></>} </>); if (name === 'phenol') vb = '0 0 60 72'; } else if (name === 'cyclohexane') body = <polygon points={pts(hexPts(30, 30, 22))} {...common} />; else if (name === 'cyclopropane') body = <polygon points="30,8 53,48 7,48" {...common} />; else if (name === 'cyclobutane') body = <rect x="12" y="12" width="36" height="36" {...common} />; else return <span className="text-rose-600">[ring:{name}]</span>; return ( <svg viewBox={vb} role="img" aria-label={RING_NAMES[name]} className={cx('inline-block align-middle mx-1', name === 'phenol' ? 'h-[3.4em]' : 'h-[2.6em]', className)}> <title>{RING_NAMES[name]}</title>{body} </svg> ); }  function CondArrow({ sym, cond }) { const back = sym === '<=>' \vert{}\vert{} sym === '<->' \vert{}\vert{} sym === '⇄'; const line = (dir) => ( <span className="relative block h-[2px] bg-current my-[3px] mx-1"> <span className={cx('absolute -top-[4px] border-y-[5px] border-y-transparent', dir > 0 ? '-right-1 border-l-[7px] border-l-current' : '-left-1 border-r-[7px] border-r-current')} /> </span> ); return ( <span className="inline-flex flex-col items-stretch align-middle mx-1 leading-none min-w-[2.6em]"> <span className="text-[0.72em] px-1 text-center whitespace-nowrap">{formatChemistry(cond)}</span> {line(1)}{back && line(-1)} </span> ); }  const INLINE_SPLIT = /(\[ring:[a-z]+\]\vert{}(?:<=>\vert{}<->\vert{}->\vert{}⇄\vert{}→)\[[^\]\n]{1,40}\])/; function ChemInline({ text }) { return String(text).split(INLINE_SPLIT).map((part, i) => { if (i \% 2 === 0) return part ? <React.Fragment key={i}>{formatChemistry(part)}</React.Fragment> : null; const ring = part.match(/^\[ring:([a-z]+)\]$/); if (ring) return <Ring key={i} name={ring[1]} />; const m = part.match(/^(<=>\vert{}<->\vert{}->\vert{}⇄\vert{}→)\[(.+)\]$/); return <CondArrow key={i} sym={m[1]} cond={m[2]} />; }); }  function parseBlocks(text) { const lines = String(text ?? '').replace(/\r/g, '').split('\n'); const blocks = []; for (const line of lines) { const isRow = /^\s*\Vert{}.*\Vert{}\s*$/.test(line); const last = blocks[blocks.length - 1]; if (isRow) { if (last?.type === 'table') last.lines.push(line); else blocks.push({ type: 'table', lines: [line] }); } else if (last?.type === 'text') last.lines.push(line); else blocks.push({ type: 'text', lines: [line] }); } return blocks.map((b) => { if (b.type === 'text') return { type: 'text', text: b.lines.join('\n') }; const cells = (l) => l.trim().replace(/^\Vert{}\vert{}\Vert{}$/g, '').split('\vert{}').map((c) => c.trim()); const sep = (l) => /^\s*\Vert{}?\s*:?-{2,}/.test(l); const hasHead = b.lines.length > 1 && sep(b.lines[1]); const rows = b.lines.filter((l) => !sep(l)).map(cells); return { type: 'table', head: hasHead ? rows[0] : null, rows: hasHead ? rows.slice(1) : rows }; }); }  /** Savol, variant, izoh — hammasi shu orqali chiqariladi */ export function ChemText({ text, className }) { const blocks = useMemo(() => parseBlocks(text), [text]); if (!blocks.some((b) => b.type === 'table')) return <span className={cx('whitespace-pre-wrap', className)}><ChemInline text={text ?? ''} /></span>; return ( <div className={className}> {blocks.map((b, i) => b.type === 'text' ? (b.text.trim() ? <div key={i} className="whitespace-pre-wrap"><ChemInline text={b.text.replace(/^\n+\vert{}\n+$/g, '')} /></div> : null) : ( <div key={i} className="overflow-x-auto my-2"> <table className="border-collapse text-[0.92em] font-normal"> {b.head && <thead><tr>{b.head.map((c, k) => <th key={k} className="border border-slate-300 dark:border-slate-600 bg-slate-100 dark:bg-slate-800 px-3 py-1.5 text-left font-semibold"><ChemInline text={c} /></th>)}</tr></thead>} <tbody>{b.rows.map((r, k) => <tr key={k}>{r.map((c, j) => <td key={j} className="border border-slate-300 dark:border-slate-600 px-3 py-1.5"><ChemInline text={c} /></td>)}</tr>)}</tbody> </table> </div> ))} </div> ); }  /* ===================================================================== * 3. KONSTANTALAR, FORMATLAR, NAMUNAVIY SAVOLLAR * ===================================================================== */ const SECTIONS = ['Umumiy kimyo', 'Anorganik kimyo', 'Organik kimyo', 'Kimyoviy masalalar', 'Kimyo kitoblaridan testlar', 'Cho‘kmalar va tuzlar rangi', 'Moddalar nomi']; const TOPICS = { 'Umumiy kimyo': ['Atom tuzilishi', 'Davriy qonun', 'Kimyoviy bog‘lanish', 'Oksidlanish-qaytarilish', 'Kimyoviy kinetika va muvozanat', 'Eritmalar', 'Elektroliz'], 'Anorganik kimyo': ['Metallar', 'Metallmaslar', 'Kislota va asoslar', 'Tuzlar', 'Kompleks birikmalar'], 'Organik kimyo': ['Uglevodorodlar', 'Aromatik birikmalar', 'Spirtlar va fenollar', 'Aldegid va ketonlar', 'Karbon kislotalar', 'Uglevodlar', 'Oqsillar va aminlar'], 'Kimyoviy masalalar': ['Mol va massa', 'Gaz qonunlari', 'Eritma konsentratsiyasi', 'Tenglama bo‘yicha hisoblash'], 'Kimyo kitoblaridan testlar': ['7-sinf', '8-sinf', '9-sinf', '10-sinf', '11-sinf', 'Qo‘llanma'], 'Cho‘kmalar va tuzlar rangi': ['Cho‘kmalar rangi', 'Tuzlar rangi', 'Eritmalar rangi', 'Gazlar rangi'], 'Moddalar nomi': ['Trivial nomlar', 'IUPAC nomlar', 'Anorganik moddalar', 'Organik moddalar'], }; const TYPES = ['Nazariy savol', 'Reaksiya tenglamasi', 'Hisoblash masalasi']; const LEVELS = ['Oson', 'O‘rta', 'DTM / Murakkab']; const FORMATS = ['yopiq', 'moslashtirish', 'ochiq', 'yozma']; const FORMAT_LABEL = { yopiq: 'Yopiq test (A–D)', moslashtirish: 'Moslashtirish (A–F)', ochiq: 'Ochiq javobli', yozma: 'Yozma ish' }; const FORMAT_SHORT = { yopiq: 'Yopiq', moslashtirish: 'Moslashtirish', ochiq: 'Ochiq', yozma: 'Yozma' }; const FORMAT_COLOR = { yopiq: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300', moslashtirish: 'bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-300', ochiq: 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300', yozma: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300', }; const L4 = ['A', 'B', 'C', 'D']; const L6 = ['A', 'B', 'C', 'D', 'E', 'F']; const COLUMNS = ['savol', 'savol_formati', 'rasm_url', 'variant_a', 'variant_b', 'variant_c', 'variant_d', 'variant_e', 'variant_f', 'togri_javob', 'bolim', 'mavzu', 'turi', 'qiyinlik', 'izoh', 'is_national_certificate'];  const LOCAL_ADMIN_PIN = '1234'; const BATCH_SIZE = 500; const PRACTICE_LIMIT = 100; const PER_PAGE = 20; const MS_PLAN = { yopiq: 32, moslashtirish: 3, ochiq: 5, yozma: 3, part1Min: 100, part2Min: 80 }; const DTM_PLAN = { count: 30, minutes: 60 };  let seq = 0; const newId = () => 'q' + Date.now().toString(36) + (seq++).toString(36) + Math.random().toString(36).slice(2, 6); const cx = (...c) => c.filter(Boolean).join(' ');  const BLANK_Q = { savol: '', format: 'yopiq', rasm: '', a: '', b: '', c: '', d: '', e: '', f: '', togri: 'A', bolim: SECTIONS[0], mavzu: TOPICS[SECTIONS[0]][0], turi: TYPES[0], qiyinlik: LEVELS[0], izoh: '', ms: false };  const POS = { s1: 0, s2: 2, s3: 1, s4: 3, s5: 1, s6: 2, s7: 0, s8: 3, s9: 1, s10: 2 }; const yq = (id, savol, opts, bolim, mavzu, turi, qiyinlik, izoh, ms = false) => { const o = [...opts], t = POS[id] ?? 0; [o[0], o[t]] = [o[t], o[0]]; return { ...BLANK_Q, id, savol, format: 'yopiq', a: o[0], b: o[1], c: o[2], d: o[3], togri: L4[t], bolim, mavzu, turi, qiyinlik, izoh, ms }; }; const SAMPLE = [ yq('s1', 'Fe3+ ionidagi elektronlar soni nechta?', ['23', '26', '29', '24'], 'Umumiy kimyo', 'Atom tuzilishi', 'Nazariy savol', 'Oson', 'Temirning tartib raqami 26, ya’ni neytral Fe atomida 26 ta elektron bor. Fe3+ ioni hosil bo‘lganda atom 3 ta elektron beradi (avval 4s, so‘ng 3d pog‘onachadan): 26 − 3 = 23. Elektron konfiguratsiyasi: [Ar]3d5.', true), yq('s2', 'KMnO4 + HCl -> KCl + MnCl2 + Cl2 + H2O reaksiyasi tenglashtirilganda barcha koeffitsientlar yig‘indisi nechaga teng?', ['35', '33', '29', '37'], 'Umumiy kimyo', 'Oksidlanish-qaytarilish', 'Reaksiya tenglamasi', 'DTM / Murakkab', 'Elektron balans: Mn^+7 + 5e- -> Mn^+2 (oksidlovchi, ×2); 2Cl- − 2e- -> Cl2 (qaytaruvchi, ×5). Tenglama: 2KMnO4 + 16HCl -> 2KCl + 2MnCl2 + 5Cl2 + 8H2O. HCl ning 10 ta molekulasi qaytaruvchi, 6 tasi esa tuz hosil qilishga (muhit) sarflanadi. Yig‘indi: 2 + 16 + 2 + 2 + 5 + 8 = 35.', true), yq('s3', 'Quyidagi zarrachalardan qaysi biri faqat oksidlovchilik xossasini namoyon qiladi?', ['MnO4-', 'Fe2+', 'SO3^2-', 'NO2-'], 'Umumiy kimyo', 'Oksidlanish-qaytarilish', 'Nazariy savol', 'O‘rta', 'Element o‘zining eng yuqori oksidlanish darajasida bo‘lsa, u faqat elektron qabul qila oladi, ya’ni faqat oksidlovchi bo‘ladi. MnO4- da marganes +7 (eng yuqori) holatda. Fe2+ (+2), SO3^2- dagi oltingugurt (+4) va NO2- dagi azot (+3) oraliq holatda — ular ham oksidlovchi, ham qaytaruvchi bo‘la oladi.'), yq('s4', 'Ca3(PO4)2 tarkibidagi fosforning massa ulushini (\%) aniqlang.', ['20,0', '41,3', '38,7', '10,0'], 'Anorganik kimyo', 'Tuzlar', 'Hisoblash masalasi', 'O‘rta', 'M(Ca3(PO4)2) = 3·40 + 2·31 + 8·16 = 310 g/mol. Fosforning massasi: 2·31 = 62 g. ω(P) = 62 / 310 · 100\% = 20,0\%. (41,3\% — kislorodning, 38,7\% — kalsiyning ulushi.)'), yq('s5', 'Normal sharoitda 11,2 l karbonat angidrid (CO2) gazining massasini (g) hisoblang.', ['22', '44', '11', '33'], 'Kimyoviy masalalar', 'Gaz qonunlari', 'Hisoblash masalasi', 'Oson', 'Normal sharoitda istalgan gazning molyar hajmi V_m = 22,4 l/mol. n(CO2) = 11,2 / 22,4 = 0,5 mol. M(CO2) = 12 + 2·16 = 44 g/mol. m = n·M = 0,5·44 = 22 g.', true), yq('s6', '13 g rux mo‘l miqdordagi xlorid kislota bilan to‘liq reaksiyaga kirishdi. Ajralgan vodorod hajmini (l, n.sh.) va hosil bo‘lgan tuz massasini (g) aniqlang.', ['4,48 l; 27,2 g', '2,24 l; 13,6 g', '4,48 l; 13,6 g', '8,96 l; 27,2 g'], 'Kimyoviy masalalar', 'Tenglama bo‘yicha hisoblash', 'Hisoblash masalasi', 'DTM / Murakkab', 'Zn + 2HCl -> ZnCl2 + H2↑. n(Zn) = 13 / 65 = 0,2 mol. Tenglama bo‘yicha n(H2) = n(ZnCl2) = 0,2 mol. V(H2) = 0,2·22,4 = 4,48 l. M(ZnCl2) = 65 + 71 = 136 g/mol, m(ZnCl2) = 0,2·136 = 27,2 g.', true), yq('s7', 'Alkanlarning umumiy formulasini ko‘rsating.', ['CₙH₂ₙ₊₂', 'CₙH₂ₙ', 'CₙH₂ₙ₋₂', 'CₙH₂ₙ₋₆'], 'Organik kimyo', 'Uglevodorodlar', 'Nazariy savol', 'Oson', 'Alkanlar — to‘yingan uglevodorodlar: barcha uglerod atomlari sp3-gibridlangan va faqat σ-bog‘lar bilan bog‘langan. Umumiy formulasi CₙH₂ₙ₊₂ (CH4, C2H6, C3H8). CₙH₂ₙ — alkenlar va sikloalkanlar, CₙH₂ₙ₋₂ — alkinlar va alkadiyenlar, CₙH₂ₙ₋₆ — arenlar.'), yq('s8', 'Propenga vodorod bromid (HBr) birikkanda asosan qaysi mahsulot hosil bo‘ladi?', ['2-brompropan', '1-brompropan', '1,2-dibrompropan', 'propan'], 'Organik kimyo', 'Uglevodorodlar', 'Reaksiya tenglamasi', 'O‘rta', 'Markovnikov qoidasi: nosimmetrik alkenga HX birikkanda vodorod ko‘proq vodorodli uglerod atomiga, galogen esa kamroq vodorodli uglerodga birikadi. CH3-CH=CH2 + HBr -> CH3-CHBr-CH3 (2-brompropan). Sababi — oraliq ikkilamchi karbokation birlamchisiga qaraganda barqarorroq.'), yq('s9', 'Quyidagi moddalardan qaysi biri metall natriy bilan reaksiyaga kirishadi, lekin NaOH eritmasi bilan reaksiyaga kirishmaydi?', ['Etanol (C2H5OH)', 'Fenol [ring:phenol]', 'Sirka kislota (CH3COOH)', 'Benzol [ring:benzene]'], 'Organik kimyo', 'Spirtlar va fenollar', 'Nazariy savol', 'DTM / Murakkab', 'Spirtlarning kislotalik xossasi juda kuchsiz (suvdan ham kuchsiz), shuning uchun etanol faqat faol metallar bilan reaksiyaga kirishadi: 2C2H5OH + 2Na -> 2C2H5ONa + H2↑, ishqor bilan esa reaksiya bermaydi. Fenolda benzol halqasi ta’sirida O–H bog‘i qutblangan, u ham Na, ham NaOH bilan reaksiyaga kirishadi. Sirka kislota ikkalasi bilan ham reaksiyaga kirishadi. Benzolda gidroksil guruh yo‘q.'), yq('s10', 'Fe2O3 + CO -> Fe + CO2 reaksiyasida qaytaruvchini va tenglamada uning oldidagi koeffitsientni aniqlang.', ['CO; 3', 'Fe2O3; 1', 'CO; 2', 'Fe; 2'], 'Anorganik kimyo', 'Metallar', 'Reaksiya tenglamasi', 'O‘rta', 'C^+2 − 2e- -> C^+4 (CO qaytaruvchi); Fe^+3 + 3e- -> Fe^0 (Fe2O3 oksidlovchi). EKUK = 6: Fe2O3 + 3CO ->[t°] 2Fe + 3CO2. Qaytaruvchi — CO, koeffitsienti 3. Bu reaksiya domna pechida cho‘yan olishning asosidir.'), { ...BLANK_Q, id: 's11', format: 'moslashtirish', ms: true, bolim: 'Organik kimyo', mavzu: 'Uglevodorodlar', turi: 'Nazariy savol', qiyinlik: 'O‘rta', savol: 'Modda va u mansub bo‘lgan birikmalar sinfini moslashtiring.\n1) C6H6 [ring:benzene]\n2) C2H5OH\n3) CH3COOH', a: 'Alkan', b: 'Aren', c: 'Karbon kislota', d: 'Bir atomli spirt', e: 'Aldegid', f: 'Alkin', togri: 'B,D,C', izoh: 'C6H6 — benzol, eng oddiy aren (aromatik uglevodorod). C2H5OH — etanol, to‘yingan bir atomli spirt (–OH guruh). CH3COOH — sirka kislota, karboksil guruh (–COOH) tutgan karbon kislota.' }, { ...BLANK_Q, id: 's12', format: 'moslashtirish', ms: true, bolim: 'Umumiy kimyo', mavzu: 'Atom tuzilishi', turi: 'Nazariy savol', qiyinlik: 'DTM / Murakkab', savol: 'Element va uning asosiy holatdagi valent elektronlari konfiguratsiyasini moslashtiring.\n1) Na\n2) Cl\n3) Fe', a: '3s2 3p6', b: '3d6 4s2', c: '3s1', d: '3d5 4s1', e: '3s2 3p5', f: '2s2 2p6', togri: 'C,E,B', izoh: 'Na (Z = 11): 1s2 2s2 2p6 3s1. Cl (Z = 17): [Ne]3s2 3p5. Fe (Z = 26): [Ar]3d6 4s2. 3d5 4s1 — xrom (Cr) uchun xos «elektron sakrashi».' }, { ...BLANK_Q, id: 's13', format: 'ochiq', ms: true, bolim: 'Kimyoviy masalalar', mavzu: 'Mol va massa', turi: 'Hisoblash masalasi', qiyinlik: 'Oson', savol: '0,25 mol H2SO4 ning massasini (g) toping.', togri: '24,5', izoh: 'M(H2SO4) = 2·1 + 32 + 4·16 = 98 g/mol. m = n·M = 0,25·98 = 24,5 g.' }, { ...BLANK_Q, id: 's14', format: 'ochiq', ms: true, bolim: 'Kimyoviy masalalar', mavzu: 'Eritma konsentratsiyasi', turi: 'Hisoblash masalasi', qiyinlik: 'O‘rta', savol: '200 g 15\% li NaCl eritmasiga 50 g suv qo‘shildi. Hosil bo‘lgan eritmadagi tuzning massa ulushini (\%) toping.', togri: '12', izoh: 'm(NaCl) = 200·0,15 = 30 g. Yangi eritma massasi: 200 + 50 = 250 g. ω = 30 / 250 · 100\% = 12\%.' }, { ...BLANK_Q, id: 's15', format: 'ochiq', bolim: 'Kimyoviy masalalar', mavzu: 'Gaz qonunlari', turi: 'Hisoblash masalasi', qiyinlik: 'O‘rta', savol: 'Normal sharoitda 5,6 l ammiak (NH3) necha gramm keladi?', togri: '4,25', izoh: 'n(NH3) = 5,6 / 22,4 = 0,25 mol. M(NH3) = 14 + 3 = 17 g/mol. m = 0,25·17 = 4,25 g.' }, { ...BLANK_Q, id: 's16', format: 'yozma', ms: true, bolim: 'Organik kimyo', mavzu: 'Aromatik birikmalar', turi: 'Reaksiya tenglamasi', qiyinlik: 'DTM / Murakkab', togri: '', savol: 'Quyidagi o‘zgarishlar zanjirini amalga oshirish uchun reaksiya tenglamalarini yozing va sharoitlarini ko‘rsating:\n[ring:benzene] -> C6H5NO2 -> C6H5NH2\n1) Benzolni nitrolash reaksiyasini yozing.\n2) Nitrobenzolning qaytarilish (Zinin) reaksiyasini yozing.\n3) 39 g benzoldan nazariy jihatdan necha gramm anilin olish mumkin?', izoh: '1) C6H6 + HNO3 ->[H2SO4 (kons.), t°] C6H5NO2 + H2O\n2) C6H5NO2 + 6[H] ->[Fe, HCl] C6H5NH2 + 2H2O (N. N. Zinin reaksiyasi)\n3) n(C6H6) = 39 / 78 = 0,5 mol → n(C6H5NH2) = 0,5 mol; M(C6H5NH2) = 93 g/mol; m = 0,5·93 = 46,5 g.' }, { ...BLANK_Q, id: 's17', format: 'yozma', ms: true, bolim: 'Kimyoviy masalalar', mavzu: 'Tenglama bo‘yicha hisoblash', turi: 'Hisoblash masalasi', qiyinlik: 'DTM / Murakkab', togri: '', savol: 'Jadvalda ko‘rsatilgan moddalar suvda eritilib, eritmalar aralashtirildi.\n\vert{} Modda \vert{} Massa (g) \vert{}\n\vert{}---\vert{}---\vert{}\n\vert{} NaOH \vert{} 8 \vert{}\n\vert{} HCl \vert{} 3,65 \vert{}\n1) Reaksiya tenglamasini yozing.\n2) Qaysi modda ortiqcha olingan va necha mol ortib qoladi?\n3) Hosil bo‘lgan tuz massasini hisoblang.\n4) Hosil bo‘lgan eritma muhitini aniqlang.', izoh: '1) NaOH + HCl -> NaCl + H2O\n2) n(NaOH) = 8 / 40 = 0,2 mol; n(HCl) = 3,65 / 36,5 = 0,1 mol. NaOH ortiqcha: 0,2 − 0,1 = 0,1 mol.\n3) n(NaCl) = n(HCl) = 0,1 mol; m(NaCl) = 0,1·58,5 = 5,85 g.\n4) Ortiqcha ishqor qolgani uchun muhit ishqoriy (pH > 7).' }, ];  const TEMPLATE_ROWS = [ { savol: 'H2SO4 ning molyar massasini (g/mol) aniqlang.', savol_formati: 'yopiq', variant_a: '98', variant_b: '96', variant_c: '100', variant_d: '82', togri_javob: 'A', bolim: 'Kimyoviy masalalar', mavzu: 'Mol va massa', turi: 'Hisoblash masalasi', qiyinlik: 'Oson', izoh: 'M(H2SO4) = 2·1 + 32 + 4·16 = 98 g/mol.', is_national_certificate: 'ha' }, { savol: 'Ion va uning nomini moslashtiring.\n1) SO4^2-\n2) NO3-\n3) PO4^3-', savol_formati: 'moslashtirish', variant_a: 'Nitrat', variant_b: 'Sulfit', variant_c: 'Sulfat', variant_d: 'Fosfat', variant_e: 'Nitrit', variant_f: 'Karbonat', togri_javob: '1-C, 2-A, 3-D', bolim: 'Anorganik kimyo', mavzu: 'Tuzlar', turi: 'Nazariy savol', qiyinlik: 'Oson', izoh: '', is_national_certificate: 'ha' }, { savol: '4,48 l (n.sh.) kislorodning massasini (g) toping.', savol_formati: 'ochiq', togri_javob: '6,4', bolim: 'Kimyoviy masalalar', mavzu: 'Gaz qonunlari', turi: 'Hisoblash masalasi', qiyinlik: 'Oson', izoh: 'n = 4,48 / 22,4 = 0,2 mol; m = 0,2·32 = 6,4 g.', is_national_certificate: 'yo‘q' }, { savol: 'Etilendan etanol, so‘ng etilatsetat olish reaksiyalarini yozing.\n1) Gidratlanish\n2) Eterifikatsiya', savol_formati: 'yozma', togri_javob: '', bolim: 'Organik kimyo', mavzu: 'Spirtlar va fenollar', turi: 'Reaksiya tenglamasi', qiyinlik: 'O‘rta', izoh: '1) C2H4 + H2O ->[H3PO4, t°, p] C2H5OH\n2) C2H5OH + CH3COOH <=>[H2SO4] CH3COOC2H5 + H2O', is_national_certificate: 'ha' }, ];  /* ===================================================================== * 4. JAVOBLARNI TEKSHIRISH * ===================================================================== */ const normOpen = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, '').replace(/,/g, '.').replace(/[−–]/g, '-'); const NUMERIC = /^-?\d*\.?\d+$/; export function openMatches(input, key) { const a = normOpen(input); if (!a) return false; return String(key ?? '').split('\vert{}').some((k) => { const b = normOpen(k); if (!b) return false; if (a === b) return true; const aa = NUMERIC.test(b) ? a.replace(/[a-z\%°³]+$/, '') : a;   // "45,2 g" ham qabul qilinadi return NUMERIC.test(aa) && NUMERIC.test(b) && Math.abs(parseFloat(aa) - parseFloat(b)) < 1e-9; }); } export function parseMatching(savol) { const lines = String(savol ?? '').split('\n'); const items = [], context = []; for (const l of lines) { const m = l.match(/^\s*([1-3])\s*[).:]\s*(.+)$/); if (m && items.length < 3 && +m[1] === items.length + 1) items.push(m[2]); else context.push(l); } while (items.length < 3) items.push(`${items.length + 1}-band`);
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
  if (n.includes('kitob')) return SECTIONS[4];
  if (n.includes('chokma') || n.includes('rang')) return SECTIONS[5];
  if (n.includes('nom')) return SECTIONS[6];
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
function rowsToQuestions(rows) {
  const valid = [], errors = [];
  let warnings = 0;
  rows.forEach((raw, i) => {
    const r = pickColumns(raw);
    if (!Object.values(r).some((x) => String(x ?? '').trim())) return;
    const res = normalizeQuestion(r);
    if (res.error) errors.push({ row: i + 2, msg: res.error });
    else { valid.push(res.q); if (res.warn) warnings++; }
  });
  return { valid, errors, warnings };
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
    let savol = stem.join('\n').replace(RX_QNUM, '').trim();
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
  if (!changes || q.format === 'yozma' && !/\d/.test(q.savol)) return null;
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
