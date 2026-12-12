import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';

const parser = unified().use(remarkParse).use(remarkGfm);
const titleParts = new Set(['text', 'emphasis', 'strong', 'inlineCode', 'break']);

export function linkWikiReferences(content) {
  return content.replace(/\[\[([^\]\n]+)\]\]/g,
    (_, title) => `[${title}](#wiki/${encodeURIComponent(title)})`);
}

function headingText(node) {
  if (node.type === 'break') return ' ';
  if (node.type === 'image' || node.type === 'imageReference') return node.alt || '';
  return node.children ? node.children.map(headingText).join('') : node.value || '';
}

function normalizeTitle(value) {
  return value.normalize('NFC').replace(/\s+/g, ' ').trim();
}

function isTitleText(node) {
  return titleParts.has(node.type) && (!node.children || node.children.every(isTitleText));
}

export function noteOutline(content, title) {
  const tree = parser.parse(linkWikiReferences(content));
  const firstBlock = tree.children.find(node => node.type !== 'definition' && node.type !== 'footnoteDefinition');
  const titleText = normalizeTitle(title || '');
  // Keep headings that contain links, images, or footnotes even when their text matches.
  const duplicateTitleOffset = titleText && firstBlock?.type === 'heading' && firstBlock.depth === 1 &&
    firstBlock.children.every(isTitleText) && normalizeTitle(headingText(firstBlock)) === titleText
      ? firstBlock.position.start.offset
      : null;
  const headings = [];

  function walk(node) {
    // Footnote definitions are rendered separately by the Markdown renderer.
    if (node.type === 'footnoteDefinition') return;
    if (node.type === 'heading') {
      const offset = node.position.start.offset;
      const text = normalizeTitle(headingText(node));
      if (text && offset !== duplicateTitleOffset) {
        headings.push({ id: `note-heading-${offset}`, text, level: node.depth, offset });
      }
      return;
    }
    node.children?.forEach(walk);
  }

  walk(tree);
  return { headings, duplicateTitleOffset };
}
