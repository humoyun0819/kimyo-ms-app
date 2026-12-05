import { useState, useRef, useEffect } from 'react';
import type { KeyboardEvent, ChangeEvent } from 'react';

interface Message {
  sender: 'user' | 'ai';
  text: string;
}

interface AttachedFile {
  name: string;
  mimeType: string;
  data: string;
  isText: boolean;
}

export default function GeminiChat() {
  const [isOpen, setIsOpen] = useState(false);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [adminPin, setAdminPin] = useState('');
  const [isAdmin, setIsAdmin] = useState(false);
  const [showPinBox, setShowPinBox] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');
  const [attachedFile, setAttachedFile] = useState<AttachedFile | null>(null);
  const [messages, setMessages] = useState<Message[]>([
    {
      sender: 'ai',
      text: 'Assalomu alaykum! Men KIMYO MS sun’iy intellekt ustoziman. Kimyodan istalgan savolingizni yozing!'
    }
  ]);

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isOpen]);

  // Agar Admin panelga kirilgan bo'lsa, PIN ni avtomatik tekshirish
  useEffect(() => {
    const savedPin = sessionStorage.getItem('kimyo-admin-pin');
    if (savedPin && !isAdmin) {
      fetch('/api/gemini', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'verify_pin', adminPin: savedPin })
      })
        .then((r) => r.json())
        .then((d) => {
          if (d.ok) {
            setAdminPin(savedPin);
            setIsAdmin(true);
          }
        })
        .catch(() => {});
    }
  }, [isOpen, isAdmin]);

  const verifyAdminPin = async () => {
    if (!pinInput.trim()) return;
    setPinError('');
    try {
      const res = await fetch('/api/gemini', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'verify_pin', adminPin: pinInput.trim() })
      });
      const data = await res.json();
      if (data.ok) {
        setAdminPin(pinInput.trim());
        setIsAdmin(true);
        setShowPinBox(false);
        setPinInput('');
        setMessages((prev) => [
          ...prev,
          {
            sender: 'ai',
            text: '🛡️ AI Administrator rejimi yoqildi! Endi savol qo‘shish, qidirish, tahrirlash, o‘chirish yoki fayl (rasm, PDF, TXT, CSV) yuklab bazani boshqarishingiz mumkin.'
          }
        ]);
      } else {
        setPinError('Admin PIN noto‘g‘ri!');
      }
    } catch {
      setPinError('Tekshirishda xatolik yuz berdi.');
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 3.5 * 1024 * 1024) {
      alert('Fayl hajmi 3.5 MB dan oshmasligi kerak.');
      return;
    }

    const isText = /\.(txt|csv|json|md)$/i.test(file.name) || file.type.startsWith('text/');
    const reader = new FileReader();

    if (isText) {
      reader.onload = () => {
        setAttachedFile({
          name: file.name,
          mimeType: file.type || 'text/plain',
          data: String(reader.result || ''),
          isText: true
        });
      };
      reader.readAsText(file);
    } else {
      reader.onload = () => {
        const result = String(reader.result || '');
        const base64 = result.includes(',') ? result.split(',')[1] : result;
        setAttachedFile({
          name: file.name,
          mimeType: file.type || 'application/octet-stream',
          data: base64,
          isText: false
        });
      };
      reader.readAsDataURL(file);
    }
    e.target.value = '';
  };

  const sendMessage = async () => {
    const prompt = input.trim();
    if ((!prompt && !attachedFile) || loading) return;

    const userLabel = attachedFile ? `📎 ${attachedFile.name}\n${prompt}` : prompt;
    const currentFile = attachedFile;
    const historySnapshot = messages.slice(-6);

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
          adminPin: isAdmin ? adminPin : '',
          file: currentFile
        })
      });

      const data = await res.json();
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
            width: '370px',
            maxWidth: '92vw',
            height: '520px',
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
            <span>{isAdmin ? '🛡️ AI Administrator' : '🧪 KIMYO MS — AI Ustoz'}</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <button
                onClick={() => {
                  if (isAdmin) {
                    setIsAdmin(false);
                    setAdminPin('');
                  } else {
                    setShowPinBox(!showPinBox);
                  }
                }}
                title={isAdmin ? 'Admin rejimidan chiqish' : 'Admin rejimiga kirish'}
                style={{
                  background: 'rgba(255,255,255,0.2)',
                  border: 'none',
                  color: '#ffffff',
                  borderRadius: '6px',
                  padding: '4px 8px',
                  fontSize: '12px',
                  cursor: 'pointer'
                }}
              >
                {isAdmin ? '🔓 Chiqish' : '🔒 Admin'}
              </button>
              <button
                onClick={() => setIsOpen(false)}
                style={{
                  background: 'none',
                  border: 'none',
                  color: '#ffffff',
                  fontSize: '18px',
                  cursor: 'pointer'
                }}
              >
                ✕
              </button>
            </div>
          </div>

          {showPinBox && !isAdmin && (
            <div style={{ padding: '10px 12px', backgroundColor: '#ecfdf5', borderBottom: '1px solid #a7f3d0', display: 'flex', gap: '6px', alignItems: 'center' }}>
              <input
                type="password"
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') verifyAdminPin(); }}
                placeholder="Admin PIN kodi..."
                style={{ flex: 1, padding: '6px 10px', borderRadius: '6px', border: '1px solid #6ee7b7', fontSize: '13px', color: '#0f172a' }}
              />
              <button
                onClick={verifyAdminPin}
                style={{ backgroundColor: '#059669', color: '#fff', border: 'none', borderRadius: '6px', padding: '6px 12px', fontSize: '13px', cursor: 'pointer', fontWeight: 'bold' }}
              >
                Kirish
              </button>
            </div>
          )}
          {pinError && <div style={{ backgroundColor: '#fef2f2', color: '#dc2626', fontSize: '12px', padding: '4px 12px' }}>{pinError}</div>}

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
            {loading && (
              <div style={{ fontSize: '13px', color: '#64748b', fontStyle: 'italic' }}>
                {isAdmin ? 'Baza bilan ishlamoqda...' : 'AI ustoz javob yozmoqda...'}
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {attachedFile && (
            <div style={{ padding: '6px 12px', backgroundColor: '#eff6ff', borderTop: '1px solid #bfdbfe', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '12px', color: '#1e40af' }}>
              <span>📎 {attachedFile.name}</span>
              <button onClick={() => setAttachedFile(null)} style={{ background: 'none', border: 'none', color: '#dc2626', cursor: 'pointer', fontWeight: 'bold' }}>✕</button>
            </div>
          )}

          <div style={{ display: 'flex', padding: '10px', borderTop: '1px solid #e2e8f0', gap: '6px', backgroundColor: '#fff', alignItems: 'center' }}>
            {isAdmin && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,.pdf,.txt,.csv"
                  style={{ display: 'none' }}
                  onChange={handleFileChange}
                />
                <button
                  onClick={() => fileInputRef.current?.click()}
                  title="Fayl yuklash (rasm, PDF, TXT, CSV)"
                  style={{
                    backgroundColor: '#f1f5f9',
                    color: '#334155',
                    border: '1px solid #cbd5e1',
                    borderRadius: '8px',
                    padding: '8px 10px',
                    cursor: 'pointer',
                    fontSize: '15px'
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
              placeholder={isAdmin ? 'Buyruq yozing...' : 'Savolingizni yozing...'}
              style={{
                flex: 1,
                padding: '8px 10px',
                borderRadius: '8px',
                border: '1px solid #cbd5e1',
                fontSize: '14px',
                color: '#0f172a',
                outline: 'none'
              }}
            />
            <button
              onClick={sendMessage}
              disabled={loading}
              style={{
                backgroundColor: headerBg,
                color: '#ffffff',
                border: 'none',
                borderRadius: '8px',
                padding: '8px 12px',
                cursor: loading ? 'not-allowed' : 'pointer',
                fontWeight: 'bold',
                fontSize: '14px'
              }}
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
        {isOpen ? 'Yopish' : isAdmin ? '🛡️ AI Admin' : '🧪 AI Ustoz'}
      </button>
    </div>
  );
}
