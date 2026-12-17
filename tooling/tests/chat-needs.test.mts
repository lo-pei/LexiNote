import test from 'node:test';
import assert from 'node:assert/strict';
import { CHAT_NEEDS, MAX_CHAT_NEEDS, pickNeeds } from '../../packages/utils/src/chat-needs.ts';

/**
 * 这组用例盯的是一条真实回归：
 * 调用处曾用 `if (picked.length) needs = picked`，把模型明确返回的 `[]`
 * 当成「字段没给」，于是退回默认的 `['docs']`——学生问「怎么背单词」
 * 也要白扫一遍全库。空数组必须是一种**有意义的答案**，不是缺失。
 */

test('字段缺失返回 null，交给调用方决定默认值', () => {
  assert.equal(pickNeeds(undefined), null);
  assert.equal(pickNeeds(null), null);
  assert.equal(pickNeeds('docs'), null);
  assert.equal(pickNeeds(42), null);
  assert.equal(pickNeeds({ 0: 'docs' }), null);
});

test('明确空数组返回空数组，不能退化成默认值', () => {
  const r = pickNeeds([]);
  assert.notEqual(r, null);
  assert.deepEqual(r, []);
});

test('全部是白名单外的名字时也返回空数组', () => {
  // 模型想要的能力这里没有，一次都别查——拿不相干的词扫库只会答非所问
  assert.deepEqual(pickNeeds(['translate', 'bogus', 'search']), []);
});

test('正常取值：过滤非法项、去重、保序', () => {
  assert.deepEqual(pickNeeds(['docs']), ['docs']);
  assert.deepEqual(pickNeeds(['review', 'vocab']), ['review', 'vocab']);
  assert.deepEqual(pickNeeds(['docs', 'bogus', 'progress']), ['docs', 'progress']);
  assert.deepEqual(pickNeeds(['docs', 'docs', 'docs']), ['docs']);
});

test('大小写与空白归一', () => {
  assert.deepEqual(pickNeeds([' DOCS ', 'Review']), ['docs', 'review']);
});

test('非字符串项被丢掉，不影响其余', () => {
  assert.deepEqual(pickNeeds(['docs', 1, null, undefined, {}, ['review']]), ['docs']);
});

test('上限截断，默认 3 个', () => {
  assert.equal(MAX_CHAT_NEEDS, 3);
  assert.deepEqual(pickNeeds(['docs', 'progress', 'review', 'vocab']), ['docs', 'progress', 'review']);
});

test('上限可覆盖，且负数归零', () => {
  assert.deepEqual(pickNeeds(['docs', 'progress'], 1), ['docs']);
  assert.deepEqual(pickNeeds(['docs'], 0), []);
  assert.deepEqual(pickNeeds(['docs'], -5), []);
});

test('白名单就是那四个名字', () => {
  assert.deepEqual([...CHAT_NEEDS], ['docs', 'progress', 'review', 'vocab']);
});
