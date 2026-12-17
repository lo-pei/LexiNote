/**
 * 引用校验单测。
 * 运行：npm test
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkCitations, needsCitationNotice } from '@ln/utils';

test('合法编号原样保留', () => {
  const r = checkCitations('对价是合同的要件[1]，判例见[2]。', 3);
  assert.equal(r.text, '对价是合同的要件[1]，判例见[2]。');
  assert.deepEqual(r.used, [1, 2]);
  assert.deepEqual(r.invalid, []);
  assert.equal(needsCitationNotice(r), false);
});

test('越界编号被抹掉，且不留空格尾巴', () => {
  const r = checkCitations('这一点见课件[7]。', 3);
  assert.equal(r.text, '这一点见课件。');
  assert.deepEqual(r.invalid, [7]);
  assert.deepEqual(r.used, []);
});

test('[0] 判为越界：资料从 1 编号', () => {
  const r = checkCitations('见资料[0]。', 3);
  assert.equal(r.text, '见资料。');
  assert.deepEqual(r.invalid, [0]);
});

test('零条资料时任何编号都越界', () => {
  const r = checkCitations('据[1]所述。', 0);
  assert.equal(r.text, '据所述。');
  assert.deepEqual(r.invalid, [1]);
});

test('合法与越界混排：只抹越界的那几个', () => {
  const r = checkCitations('A[1] B[9] C[2]', 2);
  assert.equal(r.text, 'A[1] B C[2]');
  assert.deepEqual(r.used, [1, 2]);
  assert.deepEqual(r.invalid, [9]);
  // 有合法编号，就不补免责句
  assert.equal(needsCitationNotice(r), false);
});

test('重复编号去重，不重复统计', () => {
  const r = checkCitations('[1] 一次 [1] 两次 [1] 三次', 1);
  assert.deepEqual(r.used, [1]);
  assert.deepEqual(r.invalid, []);
});

test('不碰方括号里的非数字：[a]、[]、[[1]]', () => {
  const r = checkCitations('引用[a]与[]与[[1]]', 2);
  // [[1]] 内层是合法编号，会被识别；外层方括号原样保留（这是模型写法问题，不是越界问题）
  assert.deepEqual(r.used, [1]);
  assert.deepEqual(r.invalid, []);
  assert.equal(r.text, '引用[a]与[]与[[1]]');
});

test('不合并连续编号：[1][3] 保持原样', () => {
  const r = checkCitations('见[1][3]。', 3);
  assert.equal(r.text, '见[1][3]。');
  assert.deepEqual(r.used, [1, 3]);
});

test('两位数字编号可识别', () => {
  const r = checkCitations('见[12]。', 2);
  assert.deepEqual(r.invalid, [12]);
  assert.equal(r.text, '见。');
});

test('纯文本无角标时不做任何改写', () => {
  const raw = '这是按常识作答的一段话，没有任何出处。';
  const r = checkCitations(raw, 4);
  assert.equal(r.text, raw);
  assert.deepEqual(r.used, []);
  assert.deepEqual(r.invalid, []);
  assert.equal(needsCitationNotice(r), false);
});

test('只有越界编号时才提示「没有可对应的出处」', () => {
  assert.equal(needsCitationNotice(checkCitations('见[5]', 2)), true);
  assert.equal(needsCitationNotice(checkCitations('见[1]', 2)), false);
  assert.equal(needsCitationNotice(checkCitations('没有任何角标', 2)), false);
});