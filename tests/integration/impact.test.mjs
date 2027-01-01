import { test } from 'node:test';
import assert from 'node:assert/strict';
import { impact } from '../../scripts/impact.mjs';
test('验证分级：未知改动不降级，文档不触发整套构建',()=>{
  assert.equal(impact(['README.md','docs/OPERATIONS.md']),'docs');
  assert.equal(impact(['README.md','tests/collector/pool-report.test.ts']),'evidence');
  assert.equal(impact(['tests/collector/pool-report.test.ts','server/local/model.ts']),'full');
  assert.equal(impact(['.github/workflows/verify.yml']),'full');assert.equal(impact([]),'full');
  assert.equal(impact(['mcp/stdio.mjs','README.md']),'full');
  assert.equal(impact(['shared/protocol-contract.ts']),'full');
});
test('样式只跑界面冒烟，宪法类文件须提供影响说明，跨层组合不会降级',()=>{
  assert.equal(impact(['client/src/tailwind-theme.css']),'style');
  assert.equal(impact(['docs/CONTRACT.md','AGENTS.md']),'contract');
  assert.equal(impact(['SECURITY.md','docs/ARCHITECTURE.md','README.md']),'contract');
  assert.equal(impact(['AGENTS.md','mcp/stdio.mjs']),'full');
  assert.equal(impact(['docs/CONTRACT.md','client/src/standalone.css']),'full');
  assert.equal(impact(['new/unknown.css']),'full');
});
