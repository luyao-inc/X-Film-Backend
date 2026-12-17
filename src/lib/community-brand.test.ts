import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  rewriteBrandText,
  rewriteHostedSkillFields,
  rewriteTutorialDoc,
  rewriteTutorialMarkdown,
} from './community-brand.ts';

test('rewriteHostedSkillFields maps legacy via/repo to xfilm for Discover', () => {
  assert.deepEqual(
    rewriteHostedSkillFields({ via: 'openfilm', repo: 'https://openfilm.dev/@xfilm', name: 'beat-cut' }, 'xfilm'),
    { via: 'xfilm', repo: 'https://xfilm.dev/@xfilm', name: 'beat-cut' },
  );
  assert.deepEqual(
    rewriteHostedSkillFields({ via: 'filmgo', name: 'beat-cut', owner: 'xfilm' }),
    { via: 'xfilm', repo: 'https://xfilm.dev/@xfilm', name: 'beat-cut', owner: 'xfilm' },
  );
  assert.deepEqual(
    rewriteHostedSkillFields({ via: 'openfilm', name: 'one-prompt', title: 'One Prompt' }, 'xfilm'),
    { via: 'xfilm', repo: 'https://xfilm.dev/@xfilm', name: 'one-prompt', title: 'One Prompt' },
  );
  assert.deepEqual(
    rewriteHostedSkillFields({ repo: 'https://github.com/a/b', name: 'x', path: 'skills/x' }, 'xfilm'),
    { repo: 'https://github.com/a/b', name: 'x', path: 'skills/x' },
  );
});

test('rewriteBrandText maps OpenFilm / openfilm / openflim / FilmGo to xfilm without touching openfilm.dev', () => {
  assert.equal(rewriteBrandText('OpenFilm intro'), 'xfilm intro');
  assert.equal(rewriteBrandText('openflim AI动画《浆果》'), 'xfilm AI动画《浆果》');
  assert.equal(rewriteBrandText('try openfilm today'), 'try xfilm today');
  assert.equal(rewriteBrandText('FilmGo studio'), 'xfilm studio');
  assert.equal(rewriteBrandText('try filmgo today'), 'try xfilm today');
  assert.equal(rewriteBrandText('https://openfilm.dev/films/a'), 'https://openfilm.dev/films/a');
});

test('rewriteTutorialDoc keeps BlockNote tableContent rows (does not wipe them to [])', () => {
  const text = (t: string) => ({ type: 'text', text: t, styles: {} });
  const doc = {
    v: 1,
    blocks: [
      {
        type: 'table',
        props: { textColor: 'default' },
        content: {
          type: 'tableContent',
          rows: [
            { cells: [[text('OpenFilm')], [text('Cost')]] },
            { cells: [[text('A')], [text('1')]] },
          ],
        },
        children: [],
      },
      {
        type: 'paragraph',
        content: [
          text('See '),
          { type: 'link', href: 'https://github.com/openfilm/openfilm', content: [text('GitHub')] },
          text(' and OpenFilm.'),
        ],
        children: [],
      },
    ],
  };
  const out = rewriteTutorialDoc(doc) as typeof doc;
  const table = out.blocks[0]!;
  assert.equal(table.type, 'table');
  assert.ok(table.content && !Array.isArray(table.content));
  assert.equal((table.content as { type: string }).type, 'tableContent');
  assert.equal((table.content as { rows: unknown[] }).rows.length, 2);
  const cell0 = (table.content as { rows: Array<{ cells: Array<Array<{ text?: string }>> }> }).rows[0]!.cells[0]![0]!;
  assert.equal(cell0.text, 'xfilm');
  const para = out.blocks[1]!;
  assert.ok(Array.isArray(para.content));
  assert.ok(!(para.content as Array<{ type?: string; href?: string }>).some((n) => n.type === 'link' && /github\.com/i.test(n.href ?? '')));
  assert.match(JSON.stringify(para.content), /xfilm/);
});

test('openfilm.dev community jumps (社区页面) are dropped from markdown and blocks', () => {
  const md = '点“安装”就行（[社区页面](https://openfilm.dev/community/openfilm/video-remake/)）。装上以后';
  const rewritten = rewriteTutorialMarkdown(md);
  assert.equal(rewritten.includes('openfilm.dev'), false);
  assert.equal(rewritten.includes('社区页面'), false);
  assert.equal(rewritten, '点“安装”就行。装上以后');

  const text = (t: string) => ({ type: 'text', text: t, styles: {} });
  const doc = rewriteTutorialDoc({
    v: 1,
    blocks: [{
      type: 'paragraph',
      content: [
        text('点“安装”就行（'),
        { type: 'link', href: 'https://openfilm.dev/community/openfilm/video-remake/', content: [text('社区页面')] },
        text('）。装上以后'),
      ],
      children: [],
    }],
  }) as { blocks: Array<{ content: Array<{ type?: string; text?: string; href?: string }> }> };
  const content = doc.blocks[0]!.content;
  assert.ok(!content.some((n) => n.type === 'link'));
  assert.equal(JSON.stringify(content).includes('openfilm.dev'), false);
  assert.equal(JSON.stringify(content).includes('社区页面'), false);
  assert.equal(content.map((n) => n.text ?? '').join(''), '点“安装”就行。装上以后');
});
