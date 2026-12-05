const SECTIONS = ['Umumiy kimyo', 'Anorganik kimyo', 'Organik kimyo', 'Kimyoviy masalalar'];
const TYPES = ['Nazariy savol', 'Reaksiya tenglamasi', 'Hisoblash masalasi'];
const LEVELS = ['Oson', 'O‘rta', 'DTM / Murakkab'];
const FORMATS = ['yopiq', 'moslashtirish', 'ochiq', 'yozma'];

function normalizeDbQuestion(q) {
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
    rasm_url: q.rasm_url || null,
    variant_a: format === 'yopiq' || format === 'moslashtirish' ? (q.variant_a || null) : null,
    variant_b: format === 'yopiq' || format === 'moslashtirish' ? (q.variant_b || null) : null,
    variant_c: format === 'yopiq' || format === 'moslashtirish' ? (q.variant_c || null) : null,
    variant_d: format === 'yopiq' || format === 'moslashtirish' ? (q.variant_d || null) : null,
    variant_e: format === 'moslashtirish' ? (q.variant_e || null) : null,
    variant_f: format === 'moslashtirish' ? (q.variant_f || null) : null,
    togri_javob: togri,
    bolim: SECTIONS.includes(q.bolim) ? q.bolim : SECTIONS[0],
    mavzu: String(q.mavzu || 'Boshqa').trim(),
    turi: TYPES.includes(q.turi) ? q.turi : TYPES[0],
    qiyinlik: LEVELS.includes(q.qiyinlik) ? q.qiyinlik : LEVELS[1],
    izoh: String(q.izoh || '').trim(),
    is_national_certificate: Boolean(q.is_national_certificate)
  };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Faqat POST so‘rov qabul qilinadi' });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  const sbUrl = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const sbKey = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '';

  if (!apiKey) return res.status(500).json({ error: 'GEMINI_API_KEY topilmadi' });

  const { prompt = '', history = [], adminPin = '', action = '', file = null } = req.body || {};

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
    const data = await r.json();
    return data === true;
  };

  if (action === 'verify_pin') {
    try {
      const ok = await checkPin(adminPin);
      return res.status(200).json({ ok });
    } catch (e) {
      return res.status(500).json({ ok: false, error: e.message });
    }
  }

  if (!prompt && !file) {
    return res.status(400).json({ error: 'Savol yoki fayl kiritilmadi' });
  }

  const isAdmin = adminPin ? await checkPin(adminPin) : false;

  const userParts = [];
  let textPrompt = prompt;
  if (file && file.isText && file.data) {
    textPrompt += `\n\n[YUKLANGAN FAYL: ${file.name}]\n${file.data}`;
  }
  if (textPrompt) userParts.push({ text: textPrompt });
  if (file && !file.isText && file.data && file.mimeType) {
    userParts.push({ inline_data: { mime_type: file.mimeType, data: file.data } });
  }

  const historyText = Array.isArray(history) && history.length
    ? '\n\nOldingi suhbat:\n' + history.slice(-6).map((m) => `${m.sender === 'user' ? 'Foydalanuvchi' : 'AI'}: ${m.text}`).join('\n')
    : '';

  try {
    // ================= ODDIY O'QUVCHI REJIMI =================
    if (!isAdmin) {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            system_instruction: {
              parts: [{
                text: `Sen "KIMYO MS" platformasining sun'iy intellektli kimyo ustozisan. O'quvchilarga o'zbek tilida, sodda, tushunarli va aniq javob ber. Masalalarni imkon qadar proporsiya va diagonal usulida tushuntir.${historyText}`
              }]
            },
            contents: [{ parts: userParts }]
          })
        }
      );
      const data = await response.json();
      if (data.error) return res.status(200).json({ reply: 'Google xatosi: ' + data.error.message });
      const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text || 'Javob olib bo‘lmadi.';
      return res.status(200).json({ reply });
    }

    // ================= AI ADMINISTRATOR REJIMI =================
    const adminSystemPrompt = `Sen "KIMYO MS" ilovasining AI ADMINISTRATORISAN. Sen Supabase (questions jadvali) orqali savollarni qo'shish, qidirish, tahrirlash, o'chirish, hammasini tozalash va statistika ko'rish vakolatiga egasan.
FAQAT quyidagi JSON formatda javob qaytar (boshqa matn yozma):
{
  "action": "chat" | "add_questions" | "search_questions" | "delete_questions" | "clear_all" | "update_question" | "get_stats",
  "reply": "Adminga o'zbek tilida tushunarli javob",
  "questions": [
    {
      "savol": "Savol matni (formulalar oddiy matnda: H2SO4, Fe3+, SO4^2-, ->)",
      "savol_formati": "yopiq | moslashtirish | ochiq | yozma",
      "variant_a": "", "variant_b": "", "variant_c": "", "variant_d": "", "variant_e": "", "variant_f": "",
      "togri_javob": "yopiqda A-D; moslashtirishda B,D,C; ochiqda qisqa javob; yozmada bo'sh",
      "bolim": "Umumiy kimyo | Anorganik kimyo | Organik kimyo | Kimyoviy masalalar",
      "mavzu": "Mavzu nomi",
      "turi": "Nazariy savol | Reaksiya tenglamasi | Hisoblash masalasi",
      "qiyinlik": "Oson | O‘rta | DTM / Murakkab",
      "izoh": "Nazariy izoh yoki yechim",
      "is_national_certificate": false
    }
  ],
  "search_term": "qidirilayotgan so'z",
  "ids": ["o'chiriladigan savol ID lari"],
  "update_id": "tahrirlanadigan savol ID si",
  "update_fields": {}
}

Qoidalar:
- Agar admin barcha savollarni o'chirishni / bazani tozalashni so'rasa ("hammasini o'chir", "bazani tozala"): action="clear_all" qil.
- Agar admin fayl (rasm, PDF, matn) yuklab yoki matn yozib savol qo'shishni so'rasa: action="add_questions" qil va barcha savollarni "questions" massiviga to'g'ri to'ldir.
- Agar admin savol qidirishni so'rasa: action="search_questions", search_term="kalit so'z".
- Agar admin oldingi suhbatda ko'rsatilgan aniq ID li savolni o'chirishni so'rasa: action="delete_questions", ids=["o'sha_id"]. Agar ID hali noma'lum bo'lsa, avval action="search_questions" qilib topib ko'rsat.
- Agar admin bazadagi savollar soni/statistikasini so'rasa: action="get_stats".
- Oddiy suhbat yoki kimyo savoli bo'lsa: action="chat".${historyText}`;

    const aiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: adminSystemPrompt }] },
          contents: [{ parts: userParts }],
          generationConfig: { responseMimeType: 'application/json' }
        })
      }
    );

    const aiData = await aiRes.json();
    if (aiData.error) return res.status(200).json({ reply: 'Google xatosi: ' + aiData.error.message });

    const rawText = aiData?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    let cmd;
    try {
      const m = rawText.match(/\{[\s\S]*\}/);
      cmd = JSON.parse(m ? m[0] : rawText);
    } catch {
      return res.status(200).json({ reply: rawText });
    }

    let reply = cmd.reply || '';
    let dbChanged = false;

    if (cmd.action === 'clear_all') {
      const r = await fetch(`${sbUrl}/rest/v1/questions?id=not.is.null`, {
        method: 'DELETE',
        headers: { ...sbHeaders(adminPin), Prefer: 'return=minimal' }
      });
      if (r.ok) {
        dbChanged = true;
        reply += `\n\n🗑️ Bazadagi barcha savollar to‘liq o‘chirildi! (Sahifani yangilang)`;
      } else {
        reply += `\n\n❌ Bazani tozalashda xatolik: ${await r.text()}`;
      }
    } else if (cmd.action === 'add_questions' && Array.isArray(cmd.questions) && cmd.questions.length > 0) {
      const rows = cmd.questions.map(normalizeDbQuestion).filter((q) => q.savol);
      const r = await fetch(`${sbUrl}/rest/v1/questions`, {
        method: 'POST',
        headers: { ...sbHeaders(adminPin), Prefer: 'return=representation' },
        body: JSON.stringify(rows)
      });
      if (!r.ok) {
        const errText = await r.text();
        reply += `\n\n❌ Bazaga qo‘shishda xatolik: ${errText}`;
      } else {
        const inserted = await r.json();
        dbChanged = true;
        reply += `\n\n✅ ${inserted.length} ta savol Supabase bazasiga muvaffaqiyatli qo‘shildi! (Sahifani yangilasangiz ko‘rinadi)`;
      }
    } else if (cmd.action === 'search_questions') {
      const r = await fetch(`${sbUrl}/rest/v1/rpc/search_questions`, {
        method: 'POST',
        headers: sbHeaders(adminPin),
        body: JSON.stringify({
          p_bolim: null, p_mavzu: null, p_turi: null, p_qiyinlik: null, p_format: null,
          p_term: cmd.search_term || null, p_limit: 10, p_offset: 0
        })
      });
      const rows = r.ok ? await r.json() : [];
      if (!rows.length) {
        reply += `\n\n🔎 "${cmd.search_term || ''}" bo‘yicha savol topilmadi.`;
      } else {
        const listText = rows
          .map((q, i) => `${i + 1}. [ID: ${q.id}] (${q.bolim} / ${q.savol_formati}) ${String(q.savol).slice(0, 90)}...`)
          .join('\n');
        reply += `\n\n🔎 Topilgan savollar (${rows[0]?.total_count || rows.length} tadan ${rows.length} tasi):\n${listText}`;
      }
    } else if (cmd.action === 'delete_questions' && Array.isArray(cmd.ids) && cmd.ids.length > 0) {
      let deleted = 0;
      for (const id of cmd.ids) {
        const r = await fetch(`${sbUrl}/rest/v1/questions?id=eq.${encodeURIComponent(String(id))}`, {
          method: 'DELETE',
          headers: { ...sbHeaders(adminPin), Prefer: 'return=representation' }
        });
        if (r.ok) {
          const d = await r.json();
          if (d.length > 0) deleted++;
        }
      }
      dbChanged = deleted > 0;
      reply += deleted > 0
        ? `\n\n🗑️ ${deleted} ta savol bazadan o‘chirildi! (Sahifani yangilang)`
        : `\n\n❌ Ko‘rsatilgan ID bo‘yicha savol topilmadi yoki o‘chirilmadi.`;
    } else if (cmd.action === 'update_question' && cmd.update_id && cmd.update_fields) {
      const r = await fetch(`${sbUrl}/rest/v1/questions?id=eq.${encodeURIComponent(String(cmd.update_id))}`, {
        method: 'PATCH',
        headers: { ...sbHeaders(adminPin), Prefer: 'return=representation' },
        body: JSON.stringify(cmd.update_fields)
      });
      if (r.ok) {
        dbChanged = true;
        reply += `\n\n✏️ [ID: ${cmd.update_id}] savol yangilandi!`;
      } else {
        reply += `\n\n❌ Yangilashda xatolik: ${await r.text()}`;
      }
    } else if (cmd.action === 'get_stats') {
      const r = await fetch(`${sbUrl}/rest/v1/rpc/question_stats`, {
        method: 'POST',
        headers: sbHeaders(adminPin),
        body: JSON.stringify({})
      });
      const stats = r.ok ? await r.json() : [];
      const total = stats.reduce((s, x) => s + Number(x.n || 0), 0);
      const ms = stats.reduce((s, x) => s + Number(x.n_ms || 0), 0);
      reply += `\n\n📊 Bazada jami: ${total} ta savol (shundan ${ms} tasi Milliy Sertifikat).`;
    }

    return res.status(200).json({ reply, dbChanged });
  } catch (error) {
    return res.status(500).json({ error: 'Serverda xatolik: ' + error.message });
  }
}
