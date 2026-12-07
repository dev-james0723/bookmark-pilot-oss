import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

export const X_SCOPES =
  'bookmark.read tweet.read users.read offline.access';

export function safeNext(value: string | null): string {
  if (!value || value.length > 2000 || /[\\\r\n]/.test(value)) return '/today';
  try {
    const decoded = decodeURIComponent(value);
    if (!/^\/(today|library|review|notifications|offline|graph|projects|settings|collections(?:\/[A-Za-z0-9_.-]{1,160})?)(?:\?|$)/.test(decoded)) {
      return '/today';
    }
    const url = new URL(value, 'https://local.invalid');
    return url.origin === 'https://local.invalid'
      ? url.pathname + url.search
      : '/today';
  } catch {
    return '/today';
  }
}

export function safeUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 4000) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export function pkce() {
  const verifier = randomBytes(32).toString('base64url');
  return {
    state: randomBytes(32).toString('base64url'),
    verifier,
    challenge: createHash('sha256').update(verifier).digest('base64url'),
  };
}

export function authorizeUrl(
  client: string,
  origin: string,
  state: string,
  challenge: string,
): string {
  const url = new URL('https://x.com/i/oauth2/authorize');
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: client,
    redirect_uri: origin + '/api/x/callback',
    scope: X_SCOPES,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  }).toString();
  return url.href;
}

export function validState(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length > 0 &&
    left.length === right.length &&
    timingSafeEqual(left, right);
}

function keyOf(key: string) {
  const decoded = Buffer.from(key, 'base64');
  if (decoded.length !== 32) {
    throw new Error('Encryption key must be 32 random bytes encoded as base64');
  }
  return decoded;
}

export function seal(value: unknown, key: string, purpose: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyOf(key), iv);
  cipher.setAAD(Buffer.from(purpose));
  const data = Buffer.concat([
    cipher.update(JSON.stringify(value), 'utf8'),
    cipher.final(),
  ]);
  return [
    'v1',
    iv.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    data.toString('base64url'),
  ].join('.');
}

export function unseal(value: string, key: string, purpose: string): unknown {
  if (value.length > 24000) throw new Error('Invalid envelope');
  const [version, iv, tag, ciphertext, ...rest] = value.split('.');
  if (version !== 'v1' || !iv || !tag || !ciphertext || rest.length) {
    throw new Error('Invalid envelope');
  }
  const decipher = createDecipheriv(
    'aes-256-gcm',
    keyOf(key),
    Buffer.from(iv, 'base64url'),
  );
  decipher.setAAD(Buffer.from(purpose));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  const plain = Buffer.concat([
    decipher.update(Buffer.from(ciphertext, 'base64url')),
    decipher.final(),
  ]);
  return JSON.parse(plain.toString('utf8')) as unknown;
}
