import { useState, useRef, useEffect } from 'react';
import type { KeyboardEvent, ChangeEvent, ClipboardEvent } from 'react';
import * as XLSX from 'xlsx';

interface Message {
  sender: 'user' | 'ai';
  text: string;
}

interface AttachedFile {
  name: string;
  size: number;
  mimeType: string;
  data?: string;
  fileUri?: string;
  isText?: boolean;
  isFileApi?: boolean;
  imageAssets?: EmbeddedImage[];
}

interface EmbeddedImage {
  name: string;
  mimeType: string;
  data: string;
  sourcePage?: number;
}

interface PendingConfirmation {
  token: string;
  action: string;
}

const ENV = ((import.meta as unknown as { env?: Record<string, string> }).env) || {};
const SB_URL = String(ENV.VITE_SUPABASE_URL ?? '').trim().replace(/\/$/, '');
const SB_KEY = String(ENV.VITE_SUPABASE_ANON_KEY ?? '').trim();

const STUDENT_KEY = 'kimyo-student-chat';
const ADMIN_KEY = 'kimyo-admin-chat';
const MEMORY_KEY = 'kimyo-admin-memory';
const INLINE_LIMIT = 3 * 1024 * 1024;
const TEXT_INLINE_LIMIT = 2.5 * 1024 * 1024;
const PDF_INLINE_LIMIT = 512 * 1024;
const PDF_PAGE_RENDER_MAX = 1200;

export async function uploadLargeFileToGemini(
  blob: Blob,
  name: string,
  mimeType: string,
  adminPin: string
): Promise<{ fileUri: string; mimeType: string }> {
  if (!SB_URL || !SB_KEY) {
    throw new Error('Katta fayllarni yuklash uchun Supabase ulangan bo‘lishi kerak.');
  }

  const ext = (name.split('.').pop() || 'bin').replace(/[^a-zA-Z0-9]/g, '').slice(0, 10) || 'bin';
  const storagePath = `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const sbRes = await fetch(`${SB_URL}/storage/v1/object/ai-uploads/${storagePath}`, {
    method: 'POST',
    headers: {
      apikey: SB_KEY,
      Authorization: `Bearer ${SB_KEY}`,
      'Content-Type': mimeType || 'application/octet-stream',
      'x-upsert': 'true'
    },
    body: blob
  });

  if (!sbRes.ok) {
    const errText = await sbRes.text();
    if (/bucket not found|not found/i.test(errText)) {
      throw new Error('Supabase’da "ai-uploads" ombori topilmadi — SQL Editor’da avvalgi buyruqni ishga tushiring.');
    }
    throw new Error(`Ombor xatosi (${sbRes.status}): ${errText.slice(0, 140)}`);
  }

  const trRes = await fetch('/api/gemini', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'transfer_to_google', adminPin, storagePath, fileName: name, mimeType })
  });
  const trText = await trRes.text();
  let trData: { fileUri?: string; mimeType?: string; error?: string } = {};
  try { trData = JSON.parse(trText); } catch { throw new Error(`Server xatosi (${trRes.status}): ${trText.slice(0, 140)}`); }
  if (!trRes.ok || !trData.fileUri) {
    throw new Error(trData.error || 'Faylni Google AI ga o‘tkazib bo‘lmadi.');
  }
  return { fileUri: trData.fileUri, mimeType: trData.mimeType || mimeType };
}

const STUDENT_WELCOME: Message = {
  sender: 'ai',
  text: 'Assalomu alaykum! Men KIMYO MS sun’iy intellekt ustoziman. Kimyodan istalgan savolingizni yozing!'
};

const ADMIN_WELCOME: Message = {
  sender: 'ai',
  text: 'Assalomu alaykum, ustoz! Men Gemini Yordamchiman. Word (.docx), PDF, Excel, ZIP, rasm, CSV yoki istalgan boshqa fayllarni yuklab, buyruqlaringizni berishingiz mumkin.'
};

function loadList<T>(key: string, fallback: T[]): T[] {
  try {
    const saved = localStorage.getItem(key);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // ignore
  }
  return fallback;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function guessMimeType(file: File): string {
  if (file.type) return file.type;
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const map: Record<string, string> = {
    pdf: 'application/pdf',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    m4a: 'audio/mp4',
    mp4: 'video/mp4',
    webm: 'video/webm',
    txt: 'text/plain',
    csv: 'text/csv',
    md: 'text/markdown',
    json: 'application/json',
    html: 'text/html',
    xml: 'application/xml',
  };
  return map[ext] || 'application/octet-stream';
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      resolve(res.includes(',') ? res.split(',')[1] : res);
    };
    reader.onerror = () => reject(new Error('Faylni o‘qib bo‘lmadi'));
    reader.readAsDataURL(blob);
  });
}

async function compressImageToBase64(file: File, maxDim = 1600): Promise<{ data: string; mimeType: string }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('Rasmni o‘qib bo‘lmadi'));
      i.src = url;
    });
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas xatosi');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    return { data: dataUrl.split(',')[1] || '', mimeType: 'image/jpeg' };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function compressImageAsset(name: string, mimeType: string, bytes: Uint8Array): Promise<EmbeddedImage> {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  const blob = new Blob([buffer], { type: mimeType });
  const compressed = await compressImageToBase64(new File([blob], name, { type: mimeType }), 1200);
  return { name, mimeType: compressed.mimeType, data: compressed.data };
}

export async function unzipEntries(file: File, includeAll = false): Promise<Map<string, Uint8Array>> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  const minPos = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minPos; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return new Map();

  const entries = new Map<string, Uint8Array>();
  const entryCount = view.getUint16(eocd + 10, true);
  let pos = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder('utf-8');

  for (let i = 0; i < entryCount && pos + 46 <= bytes.length; i++) {
    if (view.getUint32(pos, true) !== 0x02014b50) break;
    const method = view.getUint16(pos + 10, true);
    const compSize = view.getUint32(pos + 20, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));

    const neededEntry = includeAll ||
      name === 'word/document.xml' ||
      name === 'word/_rels/document.xml.rels' ||
      /^word\/media\//i.test(name) ||
      /^xl\/media\//i.test(name) ||
      /^xl\/drawings\/.*\.xml$/i.test(name) ||
      /^xl\/drawings\/_rels\/.*\.rels$/i.test(name) ||
      /^xl\/worksheets\/_rels\/.*\.rels$/i.test(name) ||
      name === 'xl/workbook.xml' ||
      name === 'xl/_rels/workbook.xml.rels' ||
      /^Pictures\//i.test(name);
    if (
      neededEntry &&
      !name.endsWith('/') &&
      localOffset + 30 <= bytes.length &&
      view.getUint32(localOffset, true) === 0x04034b50
    ) {
      const localNameLen = view.getUint16(localOffset + 26, true);
      const localExtraLen = view.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + localNameLen + localExtraLen;
      const compressed = bytes.slice(dataStart, dataStart + compSize);
      if (method === 0) entries.set(name, compressed);
      else if (method === 8) {
        const stream = new DecompressionStream('deflate-raw');
        const decompressed = new Response(stream.readable).arrayBuffer();
        const writer = stream.writable.getWriter();
        await writer.write(compressed);
        await writer.close();
        entries.set(name, new Uint8Array(await decompressed));
      }
    }

    pos += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function extractSupportedZipFile(file: File): Promise<File> {
  const entries = await unzipEntries(file, true);
  const supported = Array.from(entries.entries()).filter(([name]) =>
    !/(^|\/)(__macosx)\//i.test(name) &&
    /\.(docx|pdf|xlsx|xls|ods|txt|csv|md|json|html?|xml|png|jpe?g|webp|gif)$/i.test(name)
  );
  if (!supported.length) {
    throw new Error('ZIP ichida Word (.docx), PDF, Excel, matn yoki rasm fayli topilmadi.');
  }

  supported.sort((a, b) => {
    const priority = (name: string) => {
      if (/\.docx$/i.test(name)) return 0;
      if (/\.pdf$/i.test(name)) return 1;
      if (/\.(xlsx|xls|ods)$/i.test(name)) return 2;
      if (/\.(png|jpe?g|webp|gif)$/i.test(name)) return 3;
      return 4;
    };
    return priority(a[0]) - priority(b[0]);
  });

  if (supported.length > 1) {
    throw new Error(`ZIP ichida ${supported.length} ta ishlatiladigan fayl bor. Hozircha bir ZIP ichidan bittadan fayl yuboring.`);
  }

  const [name, bytes] = supported[0];
  const baseName = name.split('/').filter(Boolean).pop() || name;
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  const blob = new Blob([buffer], { type: guessMimeType(new File([buffer], baseName)) });
  return new File([blob], baseName, { type: blob.type });
}

function mimeTypeForImagePath(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase();
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'svg') return 'image/svg+xml';
  return 'image/png';
}

function resolveArchiveTarget(basePath: string, target: string): string {
  const parts = target.startsWith('/') ? [] : basePath.split('/').filter(Boolean);
  for (const part of target.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/');
}

async function renderPdfPages(file: File): Promise<EmbeddedImage[]> {
  const [pdfjsLib, worker] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url')
  ]);
  pdfjsLib.GlobalWorkerOptions.workerSrc = worker.default;
  const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
  const images: EmbeddedImage[] = [];

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    const page = await pdf.getPage(pageNumber);
    const originalViewport = page.getViewport({ scale: 1 });
    const scale = Math.min(1.5, PDF_PAGE_RENDER_MAX / Math.max(originalViewport.width, originalViewport.height));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(viewport.width));
    canvas.height = Math.max(1, Math.ceil(viewport.height));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('PDF sahifasini rasmga aylantirib bo‘lmadi.');
    await page.render({ canvas, canvasContext: context, viewport }).promise;
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => result ? resolve(result) : reject(new Error('PDF sahifasi rasm sifatida saqlanmadi.')), 'image/jpeg', 0.78);
    });
    const data = await blobToBase64(blob);
    images.push({
      name: `${file.name} — PDF ${pageNumber}-sahifa`,
      mimeType: 'image/jpeg',
      data,
      sourcePage: pageNumber
    });
    canvas.width = 0;
    canvas.height = 0;
  }

  return images;
}

export async function extractPdfText(file: File): Promise<string> {
  const [pdfjsLib, worker] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url')
  ]);
  pdfjsLib.GlobalWorkerOptions.workerSrc = worker.default;
  const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
  const pages: string[] = [];

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    pages.push(content.items.map((item) => 'str' in item ? item.str : '').join(' '));
  }

  return pages.join('\n');
}

function readWordParagraph(pEl: Element, imageIndexByRelationship: Map<string, number> = new Map()): string {
  const parts: string[] = [];
  const walk = (node: Element) => {
    for (const child of Array.from(node.children)) {
      const tag = child.localName;
      if (tag === 'r') {
        const rPr = Array.from(child.children).find((c) => c.localName === 'rPr');
        const va = rPr ? Array.from(rPr.children).find((c) => c.localName === 'vertAlign') : null;
        const val = va?.getAttribute('w:val') || va?.getAttribute('val') || '';
        let runText = '';
        for (const rc of Array.from(child.children)) {
          if (rc.localName === 't') runText += rc.textContent || '';
          else if (rc.localName === 'tab') runText += '\t';
          else if (rc.localName === 'br' || rc.localName === 'cr') runText += '\n';
          else if (rc.localName === 'drawing' || rc.localName === 'pict') {
            const blips = Array.from(rc.getElementsByTagName('*')).filter((el) => el.localName === 'blip');
            for (const blip of blips) {
              const relationshipId = blip.getAttribute('r:embed') || blip.getAttribute('embed') || '';
              const imageIndex = imageIndexByRelationship.get(relationshipId);
              if (imageIndex) parts.push(`[RASM ${imageIndex}]`);
            }
          }
        }
        if (val === 'superscript' && /^[+\-−\d]+$/.test(runText.trim())) {
          parts.push(`^{${runText.trim()}}`);
        } else {
          parts.push(runText);
        }
      } else if (tag === 'hyperlink' || tag === 'ins' || tag === 'smartTag' || tag === 'sdt' || tag === 'sdtContent') {
        walk(child);
      }
    }
  };
  walk(pEl);
  return parts.join('');
}

export async function extractDocx(file: File): Promise<{ text: string; imageAssets: EmbeddedImage[] }> {
  const entries = await unzipEntries(file);
  const xmlBytes = entries.get('word/document.xml');
  if (!xmlBytes) throw new Error('Word (.docx) fayli ichidan matn topilmadi.');
  const xml = new TextDecoder('utf-8').decode(xmlBytes);
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const relationshipsXml = entries.get('word/_rels/document.xml.rels');
  const relationshipsDoc = relationshipsXml
    ? new DOMParser().parseFromString(new TextDecoder('utf-8').decode(relationshipsXml), 'application/xml')
    : null;
  const targetsByRelationship = new Map<string, string>();
  for (const relation of Array.from(relationshipsDoc?.getElementsByTagName('*') || [])) {
    if (relation.localName !== 'Relationship' || !String(relation.getAttribute('Type') || '').endsWith('/image')) continue;
    const target = resolveArchiveTarget('word', relation.getAttribute('Target') || '');
    targetsByRelationship.set(relation.getAttribute('Id') || '', target);
  }
  const imageIndexByRelationship = new Map<string, number>();
  const imageAssets: EmbeddedImage[] = [];
  const blips = Array.from(doc.getElementsByTagName('*')).filter((el) => el.localName === 'blip');
  for (const blip of blips) {
    const relationshipId = blip.getAttribute('r:embed') || blip.getAttribute('embed') || '';
    if (!relationshipId || imageIndexByRelationship.has(relationshipId)) continue;
    const target = targetsByRelationship.get(relationshipId);
    const imageBytes = target ? entries.get(target) : null;
    if (!target || !imageBytes) continue;
    const imageIndex = imageAssets.length + 1;
    imageIndexByRelationship.set(relationshipId, imageIndex);
    imageAssets.push(await compressImageAsset(
      `${file.name} — Rasm ${imageIndex}`,
      mimeTypeForImagePath(target),
      imageBytes
    ));
  }
  const body = Array.from(doc.getElementsByTagName('*')).find((el) => el.localName === 'body');
  if (!body) throw new Error('Word hujjatini o‘qib bo‘lmadi.');

  const lines: string[] = [];
  for (const el of Array.from(body.children)) {
    if (el.localName === 'p') {
      const txt = readWordParagraph(el, imageIndexByRelationship).trimEnd();
      if (txt.trim()) lines.push(txt);
    } else if (el.localName === 'tbl') {
      const rows: string[][] = [];
      for (const tr of Array.from(el.children).filter((c) => c.localName === 'tr')) {
        const cells = Array.from(tr.children)
          .filter((c) => c.localName === 'tc')
          .map((tc) =>
            Array.from(tc.children)
              .filter((c) => c.localName === 'p')
              .map((p) => readWordParagraph(p, imageIndexByRelationship).trim())
              .filter(Boolean)
              .join(' ')
              .replace(/\|/g, '/')
          );
        if (cells.length) rows.push(cells);
      }
      if (rows.length) {
        const cols = Math.max(...rows.map((r) => r.length));
        const pad = (r: string[]) => Array.from({ length: cols }, (_, i) => r[i] || '').join(' | ');
        lines.push('');
        lines.push(`| ${pad(rows[0])} |`);
        lines.push(`| ${Array.from({ length: cols }, () => '---').join(' | ')} |`);
        for (let r = 1; r < rows.length; r++) {
          lines.push(`| ${pad(rows[r])} |`);
        }
        lines.push('');
      }
    }
  }
  const result = lines.join('\n').trim();
  if (!result) throw new Error('Word hujjati bo‘sh yoki faqat rasmlardan iborat (rasmli hujjatni PDF qilib yuklang).');
  return { text: result, imageAssets };
}

async function extractSpreadsheetImages(
  file: File,
  entries: Map<string, Uint8Array>,
  sheetNames: string[]
): Promise<EmbeddedImage[]> {
  const decoder = new TextDecoder('utf-8');
  const parseXml = (path: string) => {
    const bytes = entries.get(path);
    return bytes ? new DOMParser().parseFromString(decoder.decode(bytes), 'application/xml') : null;
  };
  const relationshipPath = (path: string) => {
    const parts = path.split('/');
    const filename = parts.pop() || '';
    return [...parts, '_rels', `${filename}.rels`].join('/');
  };
  const relationships = (path: string) => {
    const document = parseXml(path);
    return new Map(
      Array.from(document?.getElementsByTagName('*') || [])
        .filter((element) => element.localName === 'Relationship')
        .map((element) => [element.getAttribute('Id') || '', element.getAttribute('Target') || ''])
    );
  };

  const workbook = parseXml('xl/workbook.xml');
  const workbookRels = relationships('xl/_rels/workbook.xml.rels');
  const sheetPaths = new Map<string, string>();
  for (const sheet of Array.from(workbook?.getElementsByTagName('*') || [])) {
    if (sheet.localName !== 'sheet') continue;
    const relId = sheet.getAttribute('r:id') || sheet.getAttribute('id') || '';
    const target = workbookRels.get(relId);
    if (target) sheetPaths.set(sheet.getAttribute('name') || '', resolveArchiveTarget('xl', target));
  }

  const images: EmbeddedImage[] = [];
  for (const sheetName of sheetNames) {
    const sheetPath = sheetPaths.get(sheetName);
    if (!sheetPath) continue;
    const sheetRels = relationships(relationshipPath(sheetPath));
    const sheetDocument = parseXml(sheetPath);
    const drawingRelationId = Array.from(sheetDocument?.getElementsByTagName('*') || [])
      .find((element) => element.localName === 'drawing')
      ?.getAttribute('r:id');
    const drawingTarget = drawingRelationId ? sheetRels.get(drawingRelationId) : null;
    if (!drawingTarget) continue;

    const drawingPath = resolveArchiveTarget(sheetPath.split('/').slice(0, -1).join('/'), drawingTarget);
    const drawingRels = relationships(relationshipPath(drawingPath));
    const drawing = parseXml(drawingPath);
    for (const anchor of Array.from(drawing?.getElementsByTagName('*') || [])) {
      if (anchor.localName !== 'oneCellAnchor' && anchor.localName !== 'twoCellAnchor' && anchor.localName !== 'absoluteAnchor') continue;
      const picture = Array.from(anchor.getElementsByTagName('*')).find((element) => element.localName === 'pic');
      if (!picture) continue;
      const blip = Array.from(picture.getElementsByTagName('*')).find((element) => element.localName === 'blip');
      const relId = blip?.getAttribute('r:embed') || blip?.getAttribute('embed') || '';
      const mediaTarget = drawingRels.get(relId);
      if (!mediaTarget) continue;
      const mediaPath = resolveArchiveTarget(drawingPath.split('/').slice(0, -1).join('/'), mediaTarget);
      const mediaBytes = entries.get(mediaPath);
      if (!mediaBytes) continue;

      const from = Array.from(anchor.children).find((element) => element.localName === 'from');
      const row = from && Array.from(from.children).find((element) => element.localName === 'row')?.textContent;
      const col = from && Array.from(from.children).find((element) => element.localName === 'col')?.textContent;
      const imageNumber = images.length + 1;
      images.push(await compressImageAsset(
        `${file.name} — ${sheetName}, ${row && col ? `qator ${Number(row) + 1}, ustun ${Number(col) + 1}` : `rasm ${imageNumber}`}`,
        mimeTypeForImagePath(mediaPath),
        mediaBytes
      ));
    }
  }

  return images;
}

export default function GeminiChat() {
  const [isOpen, setIsOpen] = useState(false);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState('');
  const [adminPin, setAdminPin] = useState('');
  const [attachedFile, setAttachedFile] = useState<AttachedFile | null>(null);
  const [conversationFile, setConversationFile] = useState<AttachedFile | null>(null);
  const [pendingConfirmation, setPendingConfirmation] = useState<PendingConfirmation | null>(null);

  const [studentMsgs, setStudentMsgs] = useState<Message[]>(() => loadList(STUDENT_KEY, [STUDENT_WELCOME]));
  const [adminMsgs, setAdminMsgs] = useState<Message[]>(() => loadList(ADMIN_KEY, [ADMIN_WELCOME]));
  const [memory, setMemory] = useState<string[]>(() => loadList(MEMORY_KEY, []));

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const syncAdminState = () => {
      const isAdminTab = window.location.hash === '#admin';
      const pin = sessionStorage.getItem('kimyo-admin-pin') || '';
      setAdminPin(isAdminTab && pin ? pin : '');
    };
    syncAdminState();
    const timer = setInterval(syncAdminState, 800);
    window.addEventListener('hashchange', syncAdminState);
    return () => {
      clearInterval(timer);
      window.removeEventListener('hashchange', syncAdminState);
    };
  }, []);

  const isAdmin = Boolean(adminPin);
  const uploading = Boolean(uploadStatus);
  const messages = isAdmin ? adminMsgs : studentMsgs;
  const setMessages = isAdmin ? setAdminMsgs : setStudentMsgs;

  useEffect(() => {
    if (!isAdmin) setConversationFile(null);
  }, [isAdmin]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isOpen]);

  useEffect(() => {
    try { localStorage.setItem(STUDENT_KEY, JSON.stringify(studentMsgs.slice(-100))); } catch { /* */ }
  }, [studentMsgs]);

  useEffect(() => {
    try { localStorage.setItem(ADMIN_KEY, JSON.stringify(adminMsgs.slice(-250))); } catch { /* */ }
  }, [adminMsgs]);

  useEffect(() => {
    try { localStorage.setItem(MEMORY_KEY, JSON.stringify(memory)); } catch { /* */ }
  }, [memory]);

  const clearHistory = () => {
    setPendingConfirmation(null);
    setConversationFile(null);
    if (isAdmin) {
      setAdminMsgs([ADMIN_WELCOME]);
      try { localStorage.removeItem(ADMIN_KEY); } catch { /* */ }
    } else {
      setStudentMsgs([STUDENT_WELCOME]);
      try { localStorage.removeItem(STUDENT_KEY); } catch { /* */ }
    }
  };

  const uploadLargeViaSupabase = async (blob: Blob, name: string, mimeType: string): Promise<AttachedFile> => {
    setUploadStatus(`Fayl yuklanmoqda (${formatSize(blob.size)})...`);
    setUploadStatus('Fayl Google AI ga o‘tkazilmoqda...');
    const uploaded = await uploadLargeFileToGemini(blob, name, mimeType, adminPin);
    return { name, size: blob.size, ...uploaded, isFileApi: true };
  };

  const attachTextContent = async (name: string, text: string, imageAssets: EmbeddedImage[] = []) => {
    const textBytes = new Blob([text], { type: 'text/plain;charset=utf-8' });
    if (textBytes.size <= TEXT_INLINE_LIMIT) {
      setAttachedFile({ name, size: textBytes.size, mimeType: 'text/plain', data: text, isText: true, imageAssets });
    } else {
      const uploaded = await uploadLargeViaSupabase(textBytes, `${name}.txt`, 'text/plain');
      setAttachedFile({ ...uploaded, name, imageAssets });
    }
  };

  const processFile = async (file: File) => {
    setUploadStatus('Fayl tayyorlanmoqda...');
    try {
      const lower = file.name.toLowerCase();

      if (lower.endsWith('.zip')) {
        setUploadStatus('ZIP ichidagi fayl topilmoqda...');
        const innerFile = await extractSupportedZipFile(file);
        await processFile(innerFile);
        return;
      }

      if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(lower)) {
        const compressed = await compressImageToBase64(file);
        setAttachedFile({
          name: file.name,
          size: file.size,
          mimeType: compressed.mimeType,
          data: compressed.data,
          isText: false
        });
        return;
      }

      if (lower.endsWith('.pdf')) {
        const imageAssets = await renderPdfPages(file);
        const mimeType = 'application/pdf';
        const attached = file.size > PDF_INLINE_LIMIT
          ? await uploadLargeViaSupabase(file, file.name, mimeType)
          : { name: file.name, size: file.size, mimeType, data: await blobToBase64(file), isText: false };
        setAttachedFile({ ...attached, imageAssets });
        return;
      }

      if (lower.endsWith('.docx')) {
        const extracted = await extractDocx(file);
        await attachTextContent(file.name, extracted.text, extracted.imageAssets);
        return;
      }

      if (lower.endsWith('.doc')) {
        throw new Error('Eski .doc formatini Word dasturida .docx yoki .pdf qilib saqlab yuklang.');
      }

      if (/\.(xlsx|xls|ods)$/i.test(lower)) {
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf, { type: 'array' });
        const imageEntries = /\.(xlsx|ods)$/i.test(lower)
          ? await unzipEntries(file)
          : new Map<string, Uint8Array>();
        const imageAssets = lower.endsWith('.xlsx')
          ? await extractSpreadsheetImages(file, imageEntries, wb.SheetNames)
          : await Promise.all([...imageEntries.entries()]
            .filter(([path]) => /^Pictures\//i.test(path) && /\.(png|jpe?g|webp|gif)$/i.test(path))
            .map(([path, bytes], index) => compressImageAsset(
              `${file.name} — Rasm ${index + 1}`,
              mimeTypeForImagePath(path),
              bytes
            )));
        const text = wb.SheetNames.map((name) => {
          const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, raw: false, defval: '' });
          const cols = Math.max(0, ...rows.map((row) => row.length));
          const markdown = rows.map((row) => {
            const cells = Array.from({ length: cols }, (_, i) => String(row[i] ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>'));
            return `| ${cells.join(' | ')} |`;
          });
          if (markdown.length > 1) markdown.splice(1, 0, `| ${Array.from({ length: cols }, () => '---').join(' | ')} |`);
          return `--- Varaq: ${name} ---\n${markdown.join('\n')}`;
        }).join('\n\n');
        const imageNotes = imageAssets.length
          ? `\n\n--- O‘rnatilgan rasmlar ---\n${imageAssets.map((image, index) => `[RASM ${index + 1}] ${image.name}`).join('\n')}`
          : '';
        await attachTextContent(file.name, `${text}${imageNotes}`, imageAssets);
        return;
      }

      const isText =
        /\.(txt|csv|tsv|json|md|html?|xml|sql|js|ts|tsx|jsx|css|py|tex|log)$/i.test(lower) ||
        file.type.startsWith('text/');
      if (isText) {
        const text = await file.text();
        await attachTextContent(file.name, text);
        return;
      }

      const mimeType = guessMimeType(file);
      if (file.size <= INLINE_LIMIT) {
        const base64 = await blobToBase64(file);
        setAttachedFile({
          name: file.name,
          size: file.size,
          mimeType,
          data: base64,
          isText: false
        });
        return;
      }

      const uploaded = await uploadLargeViaSupabase(file, file.name, mimeType);
      setAttachedFile(uploaded);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Noma’lum xato';
      setMessages((prev) => [...prev, { sender: 'ai', text: `❌ Fayl xatosi: ${msg}` }]);
      setAttachedFile(null);
    } finally {
      setUploadStatus('');
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) void processFile(file);
  };

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    if (!isAdmin || uploading || loading) return;
    const clipboard = e.clipboardData;
    if (!clipboard) return;
    const file = clipboard.files[0] || Array.from(clipboard.items)
      .find((item) => item.kind === 'file')
      ?.getAsFile();
    if (!file) return;
    e.preventDefault();
    void processFile(file);
  };

  const sendMessage = async () => {
    const text = input.trim();
    if ((!text && !attachedFile) || loading || uploading) return;

    const confirmation = pendingConfirmation;
    const normalizedText = text.toLowerCase().replace(/[.!?]/g, '').trim();
    const confirmsAction = /^(tasdiqlayman|ha|ha tasdiqlayman|confirm|yes)$/.test(normalizedText);
    const cancelsAction = /^(bekor|bekor qil|yo'q|yoq|cancel|no)$/.test(normalizedText);

    const currentFile = attachedFile;
    const fileForRequest = confirmation ? null : (currentFile || (isAdmin ? conversationFile : null));
    const displayMsg = currentFile
      ? `${text ? `${text}\n` : ''}📎 ${currentFile.name} (${formatSize(currentFile.size)})`
      : text;

    if (confirmation && !confirmsAction) {
      setInput('');
      setAttachedFile(null);
      if (cancelsAction) {
        setPendingConfirmation(null);
        setMessages((prev) => [
          ...prev,
          { sender: 'user', text: displayMsg },
          { sender: 'ai', text: 'Amal bekor qilindi.' }
        ]);
      } else {
        setMessages((prev) => [
          ...prev,
          { sender: 'user', text: displayMsg },
          { sender: 'ai', text: 'Amal hali bajarilmadi. Bajarish uchun faqat “TASDIQLAYMAN”, bekor qilish uchun “BEKOR” deb yozing.' }
        ]);
      }
      return;
    }

    const historyToSend = messages.slice(-50);
    if (isAdmin && currentFile) setConversationFile(currentFile);
    setMessages((prev) => [...prev, { sender: 'user', text: displayMsg }]);
    setInput('');
    setAttachedFile(null);
    setLoading(true);

    try {
      const res = await fetch('/api/gemini', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: text,
          history: historyToSend,
          memory: isAdmin ? memory : [],
          adminPin,
          file: fileForRequest,
          ...(confirmation ? { confirmationToken: confirmation.token } : {})
        })
      });

      const raw = await res.text();
      let data: {
        reply?: string;
        newMemory?: string;
        error?: string;
        pendingConfirmation?: PendingConfirmation;
      } = {};
      try {
        data = JSON.parse(raw);
      } catch {
        throw new Error(`Server xatosi (${res.status}): ${raw.slice(0, 200)}`);
      }

      if (!res.ok) {
        throw new Error(data.error || `Server xatosi (${res.status})`);
      }

      if (confirmation) setPendingConfirmation(null);
      if (data.pendingConfirmation) setPendingConfirmation(data.pendingConfirmation);

      if (data.newMemory && isAdmin) {
        const mem = data.newMemory;
        setMemory((prev) => (prev.includes(mem) ? prev : [...prev, mem]));
      }

      setMessages((prev) => [...prev, { sender: 'ai', text: data.reply || 'Javob olib bo‘lmadi.' }]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Noma’lum xato';
      setMessages((prev) => [...prev, { sender: 'ai', text: `❌ ${msg}` }]);
    } finally {
      setLoading(false);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendMessage();
    }
  };

  if (!isOpen) {
    return (
      <button
        onClick={() => setIsOpen(true)}
        style={{
          position: 'fixed',
          bottom: 20,
          right: 20,
          zIndex: 1000,
          background: '#059669',
          color: '#fff',
          border: 'none',
          borderRadius: 999,
          padding: '12px 18px',
          fontWeight: 600,
          fontSize: 14,
          cursor: 'pointer',
          boxShadow: '0 6px 20px rgba(5,150,105,0.35)'
        }}
      >
        ✨ {isAdmin ? 'Gemini Yordamchi' : 'AI Kimyo Ustoz'}
      </button>
    );
  }

  return (
    <div
      style={{
        position: 'fixed',
        bottom: 20,
        right: 20,
        zIndex: 1000,
        width: 'min(400px, calc(100vw - 24px))',
        height: 'min(580px, calc(100vh - 40px))',
        background: '#f8fafc',
        borderRadius: 16,
        boxShadow: '0 12px 36px rgba(0,0,0,0.2)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        border: '1px solid #e2e8f0'
      }}
    >
      <div
        style={{
          background: '#059669',
          color: '#fff',
          padding: '12px 14px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8
        }}
      >
        <div style={{ fontWeight: 700, fontSize: 15 }}>
          ✨ {isAdmin ? `Gemini Yordamchi (${memory.length} 🧠)` : 'AI Kimyo Ustoz'}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            onClick={clearHistory}
            title="Suhbatni tozalash"
            style={{
              background: 'rgba(255,255,255,0.18)',
              color: '#fff',
              border: 'none',
              borderRadius: 8,
              padding: '4px 8px',
              cursor: 'pointer',
              fontSize: 14
            }}
          >
            🗑️
          </button>
          <button
            onClick={() => setIsOpen(false)}
            title="Yopish"
            style={{
              background: 'transparent',
              color: '#fff',
              border: 'none',
              fontSize: 20,
              lineHeight: 1,
              cursor: 'pointer',
              padding: '0 4px'
            }}
          >
            ✕
          </button>
        </div>
      </div>

      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: 12,
          display: 'flex',
          flexDirection: 'column',
          gap: 10
        }}
      >
        {messages.map((m, idx) => (
          <div
            key={idx}
            style={{
              alignSelf: m.sender === 'user' ? 'flex-end' : 'flex-start',
              maxWidth: '86%',
              background: m.sender === 'user' ? '#059669' : '#ffffff',
              color: m.sender === 'user' ? '#ffffff' : '#1e293b',
              padding: '10px 12px',
              borderRadius: 12,
              fontSize: 14,
              lineHeight: 1.5,
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              boxShadow: '0 1px 3px rgba(0,0,0,0.08)'
            }}
          >
            {m.text}
          </div>
        ))}
        {loading && (
          <div
            style={{
              alignSelf: 'flex-start',
              background: '#ffffff',
              color: '#64748b',
              padding: '8px 12px',
              borderRadius: 12,
              fontSize: 13
            }}
          >
            Javob tayyorlanmoqda...
          </div>
        )}
        <div ref={chatEndRef} />
      </div>

      {(uploading || attachedFile || (isAdmin && conversationFile)) && (
        <div
          style={{
            padding: '6px 12px',
            background: '#ecfdf5',
            borderTop: '1px solid #d1fae5',
            fontSize: 12,
            color: '#065f46',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8
          }}
        >
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {uploading
              ? `⏳ ${uploadStatus}`
              : attachedFile
                ? `✅ Fayl biriktirildi: ${attachedFile.name} (${formatSize(attachedFile.size)})${attachedFile.imageAssets?.length ? ` · ${attachedFile.imageAssets.length} rasm` : ''} — yuborishga tayyor`
                : `📎 Davomiy suhbat fayli: ${conversationFile?.name} — yuborishga tayyor`}
          </span>
          {!uploading && (attachedFile || conversationFile) && (
            <button
              onClick={() => {
                if (attachedFile) setAttachedFile(null);
                else setConversationFile(null);
              }}
              title={attachedFile ? 'Yuboriladigan faylni olib tashlash' : 'Suhbat faylini unutish'}
              style={{
                background: 'transparent',
                border: 'none',
                color: '#dc2626',
                cursor: 'pointer',
                fontWeight: 700
              }}
            >
              ✕
            </button>
          )}
        </div>
      )}

      <div
        style={{
          padding: 10,
          background: '#ffffff',
          borderTop: '1px solid #e2e8f0',
          display: 'flex',
          alignItems: 'center',
          gap: 8
        }}
      >
        {isAdmin && (
          <>
            <input
              ref={fileInputRef}
              type="file"
              onChange={handleFileChange}
              style={{ display: 'none' }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={loading || uploading}
              title="Fayl tanlash yoki Ctrl+V bilan joylash"
              style={{
                background: '#f1f5f9',
                border: '1px solid #cbd5e1',
                borderRadius: 8,
                padding: '8px 10px',
                cursor: loading || uploading ? 'not-allowed' : 'pointer',
                fontSize: 16
              }}
            >
              📎
            </button>
          </>
        )}
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          disabled={loading || uploading}
          placeholder={isAdmin ? 'Buyruq yozing yoki faylni Ctrl+V bilan joylang...' : 'Kimyodan savol yozing...'}
          style={{
            flex: 1,
            padding: '9px 12px',
            borderRadius: 8,
            border: '1px solid #cbd5e1',
            fontSize: 14,
            outline: 'none'
          }}
        />
        <button
          type="button"
          onClick={() => void sendMessage()}
          disabled={loading || uploading || (!input.trim() && !attachedFile)}
          style={{
            background: '#059669',
            color: '#fff',
            border: 'none',
            borderRadius: 8,
            padding: '9px 14px',
            fontWeight: 600,
            fontSize: 14,
            cursor: loading || uploading || (!input.trim() && !attachedFile) ? 'not-allowed' : 'pointer',
            opacity: loading || uploading || (!input.trim() && !attachedFile) ? 0.6 : 1
          }}
        >
          Yuborish
        </button>
      </div>
    </div>
  );
}
