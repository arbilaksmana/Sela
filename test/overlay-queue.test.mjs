import assert from 'node:assert/strict';
import test from 'node:test';
import { queueAutoQuestion, takeAutoQuestion } from '../src/overlay-queue.mjs';

test('non-question transcript lines keep a queued auto question while an answer is running', () => {
  const first = queueAutoQuestion(undefined, 4, 'Apa rencana rilis?', 1_000);
  assert.deepEqual(first, { id: 4, question: 'Apa rencana rilis?', at: 1_000 });
  assert.equal(queueAutoQuestion(first, 4, '', 2_000), first);
  const second = queueAutoQuestion(first, 4, 'Kapan rilis?', 3_000);
  assert.deepEqual(second, { id: 4, question: 'Kapan rilis?', at: 3_000 });
  assert.equal(queueAutoQuestion(second, 5, 'Apa risiko?', 4_000).id, 5);
});

test('auto questions are only taken for the active meeting and within the queue window', () => {
  const auto = { id: 4, question: 'Apa rencana?', at: 1_000 };
  assert.deepEqual(takeAutoQuestion(auto, 4, 20_000), auto);
  assert.equal(takeAutoQuestion(auto, 5, 2_000), undefined);
  assert.equal(takeAutoQuestion(auto, 4, 31_001), undefined);
  assert.equal(takeAutoQuestion({ id: 4, question: 'x', at: Number.NaN }, 4, 2_000), undefined);
  assert.equal(takeAutoQuestion(undefined, 4, 1_000), undefined);
});