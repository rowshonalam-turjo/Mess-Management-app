import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyAuthMiddlewareError,
  decodeJwtPayload,
  getFirebaseOperationNotAllowedMessage,
  getTokenAudience,
  isTokenProjectMismatch,
} from './authToken';

function makeMockJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.signature`;
}

test('decodeJwtPayload and isTokenProjectMismatch detect cross-project Firebase tokens', () => {
  const oldProjectToken = makeMockJwt({
    aud: 'united-research-55xj8',
    sub: 'user-123',
    email: 'ratutorial535@gmail.com',
  });

  const payload = decodeJwtPayload(oldProjectToken);
  assert.equal(payload?.sub, 'user-123');
  assert.equal(getTokenAudience(oldProjectToken), 'united-research-55xj8');
  assert.equal(isTokenProjectMismatch(oldProjectToken, 'gen-lang-client-0989163145'), true);
  assert.equal(isTokenProjectMismatch(oldProjectToken, 'united-research-55xj8'), false);
});

test('decodeJwtPayload and isTokenProjectMismatch handle malformed tokens safely', () => {
  assert.equal(decodeJwtPayload('not-a-jwt'), null);
  assert.equal(getTokenAudience('not-a-jwt'), null);
  assert.equal(isTokenProjectMismatch('not-a-jwt', 'gen-lang-client-0989163145'), false);
  assert.equal(isTokenProjectMismatch('', 'gen-lang-client-0989163145'), false);
});

test('classifyAuthMiddlewareError maps aud-claim argument-error to auth/project-mismatch', () => {
  const err = Object.assign(
    new Error(
      'Firebase ID token has incorrect "aud" (audience) claim. Expected "gen-lang-client-0989163145" but got "united-research-55xj8".',
    ),
    { code: 'auth/argument-error' },
  );

  const classified = classifyAuthMiddlewareError(err);
  assert.equal(classified.statusCode, 401);
  assert.equal(classified.code, 'auth/project-mismatch');
  assert.equal(classified.isProjectMismatch, true);
});

test('classifyAuthMiddlewareError maps expired and generic invalid tokens cleanly', () => {
  const expired = classifyAuthMiddlewareError({ code: 'auth/id-token-expired', message: 'Expired' });
  assert.equal(expired.code, 'auth/id-token-expired');
  assert.equal(expired.isProjectMismatch, false);

  const generic = classifyAuthMiddlewareError(new Error('Invalid signature'));
  assert.equal(generic.code, 'auth/invalid-token');
  assert.equal(generic.isProjectMismatch, false);
});

test('getFirebaseOperationNotAllowedMessage guides users clearly by auth context', () => {
  const emailMsg = getFirebaseOperationNotAllowedMessage('email_signin');
  assert.match(emailMsg, /Continue with Google/);
  assert.match(emailMsg, /Firebase Console/);

  const otpMsg = getFirebaseOperationNotAllowedMessage('phone_otp');
  assert.match(otpMsg, /Phone OTP/);
});
