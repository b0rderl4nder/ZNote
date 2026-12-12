import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkBreaks from 'remark-breaks';
import { linkWikiReferences, noteOutline } from '../src/note-headings.js';

test('outline follows rendered headings across heading syntax, wiki links, and code blocks', () => {
  const content = [
    '# **观测笔记**',
    '',
    '先阅读 [[天体]]。',
    '',
    '记录方法',
    '---',
    '',
    '> ### 引用标题',
    '',
    '````text',
    '## 只是代码',
    '````',
    '',
    '## 重名',
    '',
    '## 重名',
    '',
    '## [[关联资料]]',
    '',
    '[^footnote]: 备注',
    '    ### 脚注内部标题',
  ].join('\r\n');
  const outline = noteOutline(content, '观测笔记');
  assert.equal(outline.duplicateTitleOffset, 0);
  assert.deepEqual(outline.headings.map(({ level, text }) => [level, text]), [
    [2, '记录方法'], [3, '引用标题'], [2, '重名'], [2, '重名'], [2, '关联资料'],
  ]);
  assert.equal(new Set(outline.headings.map(({ id }) => id)).size, 5);

  const renderedOffsets = [];
  const heading = ({ node, children }) => {
    renderedOffsets.push(node.position?.start.offset);
    return createElement(node.tagName, null, children);
  };
  renderToStaticMarkup(createElement(ReactMarkdown, {
    remarkPlugins: [remarkGfm, remarkBreaks],
    components: { h1: heading, h2: heading, h3: heading },
  }, linkWikiReferences(content)));
  assert.deepEqual(renderedOffsets, [0, ...outline.headings.map(({ offset }) => offset)]);
});

test('only removes a leading matching title with no media or links', () => {
  assert.equal(noteOutline('标题\n====\n\n正文', '标题').duplicateTitleOffset, 0);
  assert.equal(noteOutline('开头\n\n# 标题', '标题').duplicateTitleOffset, null);
  assert.equal(noteOutline('## 标题', '标题').duplicateTitleOffset, null);
  assert.equal(noteOutline('# 标题 ![](/media/photo)', '标题').duplicateTitleOffset, null);
  assert.equal(noteOutline('# [标题](https://example.com)', '标题').duplicateTitleOffset, null);
});
