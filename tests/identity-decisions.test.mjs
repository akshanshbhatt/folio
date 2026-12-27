import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveContext} from '../src/series-context.mjs';
import {identityContext} from '../src/identity-decisions.mjs';
import {IdentityError} from '../src/identity-error.mjs';

const choice = (key,value,fields={}) => ({key,value,roles:['designer'],source:'PRIVATE',...fields});
const accent = (value,fields) => choice('theme.accent',value,fields);
const visuals = theme => ({version:3,outputs:{config:{theme}}});

function workshop() {
  const shot = {id:'axle',defaults:[]};
  const scene = {id:'opening',defaults:[],shots:[shot]};
  const series = {version:1,id:'workshop',roles:['designer'],defaults:[],seasons:{one:{defaults:[]}}};
  const episode = {id:'gears',season:'one',defaults:[],scenes:[scene]};
  return {series,episode,scene,shot};
}

test('02-C · equal restatements preserve the original locking scope for a later conflict', () => {
  const {series,episode,scene,shot} = workshop();
  series.defaults.push(accent('#445566',{locked:true}));
  scene.defaults.push(accent('#445566'));
  shot.defaults.push(accent('#112233'));
  assert.throws(()=>resolveContext(series,episode,'axle','designer'),
    /Locked decision theme\.accent from series conflicts with shot/);
});

test('02-B · project only typed designer choices and keep the story facts private', () => {
  const {series,episode,shot} = workshop();
  series.defaults.push(choice('look.id','drawing'),choice('label.face','face'),choice('label.ink','#01aBCd'),
    choice('callout.order',['left','above']), choice('camera.angle','PRIVATE'),
    choice('label.ink','PRIVATE',{roles:['writer']}));
  series.events = [{id:'turn',fact:'state',value:'PRIVATE',source:'PRIVATE',roles:['designer'],at:0}];
  shot.storyTime = 1;
  const {decisions,context} = identityContext(series,episode,'axle',null);
  assert.equal(context.facts[0].value,'PRIVATE');
  assert.deepEqual(Object.keys(decisions).sort(),['callout.order','label.face','label.ink','look.id']);
  assert.deepEqual(decisions['callout.order'].value,['left','above']);
  assert.doesNotMatch(JSON.stringify(decisions),/PRIVATE/);
});

test('02-B · a valid override cannot conceal a malformed earlier value', () => {
  for (const [key,invalid,valid] of [
    ['theme.accent',null,'#123456'], ['label.ink','#fff','#123456'],
    ['look.id','../PRIVATE','technical-drawing'], ['label.face',['face'],'face'],
    ['callout.order',[],['left']], ['callout.order',['left','left'],['right']],
    ['callout.order',['below'],['above']],
  ]) {
    const {series,episode,shot} = workshop();
    series.defaults.push(choice(key,invalid));
    shot.defaults.push(choice(key,valid));
    assert.throws(()=>identityContext(series,episode,'axle',null),
      error=>error instanceof IdentityError && error.message.includes(key) && !error.message.includes('PRIVATE'));
  }
});

test('02-C · support the Studio palette at episode scope and preserve an unlocked shot override', () => {
  const {series,episode,shot} = workshop();
  const colors = {paper:'#334455',ink:'#123456',accent:'#abcdef',second:'#ABCDEF',muted:'#555555',line:'#112233'};
  shot.defaults.push(accent('#556677'));
  episode.defaults.push(accent('PRIVATE',{roles:['writer']}));
  const {decisions} = identityContext(series,episode,'axle',visuals(colors));
  assert.equal(Object.keys(decisions).length,6);
  for (const [name,value] of Object.entries(colors)) {
    const winner = decisions['theme.'+name];
    const imported = name === 'accent' ? winner.history[0] : winner;
    assert.equal(imported.scope,'episode');
    assert.equal(imported.visualsRevision,3);
    assert.equal(imported.value,value);
  }
  assert.equal(decisions['theme.accent'].value,'#556677');
  assert.equal(decisions['theme.accent'].scope,'shot');
  for (const theme of [null, [], {other:'PRIVATE'}, {paper:'PRIVATE'}]) {
    assert.throws(()=>identityContext(series,episode,'axle',visuals(theme)),
      error=>error instanceof IdentityError && !error.message.includes('PRIVATE'));
  }
});

test('02-C · equal Visual ideas and episode choices keep both sources and the lock without mutation', () => {
  const {series,episode,shot} = workshop();
  episode.defaults.push(accent('#123456',{locked:true,revision:'/PRIVATE/guide'}));
  const current = visuals({accent:'#123456'});
  const before = structuredClone({series,episode,current});
  const {decisions} = identityContext(series,episode,'axle',current);
  const selected = decisions['theme.accent'];
  assert.equal(selected.scope,'episode');
  assert.equal(selected.scopeId,'gears');
  assert.equal(selected.visualsRevision,3);
  assert.equal(selected.episodeDefault,true);
  assert.match(selected.revisionDigest,/^[a-f0-9]{64}$/);
  assert.equal(selected.locked,true);
  assert.deepEqual(selected.history,[]);
  assert.doesNotMatch(JSON.stringify(decisions),/PRIVATE/);
  assert.deepEqual({series,episode,current},before);
  shot.defaults.push(accent('#654321'));
  assert.throws(()=>identityContext(series,episode,'axle',current),/theme\.accent.*episode.*shot/);
});

test('02-C · conflict messages name logical sources, including original lock owners', () => {
  const {series,episode} = workshop();
  const current = visuals({accent:'#123456'});
  series.defaults.push(accent('#654321',{locked:true}));
  series.seasons.one.defaults.push(accent('#654321'));
  const inspect = ()=>identityContext(series,episode,'axle',current);
  assert.throws(inspect,error=>error instanceof IdentityError && /theme\.accent.*series.*Visual ideas/.test(error.message)
    && !/PRIVATE|#/.test(error.message));
  series.defaults = [];
  episode.defaults.push(accent('#654321'));
  assert.throws(inspect,/theme\.accent.*episode.*Visual ideas/);
  episode.defaults = [accent('#123456'),accent('#123456')];
  assert.throws(inspect,error=>error instanceof IdentityError && /episode/.test(error.message)
    && /theme\.accent/.test(error.message) && !/PRIVATE|#/.test(error.message));
});
