import { describe, expect, it } from 'bun:test';
import { redactText, redactObject, patchLeaks } from '../scripts/lib/redact.js';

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
});
