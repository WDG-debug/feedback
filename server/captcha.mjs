import crypto from 'node:crypto';

const ALPHABET = 'абвгдежзиклмнпрстуфхцчшщэюя23456789';
const CODE_LENGTH = 5;
const TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_TRACKED = 5000;

function escapeXml(ch) {
  switch (ch) {
    case '&':
      return '&amp;';
    case '<':
      return '&lt;';
    case '>':
      return '&gt;';
    case '"':
      return '&quot;';
    default:
      return ch;
  }
}

function randomInt(max) {
  return crypto.randomInt(0, max);
}

function generateCode() {
  let out = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) {
    out += ALPHABET[randomInt(ALPHABET.length)];
  }
  return out;
}

function renderSvg(code) {
  const width = 150;
  const height = 46;
  const chars = [...code];
  const lines = [];

  for (let i = 0; i < 4; i += 1) {
    const x1 = randomInt(25);
    const y1 = 6 + randomInt(height - 12);
    const x2 = width - randomInt(25);
    const y2 = 6 + randomInt(height - 12);
    lines.push(
      `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#b8c0cc" stroke-width="1.3" stroke-linecap="round"/>`,
    );
  }

  const dots = [];
  for (let i = 0; i < 18; i += 1) {
    const cx = 6 + randomInt(width - 12);
    const cy = 6 + randomInt(height - 12);
    dots.push(`<circle cx="${cx}" cy="${cy}" r="1.1" fill="#9aa4b2"/>`);
  }

  const letters = chars.map((ch, idx) => {
    const x = 18 + idx * 25 + (randomInt(5) - 2);
    const y = 31 + (randomInt(7) - 3);
    const angle = randomInt(25) - 12;
    return `<text x="${x}" y="${y}" transform="rotate(${angle} ${x} ${y})" font-family="Segoe UI, Roboto, Arial, sans-serif" font-size="24" font-weight="600" fill="#18212f">${escapeXml(ch)}</text>`;
  });

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Символы защитного кода">`,
    `<rect width="${width}" height="${height}" rx="10" fill="#eef0f4"/>`,
    ...lines,
    ...dots,
    ...letters,
    '</svg>',
  ].join('');
}

export function createCaptchaStore(secretInput) {
  const secret =
    typeof secretInput === 'string' && secretInput.length >= 16
      ? secretInput
      : crypto.randomBytes(32).toString('hex');

  // challengeId -> expiresAt (single-use consumption)
  const activeChallenges = new Map();

  function prune(nowMs) {
    for (const [id, exp] of activeChallenges) {
      if (exp <= nowMs) activeChallenges.delete(id);
    }
    while (activeChallenges.size > MAX_TRACKED) {
      const oldest = activeChallenges.keys().next().value;
      if (!oldest) break;
      activeChallenges.delete(oldest);
    }
  }

  function sign(payloadJson, answerNormalized) {
    return crypto
      .createHmac('sha256', secret)
      .update(payloadJson)
      .update('\n')
      .update(answerNormalized)
      .digest('base64url');
  }

  function issue(nowMs = Date.now()) {
    prune(nowMs);
    const code = generateCode();
    const id = crypto.randomUUID();
    const exp = nowMs + TTL_MS;
    activeChallenges.set(id, exp);

    const payloadJson = JSON.stringify({ id, exp });
    const payloadB64 = Buffer.from(payloadJson, 'utf8').toString('base64url');
    const sig = sign(payloadJson, code.toLowerCase());
    const token = `${payloadB64}.${sig}`;
    const svg = renderSvg(code);
    const imageDataUrl = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;

    return {
      token,
      imageDataUrl,
      expiresAt: exp,
      // exposed only for deterministic automated tests when requested
      _debugCode: code,
    };
  }

  function verify(token, rawAnswer, nowMs = Date.now()) {
    prune(nowMs);
    if (typeof token !== 'string' || typeof rawAnswer !== 'string') {
      return { ok: false, reason: 'MISSING' };
    }
    const answer = rawAnswer.trim().toLowerCase();
    if (!answer) {
      return { ok: false, reason: 'EMPTY' };
    }
    const dot = token.indexOf('.');
    if (dot <= 0 || dot === token.length - 1) {
      return { ok: false, reason: 'MALFORMED' };
    }
    const payloadB64 = token.slice(0, dot);
    const providedSig = token.slice(dot + 1);

    let payloadJson;
    let payload;
    try {
      payloadJson = Buffer.from(payloadB64, 'base64url').toString('utf8');
      payload = JSON.parse(payloadJson);
    } catch {
      return { ok: false, reason: 'MALFORMED' };
    }

    if (!payload || typeof payload.id !== 'string' || typeof payload.exp !== 'number') {
      return { ok: false, reason: 'MALFORMED' };
    }

    if (payload.exp <= nowMs) {
      activeChallenges.delete(payload.id);
      return { ok: false, reason: 'EXPIRED' };
    }

    if (!activeChallenges.has(payload.id)) {
      return { ok: false, reason: 'USED_OR_UNKNOWN' };
    }

    const expectedSig = sign(payloadJson, answer);
    const a = Buffer.from(providedSig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');

    // Always consume challenge on verification attempt to prevent brute-force
    activeChallenges.delete(payload.id);

    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { ok: false, reason: 'MISMATCH' };
    }

    return { ok: true };
  }

  return { issue, verify };
}
