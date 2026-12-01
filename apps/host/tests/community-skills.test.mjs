/** Community skills: the checked list, the GitHub download, and what is written where. No network: fetch is replaced. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { COMMUNITY_SKILLS, COMMUNITY_PLUGINS, communityInstallPlan, communitySkillName, findSkillFolders, installCommunitySkill, searchSkillRepos, writeCommunitySkill } from '../server/community.mjs';

const bytes = text => new TextEncoder().encode(text).buffer;
const response = (data, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => data,
  arrayBuffer: async () => bytes(typeof data === 'string' ? data : JSON.stringify(data)),
});

/** A repository with two skills, one of them two levels down, as GitHub answers. */
function fakeGitHub({ repo = 'someone/skills', branch = 'main', tree = [], files = {}, search } = {}) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.includes('/search/repositories')) return response(search ?? { items: [] });
    if (url.endsWith(`/repos/${repo}`)) return response({ default_branch: branch });
    if (url.includes('/git/trees/')) return response({ tree });
    if (url.includes('raw.githubusercontent.com')) {
      const path = decodeURIComponent(new URL(url).pathname.split(`/${repo}/${branch}/`)[1] ?? '');
      return files[path] === undefined ? response({}, 404) : response(files[path]);
    }
    return response({}, 404);
  };
  return { fetchImpl, calls };
}

const tree = [
  { path: 'skills/pdf/SKILL.md', type: 'blob' },
  { path: 'skills/pdf/reference/forms.md', type: 'blob' },
  { path: 'skills/pdf/scripts/fill.py', type: 'blob' },
  { path: 'skills/docx/SKILL.md', type: 'blob' },
  { path: 'README.md', type: 'blob' },
];

test('the checked list is the anthropics collection, and every plugin is made of skills in it', () => {
  const ids = [...COMMUNITY_SKILLS, ...COMMUNITY_PLUGINS].map(entry => entry.id);
  assert.equal(new Set(ids).size, ids.length, 'no entry appears twice');
  for (const skill of COMMUNITY_SKILLS) {
    assert.match(skill.path, /^skills\/[a-z0-9-]+$/, skill.id);
    assert.equal(skill.path.split('/').at(-1), skill.id, `${skill.id} lives in its own folder`);
    assert.ok(skill.name.length > 1 && skill.summary.length > 20, `${skill.id} says what it is`);
  }
  // A plugin installs the same folders upstream does: the document set is also listed one by one, the example set is not.
  const known = new Set(COMMUNITY_SKILLS.map(skill => skill.path));
  for (const plugin of COMMUNITY_PLUGINS) for (const path of plugin.paths) assert.match(path, /^skills\/[a-z0-9-]+$/, `${plugin.id} installs a skills/ folder`);
  for (const plugin of COMMUNITY_PLUGINS) assert.equal(new Set(plugin.paths).size, plugin.paths.length, `${plugin.id} installs each folder once`);
  assert.deepEqual(COMMUNITY_PLUGINS.find(p => p.id === 'document-skills').paths.filter(path => !known.has(path)), [], 'the document plugin is the four document skills');
  assert.deepEqual(communityInstallPlan('pdf'), { repo: 'anthropics/skills', paths: ['skills/pdf'], name: 'PDF' });
  assert.equal(communityInstallPlan('nope'), null);
  assert.equal(communitySkillName('skills/pdf'), 'pdf');
});

test('a download writes that one folder, keeps its files, and leaves the rest of the repository alone', async () => {
  const destination = mkdtempSync(join(tmpdir(), 'nostroma-community-'));
  try {
    const { fetchImpl } = fakeGitHub({ tree, files: { 'skills/pdf/SKILL.md': '---\nname: pdf\n---\nRead PDFs.', 'skills/pdf/reference/forms.md': 'form fields', 'skills/pdf/scripts/fill.py': 'print(1)' } });
    const result = await installCommunitySkill({ repo: 'someone/skills', path: 'skills/pdf', destination, fetchImpl });
    assert.equal(result.installed, 'pdf');
    assert.equal(result.files, 3);
    assert.equal(readFileSync(join(destination, 'pdf', 'SKILL.md'), 'utf8'), '---\nname: pdf\n---\nRead PDFs.');
    assert.equal(readFileSync(join(destination, 'pdf', 'reference', 'forms.md'), 'utf8'), 'form fields');
    assert.equal(existsSync(join(destination, 'docx')), false, 'the other folder was not written');
    assert.equal(existsSync(join(destination, 'README.md')), false, 'the repository root was not copied');
  } finally {
    rmSync(destination, { recursive: true, force: true });
  }
});

test('a folder without a SKILL.md, a name with .. in it, and a second install of the same name are refused', async () => {
  const destination = mkdtempSync(join(tmpdir(), 'nostroma-community-'));
  try {
    const noSkill = fakeGitHub({ tree: [{ path: 'skills/pdf/reference/forms.md', type: 'blob' }] });
    await assert.rejects(installCommunitySkill({ repo: 'someone/skills', path: 'skills/pdf', destination, fetchImpl: noSkill.fetchImpl }), /no SKILL\.md/);
    const good = fakeGitHub({ tree: [{ path: 'skills/pdf/SKILL.md', type: 'blob' }], files: { 'skills/pdf/SKILL.md': 'ok' } });
    await assert.rejects(installCommunitySkill({ repo: 'someone/skills', path: 'skills/../../etc', destination, fetchImpl: good.fetchImpl }), /cannot be used/);
    await assert.rejects(installCommunitySkill({ repo: 'not a repo', path: 'skills/pdf', destination, fetchImpl: good.fetchImpl }), /owner\/name/);
    await installCommunitySkill({ repo: 'someone/skills', path: 'skills/pdf', destination, fetchImpl: good.fetchImpl });
    await assert.rejects(installCommunitySkill({ repo: 'someone/skills', path: 'skills/pdf', destination, fetchImpl: good.fetchImpl }), /already in the skills folder/);
  } finally {
    rmSync(destination, { recursive: true, force: true });
  }
});

test('a name taken from a file path is the last folder, and a file that would leave the folder is refused', () => {
  assert.equal(communitySkillName('skills/pdf'), 'pdf');
  assert.throws(() => communitySkillName('skills/..'), /cannot be used/);
  assert.throws(() => writeCommunitySkill({ files: [{ path: '../escape.md', data: Buffer.from('x') }], destination: tmpdir(), folder: 'pdf' }), /written safely/);
  assert.throws(() => writeCommunitySkill({ files: [], destination: tmpdir(), folder: '..' }), /as a skill name/);
});

test('the repository search finds folders with a SKILL.md at most three levels down', async () => {
  const deeper = [...tree, { path: 'plugins/a/b/c/SKILL.md', type: 'blob' }, { path: 'top/SKILL.md', type: 'blob' }];
  const { fetchImpl } = fakeGitHub({ tree: deeper });
  assert.deepEqual(await findSkillFolders({ repo: 'someone/skills', fetchImpl }), ['skills/docx', 'skills/pdf', 'top']);
});

test('the GitHub search asks for the skills topic, most starred first, and keeps usable answers only', async () => {
  const { fetchImpl, calls } = fakeGitHub({ search: { items: [
    { full_name: 'acme/skills', name: 'skills', description: 'Nice skills', stargazers_count: 12, html_url: 'https://github.com/acme/skills' },
    { full_name: 'not a repo', name: 'x', description: '', stargazers_count: 0, html_url: '' },
  ] } });
  const repos = await searchSkillRepos({ query: 'pdf skills', fetchImpl });
  assert.deepEqual(repos, [{ repo: 'acme/skills', name: 'skills', summary: 'Nice skills', stars: 12, url: 'https://github.com/acme/skills' }]);
  assert.match(calls[0], /topic%3Aclaude-skills/, 'the search is limited to repositories that publish skills');
  assert.match(calls[0], /sort=stars/);
});
