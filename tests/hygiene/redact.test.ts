import { describe, expect, it } from 'bun:test';
import { redactText, redactObject, patchLeaks } from '../../scripts/lib/redact.js';

describe('redact', () => {
  const ctx = { root: 'D:/ai-town', home: 'C:/Users/tester' };

  it('redacts root/home/secret patterns', () => {
    const input = 'path D:/ai-town/scripts and C:/Users/tester/config OPENAI_API_KEY=sk-proj-abcdefghijklmnopqrstuvwxyz ghp_1234567890abcdefghij1234567890ab';
    const out = redactText(input, ctx).text;
    expect(out).toContain('<AI_TOWN_ROOT>');
    expect(out).toContain('<HOME>');
    expect(out).not.toContain('sk-proj-');
    expect(out).not.toContain('ghp_');
    expect(out).toContain('OPENAI_API_KEY=<redacted>');
  });

  it('redacts objects recursively', () => {
    const obj = { token: 'Bearer eyJaaaaaaaaaa.bbbbbbbbbbb.cccccccccc', nested: ['C:\\Users\\tester\\x'] };
    const out = redactObject(obj, ctx) as any;
    expect(out.token).toBe('Bearer <jwt>');
    expect(out.nested[0]).toContain('<HOME>');
  });

  it('detects patch leaks', () => {
    const patch = '+API_KEY=sk-proj-abcdefghijklmnopqrstuvwxyz\n+email=test@example.org\n+real=user@private.co';
    const leaks = patchLeaks(patch, ctx);
    expect(leaks.some((l) => l.includes('token') || l.includes('secret'))).toBe(true);
    expect(leaks.length).toBeGreaterThan(0);
  });

  it('redacts DATABASE_URL and quoted CONNECTION_STRING assignments', () => {
    const input = 'DATABASE_URL=postgres://user:pass@host/db CONNECTION_STRING="Server=host;Password=secret value"';
    const out = redactText(input, ctx).text;
    expect(out).not.toContain('postgres://user:pass');
    expect(out).not.toContain('Password=secret value');
    expect(out).toContain('DATABASE_URL=<redacted>');
    expect(out).toContain('CONNECTION_STRING=<redacted>');
  });

  it('allows non-personal example emails while redacting personal emails', () => {
    const input = 'contact admin@example.com or user@private.co';
    const out = redactText(input, ctx).text;
    expect(out).toContain('admin@example.com');
    expect(out).not.toContain('user@private.co');
    expect(out).toContain('<email>');
  });
});
