import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import handler, {
  createConfirmationToken,
  MODELS,
  requiresConfirmation,
  verifyConfirmationToken
} from './gemini.mjs';

test('uses the Gemini models recommended by the API error', () => {
  assert.deepEqual(MODELS, [
    'gemini-3.5-flash-lite',
    'gemini-3.5-flash',
    'gemini-2.5-flash-lite',
    'gemini-2.5-flash'
  ]);
});

test('confirmation tokens are signed, expire, and are tied to the admin PIN', () => {
  const cmd = { action: 'clear_all' };
  const token = createConfirmationToken(cmd, 'test-api-key', '1234', 1000);

  assert.deepEqual(verifyConfirmationToken(token, 'test-api-key', '1234', 1001), cmd);
  assert.equal(verifyConfirmationToken(token, 'test-api-key', '5678', 1001), null);
  assert.equal(verifyConfirmationToken(token, 'test-api-key', '1234', 601001), null);
  assert.equal(verifyConfirmationToken(`${token}tampered`, 'test-api-key', '1234', 1001), null);
  assert.equal(requiresConfirmation('clear_all'), true);
  assert.equal(requiresConfirmation('get_stats'), false);
});

test('a bulk deletion is not executed until its signed confirmation is submitted', async (t) => {
  const previousEnv = {
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY
  };
  const previousFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = 'test-api-key';
  process.env.SUPABASE_URL = 'https://supabase.example';
  process.env.SUPABASE_ANON_KEY = 'test-supabase-key';

  let deleteCount = 0;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.endsWith('/rpc/check_admin_pin')) {
      return new Response('true', { status: 200 });
    }
    if (target.includes('generativelanguage.googleapis.com')) {
      return new Response(JSON.stringify({
        candidates: [{
          content: {
            parts: [{
              functionCall: {
                name: 'admin_action',
                args: { action: 'clear_all', reply: 'Barcha savollarni o‘chirmoqchisiz.' }
              }
            }]
          }
        }]
      }), { status: 200 });
    }
    if (target.endsWith('/rest/v1/questions?id=not.is.null') && options.method === 'DELETE') {
      deleteCount += 1;
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected request: ${options.method || 'GET'} ${target}`);
  };

  t.after(() => {
    globalThis.fetch = previousFetch;
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const makeRes = () => ({
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  });

  const pendingRes = makeRes();
  await handler({
    method: 'POST',
    body: { prompt: 'Barcha savollarni o‘chir', adminPin: '1234' }
  }, pendingRes);

  assert.equal(pendingRes.statusCode, 200);
  assert.ok(pendingRes.body.pendingConfirmation?.token);
  assert.equal(deleteCount, 0);

  const confirmedRes = makeRes();
  await handler({
    method: 'POST',
    body: {
      prompt: 'TASDIQLAYMAN',
      adminPin: '1234',
      confirmationToken: pendingRes.body.pendingConfirmation.token
    }
  }, confirmedRes);

  assert.equal(confirmedRes.statusCode, 200);
  assert.match(confirmedRes.body.reply, /to‘liq o‘chirildi/);
  assert.equal(deleteCount, 1);
});

test('uploaded inline files use Gemini REST camel-case fields', async (t) => {
  const previousEnv = {
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY
  };
  const previousFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = 'test-api-key';
  process.env.SUPABASE_URL = 'https://supabase.example';
  process.env.SUPABASE_ANON_KEY = 'test-supabase-key';

  let geminiPayload;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.endsWith('/rpc/check_admin_pin')) {
      return new Response('true', { status: 200 });
    }
    if (target.includes('generativelanguage.googleapis.com')) {
      geminiPayload = JSON.parse(options.body);
      return new Response(JSON.stringify({
        candidates: [{
          content: {
            parts: [{
              functionCall: {
                name: 'admin_action',
                args: { action: 'chat', reply: 'Rasm tahlil qilindi.' }
              }
            }]
          }
        }]
      }), { status: 200 });
    }
    throw new Error(`Unexpected request: ${options.method || 'GET'} ${target}`);
  };

  t.after(() => {
    globalThis.fetch = previousFetch;
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const res = {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
  await handler({
    method: 'POST',
    body: {
      prompt: 'Rasmni tahlil qil',
      adminPin: '1234',
      file: { name: 'test.png', mimeType: 'image/png', data: 'aW1hZ2U=', isText: false }
    }
  }, res);

  const parts = geminiPayload.contents.at(-1).parts;
  assert.ok(parts.some((part) => part.inlineData?.mimeType === 'image/png'));
  assert.equal(parts.some((part) => part.inline_data), false);
  assert.match(res.body.reply, /Rasm tahlil qilindi/);
});

test('an explicitly requested PDF import is passed to Gemini and adds extracted questions', async (t) => {
  const previousEnv = {
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY
  };
  const previousFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = 'test-api-key';
  process.env.SUPABASE_URL = 'https://supabase.example';
  process.env.SUPABASE_ANON_KEY = 'test-supabase-key';

  let geminiPayload;
  let insertedQuestions;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.endsWith('/rpc/check_admin_pin')) {
      return new Response('true', { status: 200 });
    }
    if (target.includes('generativelanguage.googleapis.com')) {
      geminiPayload = JSON.parse(options.body);
      return new Response(JSON.stringify({
        candidates: [{
          content: {
            parts: [{
              functionCall: {
                name: 'admin_action',
                args: {
                  action: 'add_questions',
                  reply: 'PDFdagi birinchi variantni ajratdim.',
                  questions: [{
                    savol: 'Suvning formulasi qaysi?',
                    rasm_url: 'USE_UPLOADED_IMAGE_1',
                    image_asset_index: 1,
                    image_crop: { left: 0.25, top: 0.25, width: 0.5, height: 0.5 },
                    savol_formati: 'yopiq',
                    variant_a: 'H2O',
                    variant_b: 'CO2',
                    variant_c: 'O2',
                    variant_d: 'H2',
                    togri_javob: 'A'
                  }, {
                    savol: 'Ionlarni nomlari bilan moslashtiring.',
                    savol_formati: 'moslashtirish',
                    variant_a: 'Nitrat',
                    variant_b: 'Sulfit',
                    variant_c: 'Sulfat',
                    variant_d: 'Fosfat',
                    variant_e: 'Nitrit',
                    variant_f: 'Karbonat',
                    togri_javob: '1-C, 2-A, 3-D'
                  }]
                }
              }
            }]
          }
        }]
      }), { status: 200 });
    }
    if (target.endsWith('/rest/v1/questions') && options.method === 'POST') {
      insertedQuestions = JSON.parse(options.body);
      return new Response(JSON.stringify(insertedQuestions.map((question, index) => ({ ...question, id: index + 1 }))), {
        status: 201
      });
    }
    throw new Error(`Unexpected request: ${options.method || 'GET'} ${target}`);
  };

  t.after(() => {
    globalThis.fetch = previousFetch;
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const res = {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
  const pageImage = await sharp({
    create: { width: 20, height: 10, channels: 3, background: { r: 0, g: 100, b: 200 } }
  }).png().toBuffer();
  await handler({
    method: 'POST',
    body: {
      prompt: 'PDFdagi 1-variant savollarini bazaga qo‘sh',
      adminPin: '1234',
      file: {
        name: 'kimyo.pdf',
        mimeType: 'application/pdf',
        data: 'cGRm',
        isText: false,
        imageAssets: [{
          name: 'kimyo.pdf — PDF 1-sahifa',
          mimeType: 'image/png',
          data: pageImage.toString('base64'),
          sourcePage: 1
        }]
      }
    }
  }, res);

  const parts = geminiPayload.contents.at(-1).parts;
  assert.ok(parts.some((part) => part.inlineData?.mimeType === 'application/pdf'));
  assert.ok(parts.some((part) => part.inlineData?.mimeType === 'image/png'));
  assert.match(geminiPayload.systemInstruction.parts[0].text, /bu aniq ruxsatdir/);
  assert.match(geminiPayload.systemInstruction.parts[0].text, /image_crop/);
  assert.match(geminiPayload.systemInstruction.parts[0].text, /"1-B,2-D,3-C"/);
  assert.equal(insertedQuestions.length, 2);
  assert.match(insertedQuestions[0].rasm_url, /^data:image\/jpeg;base64,/);
  assert.equal(insertedQuestions[1].togri_javob, '1-C,2-A,3-D');
  assert.match(res.body.reply, /2 ta savol bazaga qo‘shildi/);
});

test('continues question imports in batches until all questions fit', async (t) => {
  const previousEnv = {
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY
  };
  const previousFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = 'test-api-key';
  process.env.SUPABASE_URL = 'https://supabase.example';
  process.env.SUPABASE_ANON_KEY = 'test-supabase-key';

  const makeQuestions = (start, end) => Array.from({ length: end - start + 1 }, (_, index) => ({
    savol: `Savol ${start + index}`,
    savol_formati: 'ochiq',
    togri_javob: `Javob ${start + index}`
  }));
  const batches = [
    makeQuestions(1, 10),
    makeQuestions(11, 20),
    makeQuestions(21, 30),
    makeQuestions(31, 40),
    makeQuestions(41, 43)
  ];
  let modelCall = 0;
  let insertedQuestions;
  let continuationPrompt = '';
  let continuationResponse = null;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.endsWith('/rpc/check_admin_pin')) {
      return new Response('true', { status: 200 });
    }
    if (target.includes('generativelanguage.googleapis.com')) {
      const payload = JSON.parse(options.body);
      if (modelCall > 0) {
        const lastTurn = payload.contents.at(-1);
        continuationResponse = lastTurn.parts.find((part) => part.functionResponse)?.functionResponse;
        continuationPrompt = lastTurn.parts.find((part) => part.text)?.text || '';
      }
      assert.equal(payload.generationConfig.maxOutputTokens, 65536);
      const questions = batches[modelCall++];
      return new Response(JSON.stringify({
        candidates: [{
          content: {
            parts: [{
              functionCall: {
                name: 'admin_action',
                args: {
                  action: 'add_questions',
                  reply: 'Savollarni qo‘shyapman.',
                  questions
                }
              }
            }]
          }
        }]
      }), { status: 200 });
    }
    if (target.endsWith('/rest/v1/questions') && options.method === 'POST') {
      insertedQuestions = JSON.parse(options.body);
      return new Response(JSON.stringify(insertedQuestions.map((question, index) => ({ ...question, id: index + 1 }))), {
        status: 201
      });
    }
    throw new Error(`Unexpected request: ${options.method || 'GET'} ${target}`);
  };

  t.after(() => {
    globalThis.fetch = previousFetch;
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const res = {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
  await handler({
    method: 'POST',
    body: {
      prompt: 'Hujjatdagi barcha savollarni bazaga qo‘sh',
      adminPin: '1234',
      file: { name: 'savollar.txt', mimeType: 'text/plain', data: '43 ta savol', isText: true }
    }
  }, res);

  assert.equal(modelCall, 5);
  assert.equal(continuationResponse?.name, 'admin_action');
  assert.match(continuationPrompt, /savollarni takrorlama/);
  assert.equal(insertedQuestions.length, 43);
  assert.match(insertedQuestions[0].savol, /^Savol 1$/);
  assert.match(insertedQuestions.at(-1).savol, /^Savol 43$/);
  assert.match(res.body.reply, /43 ta savol bazaga qo‘shildi/);
  assert.doesNotMatch(res.body.reply, /⚠️/);
});
