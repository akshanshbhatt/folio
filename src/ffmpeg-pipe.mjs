import {spawn} from 'node:child_process';

// Each raw video pipe has one reader or writer. Only the outstanding frame
// (or final close) needs a timer and a way to interrupt its wait.
export function ffmpegPipe(args,role,{checkpoint,pipeTimeoutMs = 120_000,env} = {}) {
  const detached = process.platform !== 'win32';
  const stdio = role === 'decoder' ? ['ignore','pipe','pipe'] : ['pipe','ignore','pipe'];
  const child = spawn('ffmpeg',args,{detached,stdio,env});
  let failure, interrupt, closed = false, bytes = 0, tail = '';
  const message = detail => Error('FFmpeg '+role+' '+detail);
  function fail(error) {
    failure ??= error;
    interrupt?.(failure);
  }
  child.on('error',fail);
  child.stdin?.on('error',fail);
  child.stdout?.on('error',fail);
  child.stderr.on('error',fail);
  child.stderr.on('data',chunk => {
    bytes += chunk.length;
    if (bytes > 1024*1024) return fail(message('exceeded its error output limit.'));
    tail = (tail+chunk.toString()).slice(-1400);
  });
  const done = new Promise(resolve => child.once('close',code => {
    closed = true;
    if (code !== 0) fail(message('failed. '+tail));
    resolve();
  }));

  // Waiting on the same exit promise for every frame would retain a chain
  // of handlers until FFmpeg exits. Drop the sole waiter after each operation.
  async function wait(work) {
    if (failure) throw failure;
    let deadline = performance.now()+pipeTimeoutMs;
    const stopped = new Promise((_,reject) => { interrupt = reject; });
    const poll = setInterval(() => {
      const start = performance.now();
      if (start >= deadline) return fail(message('timed out.'));
      try { checkpoint?.(); }
      catch (error) { fail(error); }
      // A Studio pause can park this thread inside the checkpoint.
      deadline += performance.now()-start;
    },100);
    try {
      const result = await Promise.race([stopped,work()]);
      if (failure) throw failure;
      if (performance.now() >= deadline) throw message('timed out.');
      return result;
    } finally {
      clearInterval(poll);
      interrupt = undefined;
    }
  }

  async function stop() {
    if (closed || !child.pid) return;
    try {
      if (detached) process.kill(-child.pid,'SIGKILL');
      else child.kill('SIGKILL');
    } catch (error) {
      // macOS can report EPERM for a group already exiting after EPIPE.
      // The close event, rather than the result of kill(), confirms exit.
      if (!['ESRCH','EPERM'].includes(error.code)) throw error;
    }
    child.stdin?.destroy();
    child.stdout?.destroy();
    child.stderr.destroy();
    let timer;
    try {
      await Promise.race([done,new Promise((_,reject) => {
        timer = setTimeout(() => {
          child.unref();
          reject(message('did not stop. Check local processes and temporary files.'));
        },2000);
      })]);
    } finally {
      clearTimeout(timer);
    }
  }
  return {
    stream:child.stdout,wait,stop,
    // Wait for the write callback before painting into the same canvas.
    write:frame => wait(() => new Promise((resolve,reject) => {
      if (closed) return reject(message('closed before all frames were written.'));
      child.stdin.write(frame,error => error ? reject(error) : resolve());
    })),
    finish() {
      child.stdin?.end();
      return wait(() => done);
    },
  };
}
