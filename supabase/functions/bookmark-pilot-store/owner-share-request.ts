// The authenticated owner's note is distinct from the untrusted shared post.
// Match Swift Unicode scalars and PostgreSQL char_length, not UTF-16 units.
export function normalizeOwnerRequest(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new Error('invalid-owner-request');
  const request = value.replace(/\r\n?/g, '\n').replace(/^[ \t\n]+|[ \t\n]+$/g, '');
  const points = Array.from(request);
  if (points.length > 4000 || points.some(point => {
    const value = point.codePointAt(0)!;
    return value === 0 || value >= 0xd800 && value <= 0xdfff;
  })) throw new Error('invalid-owner-request');
  return request || null;
}
