import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importDevDependency } from './import-dev-dependency.js';

const { parse } = await importDevDependency('acorn', 'check-doc-sidebar');

const docsDir = fileURLToPath(new URL('../docs/', import.meta.url));
const contentDir = path.join(docsDir, 'src/content/docs');

// List deliberately unlisted pages by slug, with a reason for each exception.
const unlisted = {
};

function property(object, name) {
  if (object?.type !== 'ObjectExpression') return undefined;
  return object.properties.find((item) => item.type === 'Property'
        && !item.computed && (item.key.name ?? item.key.value) === name)?.value;
}

function collectSlugs(items, slugs = new Set()) {
  if (items?.type !== 'ArrayExpression') {
    throw new Error('Expected an explicit sidebar items array in docs/astro.config.mjs');
  }
  for (const item of items.elements) {
    if (item?.type !== 'ObjectExpression') throw new Error('Expected an explicit sidebar item');
    const children = property(item, 'items');
    const slug = property(item, 'slug');
    if (children) {
      collectSlugs(children, slugs);
    } else if (slug?.type === 'Literal' && typeof slug.value === 'string') {
      slugs.add(slug.value);
    } else if (!property(item, 'link')) {
      throw new Error('Expected an explicit sidebar slug or link in docs/astro.config.mjs');
    }
  }
  return slugs;
}

function markdownSlugs(directory, prefix = '') {
  return fs.readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const relative = prefix + entry.name;
      if (entry.isDirectory()) {
        return markdownSlugs(path.join(directory, entry.name), relative + '/');
      }
      return entry.isFile() && /\.mdx?$/.test(entry.name)
        ? [relative.replace(/\.mdx?$/, '').replace(/(^|\/)index$/, '')]
        : [];
    });
}

const source = fs.readFileSync(path.join(docsDir, 'astro.config.mjs'), 'utf8');
const ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
const config = ast.body.find((statement) => statement.type === 'ExportDefaultDeclaration')?.declaration;
const integrations = property(config?.arguments?.[0], 'integrations');
const starlight = integrations?.elements?.find((item) => item?.type === 'CallExpression'
    && item.callee?.name === 'starlight');
const listed = collectSlugs(property(starlight?.arguments?.[0], 'sidebar'));
const pages = markdownSlugs(contentDir).sort();
const missing = pages.filter((slug) => !listed.has(slug) && !Object.hasOwn(unlisted, slug));

if (missing.length > 0) {
  console.error('Documentation pages missing from docs/astro.config.mjs sidebar:');
  for (const slug of missing) console.error(`  ${slug || '/'}`);
  process.exitCode = 1;
} else {
  console.log(`Docs sidebar covers all ${pages.length} pages (including intentional exceptions).`);
}
