import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { messagesFor } from '@/i18n/messages';
import { DEMO_TEXTS } from './texts';

const src = path.resolve(import.meta.dirname, '../../../../../../..');

/** What a file really loads: imports of types alone are gone after compiling. */
function loads(file: string): string[] {
  const out: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) {
      const { importClause: clause, moduleSpecifier } = node;
      const names = clause?.namedBindings;
      const onlyTypes =
        clause?.isTypeOnly ||
        (!clause?.name &&
          names &&
          ts.isNamedImports(names) &&
          names.elements.length > 0 &&
          names.elements.every((e) => e.isTypeOnly));
      if (!onlyTypes) out.push((moduleSpecifier as ts.StringLiteral).text);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && !node.isTypeOnly) {
      out.push((node.moduleSpecifier as ts.StringLiteral).text);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [arg] = node.arguments;
      if (arg && ts.isStringLiteral(arg)) out.push(arg.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true));
  return out;
}

function graph(entry: string) {
  const files = new Set([entry]);
  const packages = new Set<string>();
  for (const file of files)
    for (const name of loads(file)) {
      const base = name.startsWith('@/')
        ? path.join(src, name.slice(2))
        : name.startsWith('.')
          ? path.resolve(path.dirname(file), name)
          : null;
      if (!base) {
        packages.add(name);
        continue;
      }
      const found = ['', '.tsx', '.ts', '/index.tsx', '/index.ts']
        .map((e) => base + e)
        .find((f) => path.extname(f) && existsSync(f));
      if (!found)
        throw new Error(`${path.relative(src, file)} imports ${name}, which is not there`);
      if (/\.tsx?$/.test(found)) files.add(found);
    }
  return { files: [...files].map((f) => path.relative(src, f)), packages: [...packages] };
}

/** Beginnings of the message keys that a file writes down ("canvas.bar.undo", `errors.${code}`). */
function namespaces(file: string, known: readonly string[]): string[] {
  const out: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node)) {
      const [first, rest] = node.text.split('.', 2);
      if (rest !== undefined && known.includes(first!)) out.push(first!);
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true));
  return out;
}

describe('what the studio without an account loads', () => {
  const { files, packages } = graph(path.join(import.meta.dirname, 'DemoStudio.tsx'));

  it('is the whole studio', () => {
    expect(files.length).toBeGreaterThan(60);
    expect(files.some((f) => f.endsWith('studio/canvas/Canvas.tsx'))).toBe(true);
    expect(files).toContain('site-renderer/scene/engine.ts');
  });

  it('has nothing of the server, and no way to talk to it', () => {
    // The prices and limits of the plans are plain values
    expect(files.filter((f) => f.startsWith('server/') && f !== 'server/billing/plans.ts')).toEqual(
      [],
    );
    expect(files.filter((f) => f.endsWith('server-backend.ts'))).toEqual([]);
    expect(packages.filter((p) => /^node:|^(pg|sharp|drizzle-orm|nodemailer)\b/.test(p))).toEqual(
      [],
    );
  });

  it('shows no other texts than those that a page around it is told to load', () => {
    const known = Object.keys(messagesFor('ja'));
    const used = files
      .filter((f) => !f.startsWith('i18n/messages/'))
      .flatMap((f) => namespaces(path.join(src, f), known));
    expect([...new Set(used)].sort()).toEqual([...DEMO_TEXTS].sort());
  });
});
