// @vitest-environment node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import ts from 'typescript';
import { expect, it } from 'vitest';

/**
 * Another company can run this code (docs/instance-brand.md). A visible text
 * with the product name must go through brandText()/brandName(). This test
 * fails when a new JSX text or attribute writes the name directly.
 */
const ALLOWED = [/^components\/landing\//, /^app\/page\.tsx$/];

it('no screen writes the product name directly', () => {
  const files = execFileSync('git', ['ls-files', 'app', 'components'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\n')
    .filter((f) => f.endsWith('.tsx') && !/__tests__|\.test\./.test(f) && !ALLOWED.some((r) => r.test(f)) && fs.existsSync(f));
  const found: string[] = [];
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    if (!source.includes('SynerLink')) continue;
    const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const visit = (node: ts.Node) => {
      const direct = ts.isJsxText(node) || (ts.isStringLiteral(node) && ts.isJsxAttribute(node.parent));
      if (direct && /\bSynerLink\b/.test(node.getText())) {
        found.push(`${file}:${tree.getLineAndCharacterOfPosition(node.getStart()).line + 1}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(tree);
  }
  expect(found).toEqual([]);
}, 60_000);
