import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {remoteAccess} from './studio-remote.mjs';
import {createReviewServer, startReviewServer} from './review-server.mjs';
import {channelChoices} from './scene-renderers.mjs';
import {ReviewError} from './review-engine.mjs';
import {localPath, realFile} from './project-file.mjs';
import {changeStudio, getStudio, openStudio, revision, studioContext, studioCutIndex, videoFolder} from './studio.mjs';
import {registerStudioCut} from './studio-cuts.mjs';
import {agentService} from './studio-agents.mjs';
import {controlJob, jobHistory, jobSnapshot, jobService, jobSettings, jobSource, nextVersion, projectQueue} from './studio-jobs.mjs';

// The two listeners share a single project and job service. External inputs
// are still selected by the host CLI, never by a browser request.
export async function startStudioServer(folder, port = 8766, options = {}) {
  const {root, storeDir} = openStudio(folder);
  const source = jobSource(options);
  const jobs = jobService(root,source);
  const instance = randomBytes(10).toString('base64url');
  let serial = 0;
  const studio = {
    revision:() => instance + ':' + serial,
    changed:() => instance + ':' + (++serial),
    owns(id, directory) {
      try { return videoFolder(root,id) === directory; }
      catch { return false; }
    },
    read(query,local=true) {
      const video = query.get('video'), target = query.get('target');
      if (query.has('jobs')) {
        if (!query.has('queue')) return jobHistory(root,video);
        if (!video) return {queue:projectQueue(root)};
        const {queue,history} = jobSnapshot(root,video);
        const version = nextVersion(studioCutIndex(root,video),video,queue,history);
        return {history,queue,version};
      }
      if (!video) return {...getStudio(root),queue:projectQueue(root)};
      if (query.has('version')) return revision(root, video, target, Number(query.get('version')));
      const ctx = studioContext(root, video, target, query.get('agent'));
      if (source.channel) {
        // A missing or broken template must not lock the editor or its job
        // history. The renderer reports the source error on the next run.
        try { ctx.sceneRenderers = channelChoices(source.channel,source.episode ?? video); }
        catch { ctx.sceneRenderers = {}; }
      }
      ctx.jobs = jobSettings(root,ctx,source);
      ctx.agents = this.agents.view(video,local);
      return ctx;
    },
    async change(op, checkAccess) {
      if (op.action === 'job') return jobs.start(op,checkAccess);
      if (op.action === 'job-control') return controlJob(root,op,checkAccess);
      if (op.action !== 'cut') return changeStudio(root, op, checkAccess);
      const {video, candidates, directory, review} = studioContext(root, op.video);
      if (!candidates.includes(op.name)) throw new ReviewError('Choose an unregistered MP4 from this video’s cuts folder.');
      const result = await registerStudioCut(root, video, {version:op.version,
        file:join(directory, 'cuts', op.name), expectedVersion:review?.active ?? null}, {checkAccess});
      return {version:result.version};
    },
    asset(videoId, rel) {
      let clean;
      try { clean = localPath(rel, 'Studio asset'); }
      catch { throw new ReviewError('Unknown studio asset.', 404); }
      if (!clean.startsWith('assets/') && !clean.startsWith('cuts/')) {
        throw new ReviewError('Unknown studio asset.', 404);
      }
      let ctx;
      try { ctx = studioContext(root, videoId); }
      catch { throw new ReviewError('Unknown studio asset.', 404); }
      const thumb = ctx.items.thumbnail?.current?.outputs.config ?? {};
      const release = ctx.items.release?.current?.outputs.config ?? {};
      // Stage configuration is editable. Never serve scripts or HTML at Studio's origin.
      const allowed = (/\.(png|jpe?g|webp)$/i.test(clean) && [thumb.file, thumb.primary_cover, release.cover_file].includes(clean))
        || (/\.mp4$/i.test(clean) && (release.master_file === clean || ctx.review?.versions.some(v => v.video_rel === clean)))
        || (/\.srt$/i.test(clean) && release.captions_srt === clean)
        || (/\.vtt$/i.test(clean) && release.captions_vtt === clean)
        || (/\.json$/i.test(clean) && release.release_json === clean);
      if (!allowed) throw new ReviewError('Unknown studio asset.', 404);
      let file;
      try { file = realFile(ctx.directory, clean); }
      catch { throw new ReviewError('Studio asset not found.', 404); }
      if (file !== join(ctx.directory, clean)) throw new ReviewError('Unknown studio asset.', 404);
      return file;
    },
  };
  let agentOptions = options.agents;
  if (options['trace-dir'] !== undefined) {
    const {createAgentTrace} = await import('./studio-trace.mjs');
    agentOptions = {...agentOptions,trace:createAgentTrace({root,dir:options['trace-dir']})};
  }
  studio.agents = agentService(root,studio.changed,agentOptions);
  const result = await startReviewServer({storeDir, port, studio});
  const access = remoteAccess(result.port, remote => createReviewServer({storeDir,studio,remote}).server, root, options.pairingDir);
  studio.access = access;
  result.server.once('close', () => { access.close(); jobs.close(); studio.agents.close(); });
  if (options.tailscale) {
    try { await access.change('enable'); }
    catch (error) { result.server.close(); throw error; }
  }
  await studio.agents.recover();
  return {...result, url:result.url + 'studio/', remote:access.info()};
}
