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
    if (!SB_URL || !SB_KEY) {
      throw new Error('Katta fayllarni (3 MB+) yuklash uchun Supabase ulangan bo‘lishi kerak.');
    }

    const ext = (name.split('.').pop() || 'bin').replace(/[^a-zA-Z0-9]/g, '').slice(0, 10) || 'bin';
    const storagePath = `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;

    setUploadStatus(`Fayl yuklanmoqda (${formatSize(blob.size)})...`);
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

    setUploadStatus('Fayl Google AI ga o‘tkazilmoqda...');
    const trRes = await fetch('/api/gemini', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'transfer_to_google',
        adminPin,
        storagePath,
        fileName: name,
        mimeType
      })
    });

    const trText = await trRes.text();
    let trData: { fileUri?: string; mimeType?: string; error?: string } = {};
    try { trData = JSON.parse(trText); } catch { throw new Error(`Server xatosi (${trRes.status}): ${trText.slice(0, 140)}`); }
    if (!trRes.ok || !trData.fileUri) {
      throw new Error(trData.error || 'Faylni Google AI ga o‘tkazib bo‘lmadi.');
    }

    return {
      name,
      size: blob.size,
      mimeType: trData.mimeType || mimeType,
      fileUri: trData.fileUri,
      isFileApi: true
    };
  };

  const attachTextContent = async (name: string, text: string) => {
    const textBytes = new Blob([text], { type: 'text/plain;charset=utf-8' });
    if (textBytes.size <= TEXT_INLINE_LIMIT) {
      setAttachedFile({ name, size: textBytes.size, mimeType: 'text/plain', data: text, isText: true });
    } else {
      const uploaded = await uploadLargeViaSupabase(textBytes, `${name}.txt`, 'text/plain');
      setAttachedFile({ ...uploaded, name });
    }
  };

  const processFile = async (file: File) => {
    setUploadStatus('Fayl tayyorlanmoqda...');
    try {
      const lower = file.name.toLowerCase();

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

      if (lower.endsWith('.docx')) {
        const text = await extractDocxText(file);
        await attachTextContent(file.name, text);
        return;
      }

      if (lower.endsWith('.doc')) {
        throw new Error('Eski .doc formatini Word dasturida .docx yoki .pdf qilib saqlab yuklang.');
      }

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
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          void processFile(file);
          return;
        }
      }
    }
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
                ? `📎 ${attachedFile.name} (${formatSize(attachedFile.size)})`
                : `📎 Davomiy suhbat fayli: ${conversationFile?.name}`}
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
              title="Fayl yuklash"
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
          placeholder={isAdmin ? 'Buyruq yozing...' : 'Kimyodan savol yozing...'}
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
