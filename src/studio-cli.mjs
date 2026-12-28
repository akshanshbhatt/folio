import {isDeepStrictEqual, parseArgs} from 'node:util';
import {lstatSync, readFileSync, realpathSync} from 'node:fs';
import {join} from 'node:path';
import {json, safeId} from './common.mjs';
import {changeStudio, getStudio, initStudio, openStudio, readVideo, studioBinding, studioContext, videoFolder} from './studio.mjs';
import {ReviewConflict, ReviewError, ReviewNotFound} from './review-engine.mjs';
import {channelChoices} from './scene-renderers.mjs';

const help = `folio studio init DIR [--title NAME] [--agent NAME] [--voice PROVIDER] [--brief TEXT] [--compute TEXT]
folio studio demo NEW_DIR [--format hd|short] [--renderers]
folio studio serve DIR [--port 8766] [--open] [--tailscale] [--channel DIR [--episode ID]] [--recordings DIR] [--trace-dir DIR]
  Record agent timing in an existing private directory outside the project.
folio studio discover ROOT [ROOT ...]
folio studio list DIR
folio studio jobs DIR VIDEO [--id JOB]
  Read browser job status for this video. Use the full ID to follow one attempt without submitting work.
folio studio search DIR QUERY [--video ID]
folio studio rename DIR [VIDEO] --base N --title NAME
folio studio edit-project DIR --base N [--title NAME] [--agent NAME] [--voice PROVIDER] [--brief TEXT] [--compute TEXT]
folio studio add DIR VIDEO --title NAME [video settings]
folio studio edit-video DIR VIDEO --base N [--title NAME] [video settings]
  Video settings: [--format unset|hd|uhd|short|custom] [--width N --height N] [--finish DATE] [--release DATE] [--agent NAME] [--voice PROVIDER]
folio studio performance DIR VIDEO --base N [--standout yes|no] [--tags 'tag one, tag two'] [--note TEXT]
  Use performance.revision from context, or 0 for the first mark. Clear tags or notes with --tags '' or --note ''.
folio studio context DIR VIDEO [--target script|scene/ID] [--agent NAME] [--channel DIR [--episode ID]]
folio studio identity DIR VIDEO --target scene/ID [--json]
  Inspect the designer's rules and assets locally. An unbound video returns null.
  Use --plan to review, then --accept APPROVAL_DIGEST --base N to save.
  Use --saved latest|N to verify or --relink N to restore missing copies. See docs/studio-identity.md.
  With --saved N, use --handoff agent|renderer for a local brief, or --edition DIR to review a source edition.
  Repeat --saved N --edition DIR with --approve DIGEST to export. See docs/studio-identity-handoff.md.
folio studio look DIR VIDEO --target scene/ID --request FILE --host FILE [--json]
  Preview local Workshop label placement. No render or save. See docs/look-placement.md.
  Exit 0 for a preview or unbound video, 2 for bad input and 3 for a blocked preview.
folio studio prove-look DIR VIDEO --target scene/ID --request FILE --host FILE --preview DIGEST [--json | --sheet]
folio studio handoff-look DIR VIDEO --target scene/ID --request FILE --host FILE --reviews DIR --out DIR [--approve DIGEST] [--json]
  Check decoded frames from a private Remotion or HyperFrames Workshop test. No registration.
  Use --sheet for a PNG on stdout. See docs/look-proof.md.
folio studio ops --help   List videos, stages, scenes, dependencies and revisions. Preview and apply a Script edit.
folio studio renderer DIR VIDEO --target scene/ID --base N --use folio|remotion|hyperframes|blender [--channel DIR [--episode ID]]
folio studio compare DIR VIDEO --target KEY --from N [--to N]
folio studio save DIR VIDEO --target KEY --base N [--if-assignment DIGEST] (--file TEXT_FILE | --outputs JSON_FILE | --workflow PATH --stage ID --role ROLE) [--status draft|requested|working|failed|ready] [--summary TEXT] [--agent NAME]
  For Script handoffs pass assignment.digest from the reviewed context. A stale Script requires this check.
folio studio note DIR VIDEO --target KEY --base N --author NAME --text TEXT
folio studio restore DIR VIDEO --target KEY --base N --from N
folio studio render DIR VIDEO --version vN [--channel DIR [--episode ID] | --source-version vN] [--recordings DIR | --voice-worker FILE [--approve-voice TOKEN]] [--profile review|master] [--subs both|sidecar|burn|none] [--trace-dir DIR [--trace-browser]]
folio studio deliver DIR VIDEO --version vN --dir NEW_DIRECTORY [--trace-dir DIR [--trace-browser]]
  Save an optional local trace outside the project. See docs/studio-tracing.md.
folio studio register DIR VIDEO --version v1 (--file MP4 [--manifest JSON] | --bundle DIR)
folio studio worker DIR VIDEO --command '["executable","arg"]' [--once | --resume round-001]
For project and video settings use the revision from list. Stage writes use the target's current version, 0 for new work.
Results are JSON. Add --json for JSON errors on stderr. See docs/studio.md for examples.`;

const projectFlags = 'title agent brief compute voice';
const videoFlags = 'title agent voice format width height finish release';
const allowed = {
  init:projectFlags, demo:'format renderers', serve:'port open tailscale channel episode recordings trace-dir', discover:'', list:'', search:'video',
  add:videoFlags, 'edit-project':'base '+projectFlags, 'edit-video':'base '+videoFlags, rename:'base title',
  performance:'base standout tags note', context:'target agent channel episode', compare:'target from to', jobs:'id',
  identity:'target plan accept base saved relink handoff edition approve', renderer:'target base use channel episode',
  look:'target request host',
  'prove-look':'target request host preview sheet',
  'handoff-look':'target request host reviews out approve',
  save:'target base if-assignment file outputs workflow stage role summary status agent', note:'target base author text',
  restore:'target base from', register:'version file manifest bundle', worker:'command once resume',
  render:'version channel episode source-version recordings voice-worker approve-voice profile subs trace-dir trace-browser', deliver:'version dir trace-dir trace-browser',
};

function number(value, name, min = 1) {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < min) {
    throw Error(`Supply --${name} as an integer of at least ${min}.`);
  }
  return Number(value);
}

function videoPatch(o, prior) {
  const patch = {...o};
  const format = o.format ?? prior?.format;
  if (format === '') throw Error('Choose a format or use --format unset.');
  if (format === 'custom' && prior?.format !== 'custom' && (o.width == null || o.height == null)) {
    throw Error('Custom dimensions require --width and --height.');
  }
  for (const key of ['width', 'height']) if (key in o) {
    if (format !== 'custom') throw Error('Use --format custom for explicit dimensions.');
    patch[key] = number(o[key], key);
  }
  return patch;
}

// The workflow engine verifies approval, freshness and artifact checksums.
// Snapshot a completed text output as a new editable studio revision.
async function workflowOutput(o) {
  const {executeWorkflow} = await import('./workflow.mjs');
  if (!o.stage || !o.role) throw Error('Specify --stage and --role for this workflow.');
  const {stages, workflow} = await executeWorkflow('status', o.workflow, {stage:o.stage});
  const stage = stages.find(s => s.id === o.stage);
  const file = stage.artifacts[o.role];
  if (stage.state !== 'complete' || !file?.path || file.bytes > 1_000_000) throw Error('Choose a completed text artifact up to 1 MB.');
  const bytes = readFileSync(file.path);
  const {createHash} = await import('node:crypto');
  if (createHash('sha256').update(bytes).digest('hex') !== file.sha256) throw Error('Workflow output changed during import.');
  return {text:new TextDecoder('utf-8', {fatal:true}).decode(bytes),
    config:{source:{workflow, stage:o.stage, role:o.role, revision:stage.revision, sha256:file.sha256}}};
}

export async function studioCli(argv) {
  if (argv[0] === 'ops') {
    const {operationCli} = await import('./studio-operations.mjs');
    return operationCli(argv.slice(1));
  }
  const report = {};
  try { return await execute(argv,report); }
  catch (error) {
    // Identify the action even when an unknown flag interrupted strict parsing.
    // Options may precede it, and a project or video might itself be named look.
    const action = parseStudio(argv,false).positionals[0];
    if (['look','prove-look','handoff-look'].includes(action)) {
      const issue = report.lookError ?? {code:'INVALID_INPUT',
        error:action === 'look' ? 'Use studio look DIR VIDEO --target scene/ID --request FILE --host FILE [--json].'
          : action === 'handoff-look' ? 'Use studio handoff-look with a request, host, reviews, fresh output and optional approval digest.'
          : 'Use studio prove-look with the same inputs, --preview DIGEST and either --json or --sheet.'};
      console.error(argv.includes('--json') ? JSON.stringify(issue) : issue.error);
      process.exitCode = 2;
      return;
    }
    if (!argv.includes('--json')) throw error;
    console.error(JSON.stringify({error:error.message, code:error.statusCode ?? error.code ?? 'STUDIO_ERROR', ...report}));
    process.exitCode = 1;
  }
}

// Loading an optional command yields control. A new project with the same
// folder name and video IDs must never inherit the original command.
function pinProject(root, videoId, jobs = false) {
  const binding = () => {
    const project = studioBinding(root, videoId ? videoFolder(root,videoId) : undefined);
    if (!jobs) return project;
    const state = join(root,'.folio'), queue = join(state,'studio-jobs');
    if (!lstatSync(state,{throwIfNoEntry:false})?.isDirectory()) return project;
    return {project, jobs:studioBinding(state,lstatSync(queue,{throwIfNoEntry:false}) ? queue : undefined)};
  };
  const opened = binding();
  return () => {
    if (!isDeepStrictEqual(opened,binding())) throw new ReviewConflict('Studio project changed. Check the folder and try again.');
  };
}

function parseStudio(argv,strict = true) {
  const flags = Object.values(allowed).join(' ').split(' ').filter(Boolean);
  return parseArgs({args:argv, strict, allowPositionals:true, tokens:true,
    options:{...Object.fromEntries(flags.map(k => [k, {type:'string'}])),
      sheet:{type:'boolean'},
      plan:{type:'boolean'}, 'trace-browser':{type:'boolean'}, tailscale:{type:'boolean'}, renderers:{type:'boolean'}, once:{type:'boolean'}, open:{type:'boolean'}, json:{type:'boolean'}, help:{type:'boolean', short:'h'}}});
}

async function execute(argv,report) {
  const {values, positionals, tokens} = parseStudio(argv);
  const [action, dir, videoId] = positionals;
  if (!action || values.help) return console.log(help);
  if (!Object.hasOwn(allowed, action)) throw Error('Unknown Studio command: '+action+'. See folio studio --help.');
  const o = {};
  for (const token of tokens) {
    if (token.kind !== 'option' || token.name === 'json') continue;
    const key = token.name;
    if (!allowed[action].split(' ').includes(key)) throw Error(`--${key} is not valid for studio ${action}.`);
    if (Object.hasOwn(o,key)) throw Error(`Duplicate option --${key}.`);
    o[key] = values[key];
  }
  const print = data => console.log(JSON.stringify(data, null, 2));
  if (['look','prove-look','handoff-look'].includes(action)) {
    const proof = action === 'prove-look';
    const handoff = action === 'handoff-look';
    if (handoff && (!o.reviews?.trim() || !o.out?.trim() ||
        (o.approve!==undefined && !/^[a-f0-9]{64}$/.test(o.approve)))) throw Error(help);
    if (proof && (!/^[a-f0-9]{64}$/.test(o.preview) || (o.sheet && values.json))) throw Error(help);
    const shot = o.target?.startsWith('scene/') && o.target.slice(6);
    if (positionals.length !== 3 || !dir || !safeId(videoId) || videoId.length > 80 ||
        videoId === 'projects' || !safeId(shot) || shot.length > 80 || shot === 'projects' ||
        !o.request?.trim() || !o.host?.trim() || tokens.filter(t=>t.name==='json').length > 1) throw Error(help);
    let look;
    try {
      const {root} = openStudio(dir,{checkPins:true});
      const check = pinProject(root,videoId);
      look = await import('./look-preview.mjs');
      const guard = () => {
        try {
          if (realpathSync(dir) === root) return check();
        } catch {}
        throw new ReviewConflict('The Studio folder changed.');
      };
      guard();
      const options = {video:videoId,shot,request:o.request,host:o.host};
      if (proof || handoff) {
        const run = handoff ? (await import('./look-handoff.mjs')).handoffLook : (await import('./look-proof.mjs')).proveLook;
        guard();
        const controller = new AbortController();
        const cancel = () => controller.abort();
        process.on('SIGINT',cancel);
        process.on('SIGTERM',cancel);
        try {
          if (handoff) {
            const result = await run(root,{...options,reviews:o.reviews,out:o.out,approve:o.approve},
              {guard,signal:controller.signal});
            if (result.blockers.length) process.exitCode = 3;
            return print(result);
          }
          const {report:result,sheet} = await run(root,options,o.preview,{guard,signal:controller.signal});
          if (result.blockers.length) {
            process.exitCode = 3;
            return o.sheet ? console.error(JSON.stringify(result)) : print(result);
          }
          guard();
          if (o.sheet) return process.stdout.write(sheet);
          return print(result);
        } finally {
          process.off('SIGINT',cancel);
          process.off('SIGTERM',cancel);
        }
      }
      const result = look.resolveLook(root,options);
      guard();
      if (result?.blockers.length) process.exitCode = 3;
      return print(result);
    } catch (error) {
      if (look && error instanceof ReviewConflict) {
        process.exitCode = 3;
        if (handoff) return print({schemaVersion:1,video:videoId,shot,approvalDigest:null,
          blockers:[{code:'STALE_HANDOFF',action:'Review the current project and inspect a fresh plan.'}]});
        const preview = look.stalePreview(videoId,shot);
        const stale = proof ? {schemaVersion:1,video:videoId,shot,proofDigest:null,blockers:preview.blockers} : preview;
        return o.sheet ? console.error(JSON.stringify(stale)) : print(stale);
      }
      report.lookError = handoff && ['INVALID_OUTPUT','INVALID_REVIEWS','INVALID_REGISTRY','INVALID_HOST'].includes(error.code)
        ? {code:error.code,error:'Check the private destination, review history, host and installed skills.'}
        : look && error instanceof look.LookInputError
        ? {code:error.code,error:error.message}
        : {code:'INVALID_PROJECT',error:'Check the local Studio project, selected video and look installation.'};
      throw error;
    }
  }
  if (action === 'discover') {
    if (!dir) throw Error('Supply at least one directory to discover projects in.');
    const {discoverProjects} = await import('./studio-queries.mjs');
    return print(discoverProjects(positionals.slice(1)));
  }
  const length = ['init','demo','serve','list','edit-project'].includes(action) ? 2 : 3;
  if (!dir || (positionals.length !== length && !(action === 'rename' && positionals.length === 2))) throw Error(help);
  if (action === 'init') return print(initStudio(dir, o));
  if (action === 'demo') {
    const {createStudioDemo} = await import('./studio-demo.mjs');
    return print(await createStudioDemo(dir, o));
  }
  if (action === 'identity') {
    const shot = o.target?.startsWith('scene/') && o.target.slice(6);
    if (!safeId(shot) || shot.length > 80 || shot === 'projects') throw new ReviewError('Choose one shot with --target scene/ID.');
    let identity;
    try {
      const {root} = openStudio(dir,{checkPins:true});
      const check = pinProject(root,videoId);
      identity = await import('./studio-identity.mjs');
      const {target,...options} = o;
      const snapshots = Object.keys(options).length && await import('./identity-snapshots.mjs');
      check();
      const request = {video:videoId,shot};
      const selection = snapshots ? await snapshots.identityOperation(root,request,options)
        : identity.resolveIdentity(root,request);
      check();
      return print(selection);
    } catch (error) {
      // Only the resolver's public diagnostics and our folder conflict are safe to expose.
      if (error instanceof ReviewConflict || (identity && error instanceof identity.IdentityError)) throw error;
      throw new ReviewError('Cannot inspect identity. Check the Studio project, video and private library.');
    }
  }
  if (action === 'jobs') {
    try {
      const {root} = openStudio(dir);
      const check = pinProject(root,videoId,true);
      const {jobStatus} = await import('./studio-queue.mjs');
      check();
      readVideo(root,videoId);
      const snapshot = jobStatus(root,videoId,o.id);
      check();
      return print(snapshot);
    } catch (error) {
      // Folder and parser errors may contain paths or project data.
      if (error instanceof ReviewConflict || error instanceof ReviewNotFound) throw error;
      throw new ReviewError('Cannot read Studio jobs. Check the project, video, job ID and queue records.');
    }
  }
  const {root} = openStudio(dir);
  if (action === 'list') return print(getStudio(root));
  if (action === 'search' || action === 'compare') {
    const {searchStudio, compareRevisions} = await import('./studio-queries.mjs');
    if (action === 'search') return print(searchStudio(root, videoId, o.video));
    return print(compareRevisions(root, videoId, o.target, number(o.from,'from'), o.to == null ? undefined : number(o.to,'to')));
  }
  if (action === 'serve') {
    const check = pinProject(root);
    const {startStudioServer} = await import('./studio-server.mjs');
    const opener = o.open ? await import('./review-cli.mjs') : null;
    check();
    const {url, server, remote} = await startStudioServer(root, Number(o.port ?? 8766), o);
    if (values.json) print({url,root,...(remote.enabled ? {remote:remote.url} : {})});
    else {
      console.log('Folio Studio ' + url + '\nProject ' + root);
      if (remote.enabled) console.log('Tailscale ' + remote.url + '\nGet a pairing code from Remote access in local Studio.');
    }
    opener?.openBrowser(url);
    await new Promise(done => {
      const stop = () => server.close(() => done());
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    });
    return;
  }
  if (action === 'add') {
    return print(await changeStudio(root, {action, data:{...videoPatch(o),id:videoId}}));
  }
  if (['edit-project','edit-video','rename'].includes(action)) {
    const {base, ...patch} = o;
    if (action === 'rename' && !patch.title) throw Error('Supply --title to rename.');
    if (!Object.keys(patch).length) throw Error('Supply at least one setting to edit.');
    const editVideo = videoId !== undefined;
    const data = editVideo ? videoPatch(patch, readVideo(root,videoId)) : patch;
    return print(await changeStudio(root, {action:editVideo ? 'spec' : 'project', video:videoId, base:number(base,'base'), data}));
  }
  if (action === 'performance') {
    const {base, ...data} = o;
    if (!Object.keys(data).length) throw Error('Supply --standout, --tags or --note.');
    if ('standout' in data) {
      if (!['yes','no'].includes(data.standout)) throw Error('Use --standout yes or --standout no.');
      data.standout = data.standout === 'yes';
    }
    if ('tags' in data) data.tags = data.tags === '' ? [] : data.tags.split(',').map(tag => tag.trim());
    return print(await changeStudio(root, {action, video:videoId, base:number(base,'base',0), data}));
  }
  if (action === 'register') {
    const check = pinProject(root, videoId);
    const {registerStudioCut} = await import('./studio-cuts.mjs');
    check();
    const {project_id, version} = await registerStudioCut(root, readVideo(root,videoId), o);
    return print({project_id, version});
  }
  const video = readVideo(root, videoId);
  if (action === 'context' || action === 'renderer') {
    const ctx = studioContext(root,videoId,o.target,o.agent);
    if (o.episode && !o.channel) throw Error('--episode requires --channel.');
    if (o.channel) ctx.sceneRenderers = channelChoices(o.channel,o.episode ?? videoId);
    if (action === 'context') return print(ctx);
    if (!o.target?.startsWith('scene/')) throw Error('Supply --target scene/ID.');
    const prior = ctx.items[o.target]?.current;
    const template = ctx.sceneRenderers[o.target.slice(6)];
    const config = prior?.outputs.config ?? {};
    const shot = config.shot ?? {};
    if (typeof shot !== 'object' || Array.isArray(shot)) throw Error('Check the scene config.shot object.');
    const choices = shot.renderers ?? template?.renderers ?? {};
    const available = o.use === 'folio' ? template?.native !== false || Boolean(shot.component)
      : ['remotion','hyperframes','blender'].includes(o.use) && Object.hasOwn(choices,o.use);
    if (!available) {
      throw Error('Choose --use folio or a declared scene renderer. Check studio context and --channel.');
    }
    const outputs = {...prior?.outputs, config:{...config, shot:{...shot,renderer:o.use}}};
    const saved = await changeStudio(root, {action:'save', video:videoId, target:o.target,
      base:number(o.base,'base',0), inputs:ctx.assignment.inputs, outputs, summary:'Use '+o.use+' for this scene'});
    return print({target:o.target,version:saved.version,status:saved.status,renderer:o.use});
  }
  if (action === 'render' || action === 'deliver') {
    const {'trace-dir':dir,'trace-browser':browser,...options} = o;
    if (browser && dir===undefined) throw Error('Use --trace-browser with --trace-dir DIR.');
    const check = pinProject(root,videoId);
    const produce = action === 'render' ? (await import('./studio-render.mjs')).renderStudio
      : (await import('./studio-delivery.mjs')).deliverStudio;
    if (dir===undefined) {
      check();
      return print(await produce(root,videoId,options));
    }
    const {traceProduction} = await import('./studio-trace.mjs');
    check();
    const run = await traceProduction({root,operation:action,dir,browser,delivery:options.dir},
      hooks => produce(root,videoId,{...options,...hooks}));
    if ('error' in run) {
      report.trace = run.trace;
      throw run.error;
    }
    return print({...run.result,trace:run.trace});
  }
  if (action === 'worker') {
    const {runReviewWorker} = await import('./studio-worker.mjs');
    if (!o.command || (o.once && o.resume)) throw Error(help);
    const controller = new AbortController();
    const stop = () => controller.abort();
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    try {
      const result = await runReviewWorker({root, video, command:JSON.parse(o.command), once:o.once, resumeRound:o.resume,
        getContext:() => studioContext(root, videoId), signal:controller.signal, log:msg => console.error(msg)});
      if (result) print(result);
    } finally {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
    }
    return;
  }
  const change = {video:videoId, target:o.target, base:number(o.base,'base',0)};
  if (!o.target) throw Error('Supply --target for a stage or scene.');
  if (action === 'note') return print(await changeStudio(root, {...change, action:'comment', author:o.author, text:o.text}));
  if (action === 'restore') return print(await changeStudio(root, {...change, action:'save', restore:number(o.from,'from')}));
  if (action !== 'save' || [o.file,o.outputs,o.workflow].filter(Boolean).length !== 1) throw Error(help);
  if ('if-assignment' in o) {
    if (o.target !== 'script' || !/^[a-f0-9]{64}$/.test(o['if-assignment'])) {
      throw Error('Use --if-assignment with the digest from studio context --target script.');
    }
    change.assignmentDigest = o['if-assignment'];
  }
  const outputs = o.workflow ? await workflowOutput(o) : o.outputs ? json(o.outputs) : {text:readFileSync(o.file,'utf8')};
  const saved = await changeStudio(root, {...change, action, outputs, status:o.status, agent:o.agent, summary:o.summary});
  print({target:saved.target, version:saved.version, status:saved.status});
}
