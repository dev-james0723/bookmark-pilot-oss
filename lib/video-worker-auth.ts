import { timingSafeEqual } from 'node:crypto';

export function validWorkerBearer(
  header: string | null | undefined,
  secret: string | null | undefined,
) {
  if (!header || !secret) return false;
  const supplied = Buffer.from(header);
  const expected = Buffer.from('Bearer ' + secret);
  if (supplied.length !== expected.length) return false;
  return timingSafeEqual(supplied, expected);
}

const WORKER_ID = /^[A-Za-z0-9._:-]{1,128}$/;

export function validWorkerId(value: string | null | undefined): value is string {
  return typeof value === 'string' && WORKER_ID.test(value);
}
