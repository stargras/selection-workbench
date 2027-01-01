import assert from 'node:assert/strict';
import { test } from 'node:test';
import { historyBaseLink } from '../../client/src/pages/selection-workbench/history-destination-model.ts';

test('显示真实配置的 Base 链接且保留数据表定位', () => {
  for (const link of [
    'https://team.larkoffice.com/base/TestBaseToken01',
    'https://team.feishu.cn/base/TestBaseToken02?table=tblExample01',
    'https://team.larksuite.com/base/TestBaseToken03',
  ]) {
    assert.equal(historyBaseLink(link), link);
  }
});

test('未配置或非飞书 Base 目标无可点击链接', () => {
  for (const input of [
    undefined, '', 'not a URL', 'javascript:alert(1)',
    'https://unrelated.example/base/TestBaseToken01',
    'https://feishu.cn.unrelated.example/base/TestBaseToken01',
    'https://team.feishu.cn:8443/base/TestBaseToken01',
    'http://team.feishu.cn/base/TestBaseToken01',
    'https://user@team.feishu.cn/base/TestBaseToken01',
    'https://team.feishu.cn/docx/TestBaseToken01',
  ]) {
    assert.equal(historyBaseLink(input), null);
  }
});
