// The two starters have different visual jobs. None of these values is injected into an existing scene.
export const instrumentPalette = {
  surface:'#f5f5f4', ink:'#202123', annotation:'#44464b', rule:'#65676d',
  graphite:'#343639', graphiteLight:'#57595d', graphiteShadow:'#212224', recess:'#101113',
  steel:'#9a9ca0', steelDark:'#62656b', steelLight:'#caccce', reflection:'#f7f7f6',
  engraving:'#999ba0', index:'#fdfdfc'
};

export const atlasPalette = {
  water:'#bbd7eb', land:'#fafaf7', coast:'#748d9e', ink:'#19232d', accent:'#143fad',
  areaLabel:'#525c63', seaLabel:'#3c627a', note:'#303c48', grid:'#496a832e'
};

export const engravingPalette = {
  water:'#e4e8df', land:'#f6ecca', coast:'#424f4c', ink:'#243733', accent:'#b94d29',
  areaLabel:'#243733', seaLabel:'#243733', note:'#243733', grid:'#53686235',
  halo:'#f2eddd', waterInk:'#72838180', landInk:'#9989576b', pin:'#ea784d'
};

// Use the existing Folio channel theme for editorial roles. Physical materials and water
// retain their subject-specific colors unless the creator supplies those roles explicitly.
const channelRoles = {
  motion:{paper:'surface',ink:'ink',muted:'annotation',line:'rule',accent:'index'},
  map:{paper:'land',ink:'ink',muted:'areaLabel',line:'coast',accent:'accent'}
};

export function starterPalette(kind, style, brand, overrides = {}) {
  let defaults=instrumentPalette;
  if(kind==='map') defaults=style==='engraved'?engravingPalette:atlasPalette;
  const palette={...defaults};
  if(brand!==undefined) {
    if(!brand?.theme || typeof brand.theme!=='object' || Array.isArray(brand.theme))
      throw Error('Expected a Folio brand.json with a theme object');
    for(const [name,role] of Object.entries(channelRoles[kind]))
      if(Object.hasOwn(brand.theme,name))palette[role]=brand.theme[name];
  }
  if(!overrides || typeof overrides!=='object' || Array.isArray(overrides))
    throw Error('--palette expects a JSON object of named paint roles');
  for(const [role,paint] of Object.entries(overrides)) {
    if(!Object.hasOwn(defaults,role))throw Error('Unknown '+kind+' palette role '+role+'. Choose '+Object.keys(defaults).join(', '));
    palette[role]=paint;
  }
  for(const [role,value] of Object.entries(palette)) {
    if(typeof value!=='string'||!(value==='transparent'||/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)))
      throw Error('Invalid paint for '+role+'; use a hex color or transparent');
  }
  return palette;
}
