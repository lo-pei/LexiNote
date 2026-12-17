import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coreText, screenQuestion } from '@ln/utils';

test('coreText：去掉空白、标点、表情，保留字母数字汉字', () => {
  assert.equal(coreText('  Hi, 你好！ '), 'Hi你好');
  assert.equal(coreText('？？'), '');
  assert.equal(coreText('。。。'), '');
  assert.equal(coreText('👍👍'), '');
  assert.equal(coreText('consideration'), 'consideration');
});

test('纯标点判为空', () => {
  const r = screenQuestion('？？？');
  assert.equal(r.blocked, true);
  assert.equal(r.kind, 'empty');
});

test('纯表情判为空', () => {
  const r = screenQuestion('👍👍👍');
  assert.equal(r.blocked, true);
  assert.equal(r.kind, 'empty');
});

test('空串与纯空白判为空', () => {
  assert.equal(screenQuestion('').kind, 'empty');
  assert.equal(screenQuestion('   \n\t').kind, 'empty');
});

test('单字判为太短', () => {
  const r = screenQuestion('法');
  assert.equal(r.blocked, true);
  assert.equal(r.kind, 'too-short');
});

test('单个字母也判为太短', () => {
  const r = screenQuestion('a');
  assert.equal(r.blocked, true);
  assert.equal(r.kind, 'too-short');
});

test('寒暄词整句相等才拦', () => {
  for (const word of ['你好', '您好', '在吗', 'hi', 'Hello', 'test', '谢谢', 'ok']) {
    const r = screenQuestion(word);
    assert.equal(r.blocked, true, `${word} 应被拦下`);
    assert.equal(r.kind, 'greeting', `${word} 应判为寒暄`);
  }
});

test('单字寒暄走寒暄话术，不是「太短」', () => {
  // 判长度放在寒暄之后，否则 '嗯'/'哦'/'好' 会掉进 too-short 分支
  for (const word of ['嗯', '哦', '好']) {
    const r = screenQuestion(word);
    assert.equal(r.blocked, true);
    assert.equal(r.kind, 'greeting', `${word} 应判为寒暄`);
  }
});

test('寒暄词带标点仍然命中', () => {
  const r = screenQuestion('你好！');
  assert.equal(r.blocked, true);
  assert.equal(r.kind, 'greeting');
});

test('寒暄后面跟着真问题必须放行', () => {
  // 这是整套判定最容易出错的地方：前缀匹配会把这一句误杀
  const r = screenQuestion('你好，请解释一下 consideration 的对价含义');
  assert.equal(r.blocked, false);
});

test('正常的短提问必须放行', () => {
  for (const q of ['对价', '什么是 consideration', '马伯里诉麦迪逊', '我这周该复习什么']) {
    assert.equal(screenQuestion(q).blocked, false, `${q} 不应被拦`);
  }
});

test('「好的」被拦，但「好的，那这条法条怎么理解」放行', () => {
  assert.equal(screenQuestion('好的').blocked, true);
  assert.equal(screenQuestion('好的，那这条法条怎么理解').blocked, false);
});

test('会被误认成寒暄的真术语要放行', () => {
  // hey 是 legal writing 里的真实术语（Hey v. ... 判例名的一部分），
  // 但单说 hey 确实没有信息量；这里验证的是「不是整句相等就不拦」
  assert.equal(screenQuestion('hey 在判例里怎么用').blocked, false);
});

test('拦下时必带回话，放行时回话为空', () => {
  assert.ok(screenQuestion('？').reply.length > 0);
  assert.equal(screenQuestion('什么是对价').reply, '');
});

test('全角字母数字经 NFKC 归一并正常放行', () => {
  assert.equal(screenQuestion('ＵＣＣ 第 2-207 条').blocked, false);
  assert.equal(screenQuestion('ＨＩ').blocked, true);
});