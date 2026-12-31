import crypto from 'node:crypto';

export interface AuthUser {
  id: number | string;
  email: string;
  name?: string;
}

export class AuthHelper {
  private readonly secret: string;

  constructor(secret?: string) {
    this.secret = secret || crypto.randomBytes(32).toString('hex');
  }

  hashPassword(password: string): string {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(password, salt, 64).toString('hex');
    return `${salt}:${derived}`;
  }

  verifyPassword(password: string, stored: string): boolean {
    const parts = stored.split(':');
    if (parts.length !== 2) return false;
    const [salt, expectedHex] = parts;
    const actual = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  }

  signToken(user: AuthUser, ttlSeconds = 60 * 60 * 24 * 7): string {
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(
      JSON.stringify({
        sub: user.id,
        email: user.email,
        name: user.name,
        exp: Math.floor(Date.now() / 1000) + ttlSeconds,
      }),
    ).toString('base64url');
    const sig = crypto
      .createHmac('sha256', this.secret)
      .update(`${header}.${payload}`)
      .digest('base64url');
    return `${header}.${payload}.${sig}`;
  }

  verifyToken(token: string): AuthUser | null {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, payload, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', this.secret)
      .update(`${header}.${payload}`)
      .digest('base64url');

    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

    try {
      const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
        sub?: number | string;
        email?: string;
        name?: string;
        exp?: number;
      };
      if (parsed.exp && parsed.exp < Math.floor(Date.now() / 1000)) return null;
      if (parsed.sub === undefined || !parsed.email) return null;
      return { id: parsed.sub, email: parsed.email, name: parsed.name };
    } catch {
      return null;
    }
  }

  extractUserFromHeaders(headers: Headers): AuthUser | null {
    const authHeader = headers.get('authorization');
    if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
      return this.verifyToken(authHeader.slice(7).trim());
    }
    const cookieHeader = headers.get('cookie');
    if (cookieHeader) {
      for (const pair of cookieHeader.split(';')) {
        const idx = pair.indexOf('=');
        if (idx === -1) continue;
        const k = pair.slice(0, idx).trim();
        const v = pair.slice(idx + 1).trim();
        if (k === 'on404_token' || k === 'token' || k === 'session') {
          const user = this.verifyToken(decodeURIComponent(v));
          if (user) return user;
        }
      }
    }
    return null;
  }
}
