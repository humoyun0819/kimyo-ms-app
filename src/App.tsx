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
  s
