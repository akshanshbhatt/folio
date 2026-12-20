import {icon} from './icons.js';

const key = tag => tag.trim().replace(/\s+/g, ' ').toLowerCase();
const split = value => value.split(',').map(tag => tag.trim()).filter(Boolean);

// Count videos, so repeating a tag on one film can't create a pattern.
function tagCounts(records) {
  const counts = new Map();
  for (const {tags} of records) {
    const seen = new Set();
    for (const tag of tags) {
      const id = key(tag);
      if (seen.has(id)) continue;
      seen.add(id);
      if (!counts.has(id)) counts.set(id, {id, tag, count:0});
      counts.get(id).count++;
    }
  }
  return [...counts.values()].sort((a,b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

export function createStandouts({home, esc, href, formats, dialog, modal, submit, save}) {
  const records = home.performance;
  const marked = () => home.videos.filter(v => records[v.id]?.standout);
  let format = '', filter = '';

  function controls(v) {
    const record = records[v.id];
    const active = !!record?.standout;
    const hasNote = record?.note || record?.tags?.length;
    const hint = active ? 'Remove from Standouts and keep notes' : 'Mark as performing better than usual';
    return `<div class="performance" data-performance="${esc(v.id)}">
      <button class="standout" type="button" title="${hint}" aria-label="Standout · ${esc(v.title)}" aria-pressed="${active}">
        ${icon('check')}Standout</button>
      ${active || hasNote ? `<button type="button" class="performance-note">${hasNote ? 'Edit notes' : 'Add notes'}</button>` : ''}
    </div>`;
  }

  function edit(v) {
    const {tags, note, revision} = records[v.id];
    const suggestions = new Map();
    for (const tag of ['Thumbnail','Topic','Script','Editing','Camera work','Sound',
      ...tagCounts(Object.values(records)).map(row => row.tag)]) {
      if (!suggestions.has(key(tag))) suggestions.set(key(tag),tag);
      if (suggestions.size === 14) break;
    }
    dialog('Performance notes', `<form id="performanceForm">
      <b>${esc(v.title)}</b>
      <label>What might have worked?
        <input name="tags" placeholder="Cold open, split screen" value="${esc(tags.join(', '))}">
      </label>
      <p class="tip">Separate up to 12 tags with commas. Reuse a tag to spot it across videos.</p>
      <div class="tag-options">${[...suggestions.values()].map(tag =>
        `<button type="button">${esc(tag)}</button>`).join('')}</div>
      <label>What did you observe?
        <textarea name="note" rows="4" maxlength="2000" placeholder="Twice the usual views in the first week. Viewers replayed the reveal.">${esc(note)}</textarea>
      </label>
      <button class="primary">Save notes</button>
    </form>`);
    const form = modal.querySelector('form');
    const field = form.elements.tags;
    const buttons = form.querySelectorAll('.tag-options button');
    function sync() {
      const selected = split(field.value).map(key);
      for (const button of buttons) button.setAttribute('aria-pressed',selected.includes(key(button.textContent)));
    }
    field.oninput = sync;
    for (const button of buttons) button.onclick = () => {
      const tag = button.textContent;
      const other = split(field.value).filter(t => key(t) !== key(tag));
      if (button.getAttribute('aria-pressed') !== 'true') other.push(tag);
      field.value = other.join(', ');
      sync();
    };
    sync();
    submit(form, async data => {
      const focus = await save(v, revision, {tags:split(data.tags), note:data.note});
      if (form.isConnected && modal.open) {
        modal.close();
        focus?.focus({preventScroll:true});
      }
    });
  }

  function details(v) {
    const {tags, note} = records[v.id];
    return `<div class="observations">
      ${tags.length ? `<div class="record-tags">${tags.map(t => `<span>${esc(t)}</span>`).join('')}</div>` : ''}
      ${note ? `<p>${esc(note)}</p>` : ''}
      <div class="stage-links">${['thumbnail','idea','script','scenes'].map(stage => {
        const {label} = home.stages.find(s => s.id === stage);
        return `<a href="${href(v.id,stage)}">${label}</a>`;
      }).join('')}</div>
    </div>`;
  }

  function selection() {
    const all = marked();
    if (!all.length) return {videos:[], header:`<section class="standouts-empty">
      <h2>Which videos did better than usual?</h2>
      <p>Choose <b>Standout</b> on a video to collect it here. Add notes or tag a technique you’d try again.</p>
      <button id="browseVideos">Browse videos</button></section>`};
    const types = [...new Set(all.map(v => v.format))];
    if (!types.includes(format) || types.length < 2) format = '';
    const group = all.filter(v => !format || v.format === format);
    const repeated = tagCounts(group.map(v => records[v.id])).filter(row => row.count > 1);
    if (!repeated.some(row => row.id === filter)) filter = '';
    const videos = group.filter(v => !filter || records[v.id].tags.some(tag => key(tag) === filter));
    const header = `<section class="patterns" aria-label="Repeated tags">
      <div class="row"><h2>Repeated tags</h2>
        ${types.length > 1 ? `<select id="standoutFormat" aria-label="Filter standouts by format">
          <option value="">All formats</option>
          ${types.map(type => `<option value="${esc(type)}" ${format === type ? 'selected' : ''}>${esc(formats[type])}</option>`).join('')}
        </select>` : ''}</div>
      ${repeated.length ? `<p>See which standouts share a tag. Counts reflect your observations.</p>
        <div class="tag-options">
          <button data-tag="" aria-pressed="${!filter}">All <span>${group.length}</span></button>
          ${repeated.map(({id,tag,count}) => `<button data-tag="${esc(id)}" aria-pressed="${id === filter}">${esc(tag)} <span>${count} of ${group.length}</span></button>`).join('')}
        </div>` : '<p>When two or more standouts share a tag, it will appear here.</p>'}
    </section>`;
    return {videos, header};
  }

  function bindFilters(container, refresh) {
    const browse = container.querySelector('#browseVideos');
    if (browse) browse.onclick = () => document.getElementById('videos').click();
    const select = container.querySelector('#standoutFormat');
    if (select) select.onchange = () => {
      format = select.value;
      filter = '';
      refresh();
      container.querySelector('#standoutFormat').focus({preventScroll:true});
    };
    for (const button of container.querySelectorAll('[data-tag]')) button.onclick = () => {
      filter = button.dataset.tag;
      refresh();
      container.querySelector('[data-tag][aria-pressed=true]').focus({preventScroll:true});
    };
  }
  return {controls, details, edit, selection, bindFilters, count:() => marked().length};
}
