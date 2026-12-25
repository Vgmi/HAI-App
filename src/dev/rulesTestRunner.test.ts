import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RULES_TEST_SPECS,
  evaluateRuleAttempt,
  isPermissionDeniedError,
} from './rulesTestRunner';

test('RULES_TEST_SPECS defines all 19 Task 4 + Task 6 + Task 18 checks in exact order with expected outcomes', () => {
  assert.equal(RULES_TEST_SPECS.length, 19);

  const expectedOrder: Array<[number, 'denied' | 'allowed']> = [
    [1, 'denied'],
    [2, 'denied'],
    [3, 'denied'],
    [4, 'denied'],
    [5, 'denied'],
    [6, 'denied'],
    [7, 'allowed'],
    [8, 'allowed'],
    [9, 'allowed'],
    [10, 'allowed'],
    [11, 'denied'],
    [12, 'denied'],
    [13, 'denied'],
    [14, 'denied'],
    [15, 'allowed'],
    [16, 'denied'],
    [17, 'allowed'],
    [18, 'denied'],
    [19, 'denied'],
  ];

  expectedOrder.forEach(([id, expected], idx) => {
    assert.equal(RULES_TEST_SPECS[idx].id, id);
    assert.equal(RULES_TEST_SPECS[idx].expected, expected);
  });
});

test('evaluateRuleAttempt marks expected permission-denied as PASS and unexpected success as FAIL', () => {
  const deniedErr = Object.assign(new Error('Missing or insufficient permissions.'), {
    code: 'permission-denied',
  });

  assert.equal(isPermissionDeniedError(deniedErr), true);

  const deniedPass = evaluateRuleAttempt('denied', false, deniedErr);
  assert.equal(deniedPass.pass, true);
  assert.equal(deniedPass.actual, 'denied');

  const deniedFail = evaluateRuleAttempt('denied', true);
  assert.equal(deniedFail.pass, false);
  assert.equal(deniedFail.actual, 'allowed');

  const allowedPass = evaluateRuleAttempt('allowed', true);
  assert.equal(allowedPass.pass, true);
  assert.equal(allowedPass.actual, 'allowed');

  const allowedFail = evaluateRuleAttempt('allowed', false, deniedErr);
  assert.equal(allowedFail.pass, false);
  assert.equal(allowedFail.actual, 'denied');

  const notFoundErr = Object.assign(new Error('No document to update'), { code: 'not-found' });
  const unexpectedErr = evaluateRuleAttempt('denied', false, notFoundErr);
  assert.equal(unexpectedErr.pass, false);
  assert.equal(unexpectedErr.actual, 'error');
});
