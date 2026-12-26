// Only the local designer projection crosses the inspection boundary.
// The full context stays with the resolver for fact-dependent asset variants.
import {digest, safeId} from './common.mjs';
import {IdentityError} from './identity-error.mjs';
import {DecisionConflict, resolveContext} from './series-context.mjs';

const color = value => typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value);
const order = value => Array.isArray(value) && value.length > 0 && value.length === new Set(value).size &&
  value.every(position => ['right','left','above'].includes(position));
const keys = new Map([
  ['look.id',safeId], ['label.face',safeId], ['label.ink',color], ['callout.order',order],
  ...['paper','ink','accent','second','muted','line'].map(name => ['theme.' + name,color]),
]);

export function validIdentityValue(key,value) {
  return keys.get(key)?.(value) === true;
}

function importTheme(episode,visuals) {
  const theme = visuals?.outputs?.config?.theme;
  const imported = new Map();
  if (theme === undefined) return {episode,imported};
  if (!theme || typeof theme !== 'object' || Array.isArray(theme) ||
      !Number.isSafeInteger(visuals.version) || visuals.version < 1) {
    throw new IdentityError('Check the Visual ideas theme and revision.');
  }
  const defaults = episode.defaults === undefined ? [] : episode.defaults;
  if (!Array.isArray(defaults)) throw new IdentityError('Check the episode defaults.');
  const additions = [];
  for (const [name,value] of Object.entries(theme)) {
    const key = 'theme.' + name;
    if (!keys.has(key) || !color(value)) throw new IdentityError('Check the six Visual ideas theme colors.');
    const native = defaults.find(row => row?.key === key && Array.isArray(row.roles) && row.roles.includes('designer'));
    if (native && native.value !== value) {
      throw new IdentityError(key + ' differs between the episode and Visual ideas. Review both choices.',409);
    }
    if (!native) additions.push({key,value,roles:['designer'],source:'Visual ideas'});
    imported.set(key,{visualsRevision:visuals.version,...(native ? {episodeDefault:true} : {})});
  }
  return {episode:{...episode,defaults:[...defaults,...additions]},imported};
}

export function identityContext(series,episode,shotId,visuals) {
  const {episode:effective,imported} = importTheme(episode,visuals);
  let context;
  try {
    context = resolveContext(series,effective,shotId,'designer');
  } catch (error) {
    if (!(error instanceof DecisionConflict) || !keys.has(error.key)) throw error;
    const {key,scope,lockedBy} = error;
    if (!lockedBy) throw new IdentityError('Check duplicate ' + scope + ' defaults for ' + key + '.',409);
    const location = name => name === 'episode' && imported.has(key) ? 'episode (Visual ideas)' : name;
    throw new IdentityError(key + ' locked by ' + location(lockedBy) + ' conflicts with ' + location(scope) +
      '. Review both choices.',409);
  }

  const decisions = {};
  for (const [key,decision] of Object.entries(context.decisions)) {
    const valid = keys.get(key);
    if (!valid) continue;
    function project({scope,scopeId,value,locked,revision}) {
      if (!valid(value)) throw new IdentityError('Check ' + key + ' in the ' + scope + ' defaults.');
      return {scope,scopeId,value,locked,...(revision ? {revisionDigest:digest(revision)} : {}),
        ...(scope === 'episode' ? imported.get(key) : {})};
    }
    decisions[key] = {...project(decision),history:decision.history.map(project)};
  }
  return {context,decisions};
}
