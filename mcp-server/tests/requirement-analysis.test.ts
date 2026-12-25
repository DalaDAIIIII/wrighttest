import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyzeRequirement, segmentRequirement, type RequirementPage } from '../src/requirement-analysis.js';

const pages: RequirementPage[] = [{
  id: 'pg1',
  name: 'Orders',
  requiresAuth: true,
  features: [
    { id: 'f1', name: 'Create order', aliases: ['新建订单'], template: { steps: [{}, {}] }, validation: { valid: true } },
    { id: 'f2', name: 'Filter list', aliases: ['筛选', 'to'], template: { steps: [{}] } },
    { id: 'f3', name: 'Broken template', aliases: ['坏模板'], validation: { valid: false } }
  ]
}];

test('CJK aliases match a requirement fragment', () => {
  const analysis = analyzeRequirement({ requirement: '新建订单后应在列表中看到订单', pages });
  assert.equal(analysis.matches.length, 1);
  assert.equal(analysis.matches[0].featureId, 'f1');
  assert.deepEqual(analysis.matches[0].matchedTerms, ['新建订单']);
  assert.equal(analysis.matches[0].templateSteps, 2);
  assert.equal(analysis.matches[0].requiresAuth, true);
});

test('very short latin fragments do not create accidental matches', () => {
  const analysis = analyzeRequirement({ requirement: 'go to the settings page', pages });
  assert.equal(analysis.matches.some((match) => match.featureId === 'f2'), false);
});

test('requirement fragments without a template are reported as uncovered', () => {
  const analysis = analyzeRequirement({ requirement: '新建订单；登录失败应提示错误', pages });
  assert.equal(analysis.matches[0].featureId, 'f1');
  assert.deepEqual(analysis.unmatchedSegments, ['登录失败应提示错误']);
  assert.equal(analysis.totalSegments, 2);
});

test('an invalid template is still matched so the caller can skip it explicitly', () => {
  const analysis = analyzeRequirement({ requirement: '坏模板需要修复', pages });
  assert.equal(analysis.matches[0].featureId, 'f3');
  assert.equal(analysis.matches[0].valid, false);
});

test('existing knowledge checks are reported per feature', () => {
  const analysis = analyzeRequirement({
    requirement: '新建订单',
    pages,
    existingChecks: [{ testId: 't1', featureId: 'f1' }, { testId: 't2', featureId: 'f1' }]
  });
  assert.equal(analysis.matches[0].existingCheckId, 't1');
});

test('segments are trimmed, de-duplicated, and bounded in length', () => {
  const long = 'x'.repeat(200);
  const segments = segmentRequirement(`  新建订单  ;新建订单；${long}；筛选列表`);
  assert.deepEqual(segments, ['新建订单', '筛选列表']);
});
