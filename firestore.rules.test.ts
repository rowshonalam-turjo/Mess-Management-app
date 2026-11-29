import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = process.cwd();
const rulesText = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
const blueprint = JSON.parse(fs.readFileSync(path.join(ROOT, 'firebase-blueprint.json'), 'utf8')) as {
  entities: Record<string, { required?: string[]; properties: Record<string, unknown> }>;
  firestore: Record<string, { schema: { $ref: string } }>;
};

test('firestore.rules starts with global fail-closed deny rule', () => {
  assert.match(rulesText, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
});

test('all blueprint paths have dedicated match blocks and entity validators', () => {
  const expectedMatches = [
    'match /users/{userId}/private/{docId}',
    'match /users/{userId}/messRefs/{messId}',
    'match /messInvites/{inviteCode}',
    'match /claimTokens/{claimHash}',
    'match /messes/{messId}',
    'match /memberUids/{uid}',
    'match /members/{memberId}',
    'match /meals/{mealId}',
    'match /completedDates/{compId}',
    'match /expenses/{expenseId}',
    'match /deposits/{depositId}',
    'match /fixedBills/{billId}',
    'match /chatMessages/{messageId}',
  ];

  for (const matcher of expectedMatches) {
    assert.ok(rulesText.includes(matcher), `Missing match block: ${matcher}`);
  }

  // Every entity's keys in firebase-blueprint.json appear in its validator hasAll/hasOnly
  for (const [entityName, schema] of Object.entries(blueprint.entities)) {
    const validatorFn = `function isValid${entityName === 'UserPrivateProfile' ? 'UserPrivateProfile' : entityName === 'UserMessRef' ? 'UserMessRef' : entityName === 'MessInvite' ? 'MessInvite' : entityName === 'ClaimToken' ? 'ClaimToken' : entityName === 'MessWorkspace' ? 'MessWorkspace' : entityName === 'MessMemberUid' ? 'MemberUid' : entityName === 'MessMember' ? 'MessMember' : entityName}`;
    assert.ok(rulesText.includes(validatorFn), `Missing validator ${validatorFn}`);
    for (const key of Object.keys(schema.properties)) {
      assert.ok(
        rulesText.includes(`'${key}'`),
        `Blueprint key '${key}' on ${entityName} is missing from firestore.rules`,
      );
    }
  }
});

test('Dirty Dozen 1 & 3: authenticated UID gate and atomic mess creation enforced', () => {
  assert.match(rulesText, /function isVerifiedUser\(\)\s*\{\s*return isSignedIn\(\);/);
  assert.match(rulesText, /existsAfter\(memberUidDocPath\(messId, request\.auth\.uid\)\)/);
  assert.match(rulesText, /existsAfter\(\/databases\/\$\(database\)\/documents\/messInvites\/\$\(incoming\(\)\.inviteCode\)\)/);
});

test('Dirty Dozen 2: joining a mess restricts memberUids role strictly to member', () => {
  assert.match(
    rulesText,
    /incoming\(\)\.role == 'member'\s*&& incoming\(\)\.memberId == ''\s*&& exists\(\/databases\/\$\(database\)\/documents\/messes\/\$\(messId\)\)/,
  );
});

test('Dirty Dozen 4 & 5: private PII is owner-only and sensitive collections disable list', () => {
  const privateBlock = rulesText.slice(
    rulesText.indexOf('match /users/{userId}/private/{docId}'),
    rulesText.indexOf('match /users/{userId}/messRefs/{messId}'),
  );
  assert.match(privateBlock, /allow get:\s*if isOwner\(userId\)/);
  assert.match(privateBlock, /allow list:\s*if false;/);

  for (const blockName of ['match /messInvites/{inviteCode}', 'match /claimTokens/{claimHash}', 'match /messes/{messId}', 'match /memberUids/{uid}']) {
    const idx = rulesText.indexOf(blockName);
    const slice = rulesText.slice(idx, idx + 400);
    assert.match(slice, /allow list:\s*if false;/, `${blockName} must forbid unbounded list`);
  }
});

test('Dirty Dozen 6, 7, 8, 9, 10, 11: expense anti-hijack, field allowlisting, and timestamp locks', () => {
  const expensesBlock = rulesText.slice(
    rulesText.indexOf('match /expenses/{expenseId}'),
    rulesText.indexOf('match /deposits/{depositId}'),
  );
  assert.match(expensesBlock, /incoming\(\)\.createdByUid == request\.auth\.uid/);
  assert.match(expensesBlock, /incoming\(\)\.deleteRequested == false/);
  assert.match(expensesBlock, /incoming\(\)\.paidByMemberId == getMessMemberGate\(messId\)\.memberId/);
  assert.match(expensesBlock, /incoming\(\)\.source == 'personal' \|\| incoming\(\)\.status == 'pending'/);
  assert.match(expensesBlock, /allow delete:\s*if isValidId\(messId\) && isValidId\(expenseId\) && isMessManager\(messId\);/);
  assert.match(rulesText, /incoming\(\)\.createdAt == existing\(\)\.createdAt/);
  assert.match(rulesText, /incoming\(\)\.updatedAt == request\.time/);
  assert.match(rulesText, /function isValidId\(id\)\s*\{\s*return id is string && id\.size\(\) >= 1 && id\.size\(\) <= 128/);
});

test('Dirty Dozen 12: chat enforces senderUid, senderMemberId binding, and owner/super_admin delete', () => {
  const chatBlock = rulesText.slice(
    rulesText.indexOf('match /chatMessages/{messageId}'),
  );
  assert.match(chatBlock, /incoming\(\)\.senderUid == request\.auth\.uid/);
  assert.match(chatBlock, /incoming\(\)\.senderMemberId == getMessMemberGate\(messId\)\.memberId/);
  assert.match(chatBlock, /allow delete:\s*if isValidId\(messId\)\s*&& isValidId\(messageId\)\s*&& isVerifiedMessMember\(messId\)\s*&& \(existing\(\)\.senderUid == request\.auth\.uid \|\| isMessSuperAdmin\(messId\)\);/);
});

test('fixedBills collection restricts create/delete to super_admin, allows manager payment updates, and validates billType/paymentMethod enums', () => {
  const fixedBillsBlock = rulesText.slice(
    rulesText.indexOf('match /fixedBills/{billId}'),
    rulesText.indexOf('match /chatMessages/{messageId}'),
  );
  assert.match(fixedBillsBlock, /allow create:\s*if isValidId\(messId\)[\s\S]*&& isMessSuperAdmin\(messId\)[\s\S]*&& isValidFixedBillDoc\(incoming\(\), messId\)/);
  assert.match(fixedBillsBlock, /isMessManager\(messId\)[\s\S]*affectedKeys\(\)\.hasOnly\(\['paid', 'paymentMethod', 'paidDate', 'paidByUid', 'note', 'updatedAt'\]\)/);
  assert.match(fixedBillsBlock, /allow delete:\s*if isValidId\(messId\) && isValidId\(billId\) && isMessSuperAdmin\(messId\);/);
  assert.match(rulesText, /data\.billType in \['seat_rent', 'service_charge', 'khala_bill'\]/);
  assert.match(rulesText, /data\.paymentMethod in \['cash', 'online'\]/);
});

test('allow list clauses avoid get()/exists() calls and bind request.auth.uid', () => {
  const listMatches = [...rulesText.matchAll(/allow list:\s*if\s+([^;]+);/g)];
  assert.ok(listMatches.length >= 6);
  for (const [, expr] of listMatches) {
    assert.ok(!expr.includes('get(') && !expr.includes('exists('), `allow list must not call get/exists: ${expr}`);
    assert.ok(
      expr === 'false' || expr.includes('request.auth.uid'),
      `allow list must filter by request.auth.uid or be false: ${expr}`,
    );
  }
});
