import { useState, useRef, useEffect } from 'react';
import type { KeyboardEvent, ChangeEvent } from 'react';
import * as XLSX from 'xlsx';

interface Message {
  sender: 'user' | 'ai';
  text: string;
}

interface AttachedFile {
  name: string;
  mimeType: string;
  data?: string;
  fileUri?: string;
  isText?: boolean;
  isFileApi?: boolean;
}

const STUDENT_KEY = 'kimyo-student-chat';
const ADMIN_KEY = 'kimyo-admin-chat';
const MEMORY_KEY = 'kimyo-admin-memory';

const STUDENT_WELCOME: Message = {
  sender: 'ai',
  text: 'Assalomu alaykum! Men KIMYO MS sun’iy intellekt ustoziman. Kimyodan istalgan savolingizni yozing!'
};

const ADMIN_WELCOME: Message = {
  sender: 'ai',
  text: 'Assalomu alaykum, ustoz! Men Gemini Yordamchiman. Istalgan hajmdagi rasm, PDF, Excel, CSV yoki TXT fayllarni yuklab, buyruqlaringizni berishingiz mumkin.'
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

  const uploadViaGoogleFileApi = async (file: File, mimeType: string): Promise<AttachedFile> => {
    const startRes = await fetch('/api/gemini', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'start_upload',
        adminPin,
        fileName: file.name,
        mimeType,
        fileSize: file.size
      })
    });
    const startData = await startRes.json();
    if (!startRes.ok || !startData.uploadUrl) {
      throw new Error(startData.error || 'Yuklash manzili olinmadi');
    }

    const uploadRes = await fetch(startData.uploadUrl, {
      method: 'POST',
      headers: {
        'X-Goog-Upload-Offset': '0',
        'X-Goog-Upload-Command': 'upload, finalize'
      },
      body: file
    });
    const uploaded = await uploadRes.json();
    const fileUri = uploaded?.file?.uri;
    if (!fileUri) throw new Error('Fayl Google serveriga yuklanmadi');

    return {
      name: file.name,
      mimeType,
      fileUri,
      isFileApi: true
    };
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploading(true);
    try {
      // 1) Rasmlar — avtomatik siqiladi (cheklovsiz)
      if (file.type.startsWith('image/')) {
        const compressed = await compressImageToBase64(file);
        setAttachedFile({
          name: file.name,
          mimeType: compressed.mimeType,
          data: compressed.data,
          isText: false
        });
        return;
      }

      // 2) Excel (.xlsx, .xls) — brauzerda jadvalga aylantiriladi
      if (/\.(xlsx|xls)$/i.test(file.name)) {
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf, { type: 'array' });
        const text = wb.SheetNames.map((name) => {
          const csv = XLSX.utils.sheet_to_csv(wb.Sheets[name]);
          return `--- Varaq: ${name} ---\n${csv}`;
        }).join('\n\n');
        setAttachedFile({ name: file.name, mimeType: 'text/plain', data: text, isText: true });
        return;
      }

      // 3) Word (.docx, .doc) haqida ogohlantirish
      if (/\.(docx|doc)$/i.test(file.name)) {
        alert('Word (.docx) faylini Word dasturida "PDF" formatda saqlab yuklang — shunda ichidagi barcha jadval, formula va rasmlar 100% aniq o‘qiladi.');
        return;
      }

      // 4) Matn fayllari (.txt, .csv, .json, .md)
      const isText = /\.(txt|csv|json|md)$/i.test(file.name) || file.type.startsWith('text/');
      if (isText && file.size <= 2.5 * 1024 * 1024) {
        const text = await file.text();
        setAttachedFile({ name: file.name, mimeType: 'text/plain', data: text, isText: true });
        return;
      }

      // 5) PDF va boshqa katta fayllar — Google File API orqali cheklovsiz yuklanadi
      const mimeType = file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream');
      const uploaded = await uploadViaGoogleFileApi(file, mimeType);
      setAttachedFile(uploaded);
    } catch (err) {
      alert('Faylni yuklashda xatolik: ' + (err instanceof Error ? err.message : 'Noma’lum xato'));
    } finally {
      setUploading(false);
    }
  };

  const sendMessage = async () => {
    const prompt = input.trim();
    if ((!prompt && !attachedFile) || loading || uploading) return;

    const userLabel = attachedFile ? `📎 ${attachedFile.name}\n${prompt}` : prompt;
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

      const data = await res.json();
      if (isAdmin && data.newMemory) {
        setMemory((prev) => (prev.includes(data.newMemory) ? prev : [...prev, data.newMemory]));
      }
      const replyText = data.reply || data.error || 'Xatolik yuz berdi.';
      setMessages((prev) => [...prev, { sender: 'ai', text: replyText }]);
    } catch {
      setMessages((prev) => [
        ...prev,
        { sender: 'ai', text: 'Server bilan bog‘lanishda xatolik yuz berdi. Internetni tekshiring.' }
      ]);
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
                {uploading ? 'Fayl yuklanmoqda...' : isAdmin ? 'Gemini Yordamchi bajarmoqda...' : 'AI ustoz javob yozmoqda...'}
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {isAdmin && attachedFile && (
            <div style={{ padding: '6px 12px', backgroundColor: '#eff6ff', borderTop: '1px solid #bfdbfe', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '12px', color: '#1e40af' }}>
              <span>📎 {attachedFile.name} (tayyor)</span>
              <button onClick={() => setAttachedFile(null)} style={{ background: 'none', border: 'none', color: '#dc2626', cursor: 'pointer', fontWeight: 'bold' }}>✕</button>
            </div>
          )}

          <div style={{ display: 'flex', padding: '10px', borderTop: '1px solid #e2e8f0', gap: '6px', backgroundColor: '#fff', alignItems: 'center' }}>
            {isAdmin && (
              <>
                <input ref={fileInputRef} type="file" accept="image/*,.pdf,.xlsx,.xls,.csv,.txt,.doc,.docx" style={{ display: 'none' }} onChange={handleFileChange} />
                <button
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading}
                  title="Fayl yuklash (rasm, PDF, Excel, CSV, TXT)"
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
              placeholder={isAdmin ? 'Buyruq yozing...' : 'Savolingizni yozing...'}
              style={{ flex: 1, padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '14px', color: '#0f172a', outline: 'none' }}
            />
            <button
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
