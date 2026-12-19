import {join} from 'node:path';
import {startReviewServer} from './review-server.mjs';
import {ReviewError} from './review-engine.mjs';
import {changeStudio, getStudio, openStudio, revision, studioContext, studioCutIndex} from './studio.mjs';
import {registerStudioCut} from './studio-cuts.mjs';
import {controlJob, jobHistory, jobService, jobSettings, jobSource, nextVersion, projectQueue} from './studio-jobs.mjs';

// Only the CLI selects external inputs. Browser jobs use the same loopback
// and token checks as edits and can only invoke the fixed local pipeline.
export async function startStudioServer(folder, port = 8766, options = {}) {
  const {root, storeDir} = openStudio(folder);
  const source = jobSource(options);
  const jobs = jobService(root,source);
  const studio = {
    read(query) {
      const video = query.get('video'), target = query.get('target');
      if (query.has('jobs')) {
        if (!query.has('queue')) return jobHistory(root,video);
        const queue = projectQueue(root);
        if (!video) return {queue};
        const version = nextVersion(studioCutIndex(root,video),video,queue);
        return {...jobHistory(root,video),queue,version};
      }
      if (!video) return {...getStudio(root),queue:projectQueue(root)};
      if (query.has('version')) return revision(root, video, target, Number(query.get('version')));
      const ctx = studioContext(root, video, target, query.get('agent'));
      ctx.jobs = {...jobSettings(root,ctx,source), ...jobHistory(root,video)};
      return ctx;
    },
    async change(op) {
      if (op.action === 'job') return jobs.start(op);
      if (op.action === 'job-control') return controlJob(root,op);
      if (op.action !== 'cut') return changeStudio(root, op);
      const {video, candidates, directory, review} = studioContext(root, op.video);
      if (!candidates.includes(op.name)) throw new ReviewError('Choose an unregistered MP4 from this video’s cuts folder.');
      const result = await registerStudioCut(root, video, {version:op.version,
        file:join(directory, 'cuts', op.name), expectedVersion:review?.active ?? null});
      return {version:result.version};
    },
  };
  const result = await startReviewServer({storeDir, port, studio});
  result.server.once('close',jobs.close);
  return {...result, url:result.url + 'studio/'};
}
