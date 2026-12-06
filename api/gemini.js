const SECTIONS = [
  'Umumiy kimyo',
  'Anorganik kimyo',
  'Organik kimyo',
  'Kimyoviy masalalar',
  'Kimyo kitoblaridan testlar',
  'Cho‘kmalar va tuzlar rangi',
  'Moddalar nomi'
];
const TYPES = ['Nazariy savol', 'Reaksiya tenglamasi', 'Hisoblash masalasi'];
const LEVELS = ['Oson', 'O‘rta', 'DTM / Murakkab'];
const FORMATS = ['yopiq', 'moslashtirish', 'ochiq', 'yozma'];

const normKey = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[’'‘ʻʼ`´]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

function matchFromList(value, list, fallback) {
  const n = normKey(value);
  if (!n) return fallback;
  const exact = list.find((item) => normKey(item) === n);
  return exact || fallback;
}

function normalizeDbQuestion(q, fallbackImage = null) {
  const format = FORMATS.includes(q.savol_formati) ? q.savol_formati : 'yopiq';
  let togri = String(q.togri_javob ?? '').trim();
  if (format === 'yopiq') {
    const m = togri.toUpperCase().match(/[A-D]/);
    togri = m ? m[0] : 'A';
  } else if (format === 'yozma') {
    togri = '';
  }
  return {
    savol: String(q.savol || '').trim(),
    savol_formati: format,
    rasm_url: q.rasm_url === 'USE_UPLOADED_IMAGE' ? fallbackImage : (q.rasm_url || null),
    variant_a: format === 'yopiq' || format === 'moslashtirish' ? (q.variant_a || null) : null,
    variant_b: format === 'yopiq' || format === 'moslashtirish' ? (q.variant_b || null) : null,
    variant_c: format === 'yopiq' || format === 'moslashtirish' ? (q.variant_c || null) : null,
    variant_d: format === 'yopiq' || format === 'moslashtirish' ? (q.variant_d || null) : null,
    variant_e: format === 'moslashtirish' ? (q.variant_e || null) : null,
    variant_f: format === 'moslashtirish' ? (q.variant_f || null) : null,
    togri_javob: togri,
    bolim: matchFromList(q.bolim, SECTIONS, SECTIONS[0]),
    mavzu: String(q.mavzu || 'Boshqa').trim(),
    turi: matchFromList(q.turi, TYPES, TYPES[0]),
    qiyinlik: matchFromList(q.qiyinlik, LEVELS, LEVELS[1]),
    izoh: String(q.izoh || '').trim(),
    is_national_certificate: Boolean(q.is_national_certificate)
  };
}

function buildContents(history, userParts) {
  const contents = [];
  if (Array.isArray(history)) {
    const recent = history.slice(-200);
    const firstUserIdx = recent.findIndex((m) => m.sender === 'user');
    const validHistory = firstUserIdx >= 0 ? recent.slice(firstUserIdx) : [];

    for (const m of validHistory) {
      if (!m || !m.text) continue;
      const role = m.sender === 'user' ? 'user' : 'model';
      if (contents.length > 0 && contents[contents.length - 1].role === role) {
        contents[contents.length - 1].parts[0].text += '\n' + m.text;
      } else {
        contents.push({ role, parts: [{ text: String(m.text) }] });
      }
    }
  }

  if (contents.length > 0 && contents[contents.length - 1].role === 'user') {
    contents[contents.length - 1].parts.push(...userParts);
  } else {
    contents.push({ role: 'user', parts: userParts });
  }
  return contents;
}

async function waitForFileActive(fileUri, apiKey) {
  const url = fileUri.includes('?') ? `${fileUri}&key=${apiKey}` : `${fileUri}?key=${apiKey}`;
  for (let i = 0; i < 20; i++) {
    const r = await fetch(url);
    if (!r.ok) return;
    const info = await r.json();
    const state = info?.state || info?.file?.state;
    if (state === 'ACTIVE') return;
    if (state === 'FAILED') throw new Error('Google serveri faylni qayta ishlay olmadi.');
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Faqat POST so‘rov qabul qilinadi' });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  const sbUrl = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const sbKey = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '';

  if (!apiKey) return res.status(500).json({ error: 'GEMINI_API_KEY topilmadi' });

  let body = req.body || {};
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }

  const {
    action = '',
    prompt = '',
    history = [],
    memory = [],
    adminPin = '',
    file = null,
    fileName = '',
    mimeType = '',
    storagePath = ''
  } = body;

  const sbHeaders = (pin) => ({
    apikey: sbKey,
    Authorization: `Bearer ${sbKey}`,
    'Content-Type': 'application/json',
    ...(pin ? { 'x-admin-pin': pin } : {})
  });

  const checkPin = async (pin) => {
    if (!pin || !sbUrl || !sbKey) return false;
    const r = await fetch(`${sbUrl}/rest/v1/rpc/check_admin_pin`, {
      method: 'POST',
      headers: sbHeaders(''),
      body: JSON.stringify({ p_pin: pin })
    });
    if (!r.ok) return false;
    return (await r.json()) === true;
  };

  const isAdmin = adminPin ? await checkPin(adminPin) : false;

  // Katta faylni Supabase vaqtinchalik omboridan olib, server orqali (CORS xatosiz) Google AI ga uzatish
  if (action === 'transfer_to_google') {
    if (!isAdmin) return res.status(403).json({ error: 'Faqat admin ruxsatiga ega' });
    if (!sbUrl || !sbKey) return res.status(500).json({ error: 'Supabase sozlamalari topilmadi' });
    if (!/^tmp_[a-zA-Z0-9_.-]+$/.test(storagePath)) {
      return res.status(400).json({ error: 'Fayl manzili noto‘g‘ri' });
    }

    const storageUrl = `${sbUrl}/storage/v1/object/ai-uploads/${storagePath}`;
    const authHeaders = { apikey: sbKey, Authorization: `Bearer ${sbKey}` };

    try {
      const dlRes = await fetch(storageUrl, { headers: authHeaders });
      if (!dlRes.ok) {
        const errText = await dlRes.text();
        return res.status(500).json({ error: 'Supabase’dan faylni olib bo‘lmadi: ' + errText });
      }

      const fileBuf = Buffer.from(await dlRes.arrayBuffer());
      const mt = mimeType || dlRes.headers.get('content-type') || 'application/octet-stream';

      const startRes = await fetch(
        `https://generativelanguage.googleapis.com/upload/v1beta/files?key=${apiKey}`,
        {
          method: 'POST',
          headers: {
            'X-Goog-Upload-Protocol': 'resumable',
            'X-Goog-Upload-Command': 'start',
            'X-Goog-Upload-Header-Content-Length': String(fileBuf.byteLength),
            'X-Goog-Upload-Header-Content-Type': mt,
            'Content-Type
