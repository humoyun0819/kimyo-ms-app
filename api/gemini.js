export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Faqat POST so‘rov qabul qilinadi' });
  }

  const { prompt } = req.body;
  if (!prompt) {
    return res.status(400).json({ error: 'Savol kiritilmadi' });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'API kalit topilmadi' });
  }

  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: `Sen "KIMYO MS" platformasining sun'iy intellektli kimyo ustozisan. O'quvchilarga o'zbek tilida, sodda, tushunarli va aniq javob ber. Masalalarni imkon qadar proporsiya va diagonal usulida tushuntir.\n\nSavol: ${prompt}`
                }
              ]
            }
          ]
        })
      }
    );

    const data = await response.json();

    if (data.error) {
      return res.status(200).json({ reply: 'Google xatosi: ' + data.error.message });
    }

    const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text || 'Javob olib bo‘lmadi.';
    return res.status(200).json({ reply });
  } catch (error) {
    return res.status(500).json({ error: 'Serverda xatolik yuz berdi: ' + error.message });
  }
}
