import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, realpathSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ROOT} from '../src/common.mjs';
import {createStudioDemo} from '../src/studio-demo.mjs';
import {startStudioServer} from '../src/studio-server.mjs';
import {getStudio, revision} from '../src/studio.mjs';
import {launchLocalBrowser} from '../src/webplate.mjs';

function workspace(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'folio-studio-management-')));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const root = join(dir, 'Film studies');
  const command = (action, ...args) => spawnSync(process.execPath,
    [join(ROOT, 'src/cli.mjs'), 'studio', action, root, ...args], {cwd:dir, encoding:'utf8'});
  function cli(...args) {
    const {status, stdout, stderr} = command(...args);
    assert.equal(status, 0, stderr);
    return JSON.parse(stdout);
  }
  return {root, command, cli};
}

test('Studio CLI updates only supplied settings and allows clearing optional values', t => {
  const {cli} = workspace(t);
  const {project} = cli('init', '--title', 'Studies', '--voice', 'Recorded');
  const video = cli('add', 'film', '--title', 'Study 1', '--format', 'hd');
  const other = cli('add', 'other', '--title', 'Study 2', '--format', 'short');
  const defaults = cli('edit-project', '--base', '1', '--brief', 'Follow the light.',
    '--compute', 'One job', '--agent', 'Editor');
  assert.deepEqual(defaults, {...project, revision:2, brief:'Follow the light.', compute:'One job', agent:'Editor'});
  const custom = cli('edit-video', 'film', '--base', '1', '--format', 'custom', '--width', '2048', '--height', '858',
    '--finish', '2028-02-29', '--release', '2028-03-01', '--agent', 'Artist', '--voice', 'Narrator');
  assert.deepEqual(custom, {...video, revision:2, format:'custom', width:2048, height:858,
    finish:'2028-02-29', release:'2028-03-01', agent:'Artist', voice:'Narrator'});
  assert.equal(cli('context', 'film', '--target', 'script').assignment.agent, 'Artist');
  const wider = cli('edit-video', 'film', '--base', '2', '--width', '2160', '--json');
  assert.deepEqual(wider, {...custom, revision:3, width:2160});
  const cleared = cli('edit-video', 'film', '--base', '3', '--finish', '', '--release', '', '--agent', '', '--voice', '');
  assert.deepEqual(cleared, {...wider, revision:4, finish:'', release:'', agent:'', voice:''});
  assert.equal(cli('context', 'film', '--target', 'script').assignment.agent, 'Editor');
  const unset = cli('edit-video', 'film', '--base', '4', '--format', 'unset');
  assert.deepEqual(unset, {...cleared, revision:5, format:'unset', width:null, height:null});
  const blank = cli('edit-project', '--base', '2', '--brief', '', '--compute', '', '--voice', '');
  assert.deepEqual(blank, {...defaults, revision:3, brief:'', compute:'', voice:''});
  const snapshot = cli('list');
  assert.deepEqual(snapshot.project, blank);
  assert.deepEqual(snapshot.videos, [unset, other]);
});

test('Studio rejects stale, empty and invalid edits without partially changing either record', t => {
  const {root, cli, command} = workspace(t);
  cli('init', '--title', 'Studies');
  cli('add', 'film', '--title', 'Study');
  cli('rename', '--base', '1', '--title', 'Experiments');
  cli('rename', 'film', '--base', '1', '--title', 'Experiment');
  const before = getStudio(root);
  const reject = (args, expected = /./) => {
    const {status, stdout, stderr} = command(...args, '--json');
    assert.equal(status, 1, args.join(' '));
    assert.equal(stdout, '');
    const {error, code} = JSON.parse(stderr);
    assert.match(error, expected, args.join(' '));
    assert.ok(code);
    assert.deepEqual(getStudio(root), before, args.join(' '));
    return code;
  };
  assert.equal(reject(['edit-project', '--base', '1', '--brief', 'Late']), 409);
  assert.equal(reject(['edit-video', 'film', '--base', '1', '--agent', 'Late']), 409);
  assert.equal(reject(['rename', 'film', '--base', '1', '--title', 'Late']), 409);
  reject(['rename', '--title', 'Missing base'], /base/);
  reject(['rename', '--base', '2', '--title', '   '], /name|title/);
  reject(['rename', 'film', '--base', '2', '--title', 'New', '--agent', 'Editor'], /agent/);
  reject(['edit-project', '--base', '2'], /setting/);
  reject(['edit-project', '--base', '2', '--title', 'New', '--format', 'hd'], /format/);
  reject(['edit-project', '--base', '2', '--title', 'New', '--title', 'Again'], /duplicate/i);
  reject(['edit-video', 'film', '--base', '2.5', '--title', 'New'], /base/);
  reject(['edit-video', 'film', '--base', '2'], /setting/);
  for (const invalid of [
    ['--brief', 'Project only'], ['--missing', 'x'], ['--format', 'cinema'],
    ['--format', 'hd', '--width', '1280'], ['--format', 'custom', '--width', '1280'],
    ['--format', 'custom', '--width', '0', '--height', '720'],
    ['--format', 'custom', '--width', '100.5', '--height', '720'],
    ['--format', 'custom', '--width', '1280', '--height', '16385'],
    ['--finish', '2027-02-29'], ['--finish', '2028-01-01', '--release', '2028-02-30'],
  ]) reject(['edit-video', 'film', '--base', '2', '--title', 'New', ...invalid]);
});

test('Studio and CLI share settings, detect competing saves and keep the same sketch and cut after renames', async t => {
  let browser;
  try {
    browser = await launchLocalBrowser();
  } catch (err) {
    if (!process.env.FOLIO_BROWSER && !process.env.FOLIOFILM_BROWSER && /Executable doesn't exist/i.test(err.message)) {
      return t.skip('No local browser installed');
    }
    throw err;
  }
  t.after(() => browser.close());
  const {root, cli} = workspace(t);
  const {video:id, version} = await createStudioDemo(root);
  const sketch = revision(root, id, 'visuals', 1);
  cli('restore', id, '--target', 'visuals', '--base', '1', '--from', '1');
  const original = cli('context', id);
  assert.equal(original.items.visuals.current.version, 2);
  assert.ok(sketch.outputs.board.strokes.length);
  assert.equal(original.review.active, version);
  const {url, server} = await startStudioServer(root, 0);
  t.after(() => new Promise(resolve => server.close(resolve)));
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  const button = name => page.getByRole('button', {name, exact:true}).click();
  const heading = name => page.getByRole('heading', {name, exact:true}).waitFor();
  const field = name => page.locator('dialog [name="' + name + '"]');

  const project = cli('rename', '--base', '1', '--title', 'Motion & mechanics');
  const video = cli('rename', id, '--base', '1', '--title', 'The wheel <study>');
  assert.deepEqual(project, {...original.project, revision:2, title:'Motion & mechanics'});
  assert.deepEqual(video, {...original.video, revision:2, title:'The wheel <study>'});
  await page.goto(url);
  await heading(project.title);
  await button('Project settings');
  assert.equal(await field('title').inputValue(), project.title);
  await field('title').fill('Motion studies');
  await field('brief').fill('Watch the axle.');
  await button('Save project');
  await heading('Motion studies');
  const changed = {...project, title:'Motion studies', brief:'Watch the axle.', revision:3};
  assert.deepEqual(cli('list').project, changed);

  await page.getByRole('link', {name:video.title}).click();
  await button('Video settings');
  await field('title').fill('Unsaved local draft');
  const latest = cli('edit-video', id, '--base', '2', '--finish', '2028-02-29', '--voice', 'Recorded');
  await Promise.all([page.waitForResponse(r => r.request().method() === 'POST' && r.status() === 409),
    button('Save settings')]);
  await page.getByText(/another edit was saved/i).waitFor();
  assert.equal(await field('title').inputValue(), 'Unsaved local draft');
  assert.deepEqual(cli('context', id).video, latest);

  await page.reload();
  await heading(video.title);
  await button('Video settings');
  assert.equal(await field('finish').inputValue(), '2028-02-29');
  assert.equal(await field('voice').inputValue(), 'Recorded');
  await field('title').fill('Wheel and axle');
  await field('release').fill('2028-03-01');
  await button('Save settings');
  await heading('Wheel and axle');
  const saved = cli('context', id);
  assert.deepEqual(saved.project, changed);
  assert.deepEqual(saved.video, {...latest, revision:4, title:'Wheel and axle', release:'2028-03-01'});
  assert.equal(saved.directory, original.directory);
  assert.deepEqual(saved.items, original.items);
  assert.deepEqual(revision(root, id, 'visuals', 1), sketch);
  assert.deepEqual(saved.review.versions, original.review.versions);
  assert.equal(saved.review.active, version);
});
