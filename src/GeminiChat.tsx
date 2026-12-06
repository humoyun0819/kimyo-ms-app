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
}

const STUDENT_KEY = 'kimyo-student-chat';
const ADMIN_KEY = 'kimyo-admin-chat';
const MEMORY_KEY = 'kimyo-admin-memory';
const INLINE_LIMIT = 3 * 1024 * 1024; // 3 MB gacha to'g'ridan-to'g'ri yuboriladi
const TEXT_INLINE_LIMIT = 2.5 * 1024 * 1024;

const STUDENT_WELCOME: Message = {
  sender: 'ai',
  text: 'Assalomu alaykum! Men KIMYO MS sun’iy intellekt ustoziman. Kimyodan istalgan savolingizni yozing!'
};

const ADMIN_WELCOME: Message = {
  sender: 'ai',
  text: 'Assalomu alaykum, ustoz! Men Gemini Yordamchiman. Word (.docx), PDF, Excel, rasm, CSV yoki istalgan boshqa fayllarni yuklab, buyruqlaringizni berishingiz mumkin.'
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

function blobToBase64(blob: Blob): Promise<string> {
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

async function unzipEntry(file: File, targetPath: string): Promise<Uint8Array | null> {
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
  if (eocd < 0) return null;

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

    if (name === targetPath) {
      if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== 0x04034b50) return null;
      const lhNameLen = view.getUint16(localOffset + 26, true);
      const lhExtraLen = view.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + lhNameLen + lhExtraLen;
      const slice = bytes.slice(dataStart, dataStart + compSize);
      if (method === 0) return slice;
      if (method === 8) {
        const ds = new DecompressionStream('deflate-raw');
        const writer = ds.writable.getWriter();
        writer.write(slice);
        writer.close();
        return new Uint8Array(await new Response(ds.readable).arrayBuffer());
      }
      return null;
    }

    pos += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

function readWordParagraph(pEl: Element): string {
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

async function extractDocxText(file: File): Promise<string> {
  const xmlBytes = await unzipEntry(file, 'word/document.xml');
  if (!xmlBytes) throw new Error('Word (.docx) fayli ichidan matn topilmadi.');
  const xml = new TextDecoder('utf-8').decode(xmlBytes);
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const body = Array.from(doc.getElementsByTagName('*')).find((el) => el.localName === 'body');
  if (!body) throw new Error('Word hujjatini o‘qib bo‘lmadi.');

  const lines: string[] = [];
  for (const el of Array.from(body.children)) {
    if (el.localName === 'p') {
      const txt = readWordParagraph(el).trimEnd();
      if (txt.trim()) lines.push(txt);
    } else if (el.localName === 'tbl') {
      const rows: string[][] = [];
      for (const tr of Array.from(el.children).filter((c) => c.localName === 'tr')) {
        const cells = Array.from(tr.children)
          .filter((c) => c.localName === 'tc')
          .map((tc) =>
            Array.from(tc.children)
              .filter((c) => c.localName === 'p')
              .map((p) => readWordParagraph(p).trim())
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
  return result;
}

export default function GeminiChat() {
  const [isOpen, setIsOpen] = useState(false);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [adminPin, setAdminPin] = useState('');
  const [attachedFile, setAttachedFile] = useState<AttachedFile | null>(null);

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
  const messages = isAdmin ? adminMsgs : studentMsgs;
  const setMessages = isAdmin ? setAdminMsgs : setStudentMsgs;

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
    if (isAdmin) {
      setAdminMsgs([ADMIN_WELCOME]);
      try { localStorage.removeItem(ADMIN_KEY); } catch { /* */ }
    } else {
      setStudentMsgs([STUDENT_WELCOME]);
      try { localStorage.removeItem(STUDENT_KEY); } catch { /* */ }
    }
  };

  const uploadViaGoogleFileApi = async (blob: Blob, name: string, mimeType: string): Promise<AttachedFile> => {
    const startRes = await fetch('/api/gemini', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'start_upload',
        adminPin,
        fileName: name,
        mimeType,
        fileSize: blob.size
      })
    });
    const startText = await startRes.text();
    let startData: { uploadUrl?: string; error?: string } = {};
    try { startData = JSON.parse(startText); } catch { throw new Error(`Server xatosi (${startRes.status}): ${startText.slice(0, 140)}`); }
    if (!startRes.ok || !startData.uploadUrl) {
      throw new Error(startData.error || 'Yuklash manzili olinmadi');
    }

    const uploadRes = await fetch(startData.uploadUrl, {
      method: 'POST',
      headers: {
        'X-Goog-Upload-Offset': '0',
        'X-Goog-Upload-Command': 'upload, finalize'
      },
      body: blob
    });
    const uploadedText = await uploadRes.text();
    let uploaded: { file?: { uri?: string }; error?: { message?: string } } = {};
    try { uploaded = JSON.parse(uploadedText); } catch { /* ignore */ }
    const fileUri = uploaded?.file?.uri;
    if (!uploadRes.ok || !fileUri) {
      throw new Error(uploaded?.error?.message || `Google yuklash xatosi (${uploadRes.status})`);
    }

    return {
      name,
      size: blob.size,
      mimeType,
      fileUri,
      isFileApi: true
    };
  };

  const attachTextContent = async (name: string, text: string) => {
    const textBytes = new Blob([text], { type: 'text/plain;charset=utf-8' });
    if (textBytes.size <= TEXT_INLINE_LIMIT) {
      setAttachedFile({ name, size: textBytes.size, mimeType: 'text/plain', data: text, isText: true });
    } else {
      const uploaded = await uploadViaGoogleFileApi(textBytes, `${name}.txt`, 'text/plain');
      setAttachedFile({ ...uploaded, name });
    }
  };

  const processFile = async (file: File) => {
    setUploading(true);
    try {
      const lower = file.name.toLowerCase();

      // 1) Rasmlar — avtomatik siqiladi (istalgan hajm)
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

      // 2) Word (.docx) — matn va jadvallari bilan to'g'ridan-to'g'ri o'qiladi
      if (lower.endsWith('.docx')) {
        const text = await extractDocxText(file);
        await attachTextContent(file.name, text);
        return;
      }

      // 3) Eski Word (.doc) formati
      if (lower.endsWith('.doc')) {
        throw new Error('Eski .doc formatini Word dasturida .docx yoki .pdf qilib saqlab yuklang.');
      }

      // 4) Excel (.xlsx, .xls, .ods) — barcha varaqlar o'qiladi
      if (/\.(xlsx|xls|ods)$/i.test(lower)) {
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf, { type: 'array' });
        const text = wb.SheetNames.map((name) => {
          const csv = XLSX.utils.sheet_to_csv(wb.Sheets[name]);
          return `--- Varaq: ${name} ---\n${csv}`;
        }).join('\n\n');
        await attachTextContent(file.name, text);
        return;
      }

      // 5) Matn va kod fayllari (.txt, .csv, .json, .md, .html, .xml va h.k.)
      const isText =
        /\.(txt|csv|tsv|json|md|html?|xml|sql|js|ts|tsx|jsx|css|py|tex|log)$/i.test(lower) ||
        file.type.startsWith('text/');
      if (isText) {
        const text = await file.text();
        await attachTextContent(file.name, text);
        return;
      }

      // 6) PDF, audio, video va boshqa fayllar:
      // 3 MB gacha — to'g'ridan-to'g'ri base64 (CORS xatosiz, eng tezkor usul)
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

      // 3 MB dan katta fayllar — Google File API orqali yuklanadi
      const uploaded = await uploadViaGoogleFileApi(file, file.name, mimeType);
      setAttachedFile(uploaded);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Noma’lum xato';
      setMessages((prev) => [...prev, { sender: 'ai', text: `❌ Faylni yuklashda xatolik: ${msg}` }]);
    } finally {
      setUploading(false);
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await processFile(file);
  };

  const handlePaste = async (e: ClipboardEvent<HTMLInputElement>) => {
    if (!isAdmin) return;
    const item = Array.from(e.clipboardData?.items || []).find((it) => it.kind === 'file');
    if (!item) return;
    const file = item.getAsFile();
    if (!file) return;
    e.preventDefault();
    await processFile(file);
  };

  const sendMessage = async () => {
    const prompt = input.trim();
    if ((!prompt && !attachedFile) || loading || uploading) return;

    const userLabel = attachedFile
      ? `📎 ${attachedFile.name} (${formatSize(attachedFile.size)})${prompt ? '\n' + prompt : ''}`
      : prompt;
    const currentFile = attachedFile;
    const historySnapshot = messages.slice(-200);

    setMessages((prev) => [...prev, { sender: 'user', text: userLabel }]);
    setInput('');
    setAttachedFile(null);
    setLoading(true);

    try {
      const res = await fetch('/api/gemini', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          history: historySnapshot,
          memory: isAdmin ? memory : [],
          adminPin: isAdmin ? adminPin : '',
          file: isAdmin ? currentFile : null
        })
      });

      const rawText = await res.text();
      let data: { reply?: string; error?: string; newMemory?: string } = {};
      try {
        data = JSON.parse(rawText);
      } catch {
        throw new Error(`Server xatosi (${res.status}): ${rawText.slice(0, 160)}`);
      }

      if (isAdmin && data.newMemory) {
        setMemory((prev) => (prev.includes(data.newMemory!) ? prev : [...prev, data.newMemory!]));
      }
      const replyText = data.reply || data.error || 'Xatolik yuz berdi.';
      setMessages((prev) => [...prev, { sender: 'ai', text: replyText }]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Server bilan bog‘lanishda xatolik yuz berdi.';
      setMessages((prev) => [...prev, { sender: 'ai', text: `❌ ${msg}` }]);
    } finally {
      setLoading(false);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') sendMessage();
  };

  const headerBg = isAdmin ? '#059669' : '#1976d2';

  return (
    <div style={{ position: 'fixed', bottom: '20px', right: '20px', zIndex: 9999, fontFamily: 'Arial, sans-serif' }}>
      {isOpen && (
        <div
          style={{
            width: '380px',
            maxWidth: '92vw',
            height: '530px',
            backgroundColor: '#ffffff',
            borderRadius: '14px',
            boxShadow: '0 8px 28px rgba(0,0,0,0.24)',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            marginBottom: '12px',
            border: '1px solid #e0e0e0'
          }}
        >
          <div
            style={{
              backgroundColor: headerBg,
              color: '#ffffff',
              padding: '12px 14px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              fontWeight: 'bold',
              fontSize: '15px'
            }}
          >
            <span>{isAdmin ? `✨ Gemini Yordamchi (${memory.length}🧠)` : '🧪 KIMYO MS — AI Ustoz'}</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <button
                onClick={clearHistory}
                title="Suhbatni tozalash (doimiy xotira saqlanib qoladi)"
                style={{ background: 'rgba(255,255,255,0.2)', border: 'none', color: '#ffffff', borderRadius: '6px', padding: '4px 7px', fontSize: '12px', cursor: 'pointer' }}
              >
                🗑️
              </button>
              <button
                onClick={() => setIsOpen(false)}
                style={{ background: 'none', border: 'none', color: '#ffffff', fontSize: '18px', cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>
          </div>

          <div
            style={{
              flex: 1,
              padding: '12px',
              overflowY: 'auto',
              backgroundColor: '#f8fafc',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px'
            }}
          >
            {messages.map((msg, idx) => (
              <div
                key={idx}
                style={{
                  alignSelf: msg.sender === 'user' ? 'flex-end' : 'flex-start',
                  backgroundColor: msg.sender === 'user' ? headerBg : '#ffffff',
                  color: msg.sender === 'user' ? '#ffffff' : '#1e293b',
                  padding: '10px 12px',
                  borderRadius: '12px',
                  maxWidth: '88%',
                  fontSize: '14px',
                  lineHeight: '1.45',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                  boxShadow: '0 1px 3px rgba(0,0,0,0.1)'
                }}
              >
                {msg.text}
              </div>
            ))}
            {(loading || uploading) && (
              <div style={{ fontSize: '13px', color: '#64748b', fontStyle: 'italic' }}>
                {uploading ? 'Fayl tayyorlanmoqda...' : isAdmin ? 'Gemini Yordamchi bajarmoqda...' : 'AI ustoz javob yozmoqda...'}
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {isAdmin && attachedFile && (
            <div style={{ padding: '6px 12px', backgroundColor: '#eff6ff', borderTop: '1px solid #bfdbfe', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '12px', color: '#1e40af', gap: '8px' }}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                📎 {attachedFile.name} ({formatSize(attachedFile.size)} — tayyor)
              </span>
              <button onClick={() => setAttachedFile(null)} style={{ background: 'none', border: 'none', color: '#dc2626', cursor: 'pointer', fontWeight: 'bold' }}>✕</button>
            </div>
          )}

          <div style={{ display: 'flex', padding: '10px', borderTop: '1px solid #e2e8f0', gap: '6px', backgroundColor: '#fff', alignItems: 'center' }}>
            {isAdmin && (
              <>
                <input ref={fileInputRef} type="file" style={{ display: 'none' }} onChange={handleFileChange} />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading}
                  title="Fayl yuklash (Word .docx, PDF, Excel, rasm, CSV, TXT va boshqalar)"
                  style={{ backgroundColor: '#f1f5f9', color: '#334155', border: '1px solid #cbd5e1', borderRadius: '8px', padding: '8px 10px', cursor: 'pointer', fontSize: '15px' }}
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
              placeholder={isAdmin ? 'Buyruq yozing...' : 'Savolingizni yozing...'}
              style={{ flex: 1, padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '14px', color: '#0f172a', outline: 'none' }}
            />
            <button
              type="button"
              onClick={sendMessage}
              disabled={loading || uploading}
              style={{ backgroundColor: headerBg, color: '#ffffff', border: 'none', borderRadius: '8px', padding: '8px 12px', cursor: loading || uploading ? 'not-allowed' : 'pointer', fontWeight: 'bold', fontSize: '14px' }}
            >
              Yuborish
            </button>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        style={{
          backgroundColor: headerBg,
          color: '#ffffff',
          border: 'none',
          borderRadius: '50px',
          padding: '12px 20px',
          fontSize: '15px',
          fontWeight: 'bold',
          cursor: 'pointer',
          boxShadow: '0 4px 12px rgba(0,0,0,0.25)',
          float: 'right'
        }}
      >
        {isOpen ? 'Yopish' : isAdmin ? '✨ Gemini Yordamchi' : '🧪 AI Ustoz'}
      </button>
    </div>
  );
}
