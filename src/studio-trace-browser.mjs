// Probe an offline blank page only. No project, media URL or browser
// identifiers cross this boundary. Launch has Playwright's own deadline.
async function capabilities(browser) {
  const page = await browser.newPage({offline:true});
  return page.evaluate(() => {
    const video = document.createElement('video');
    return {
      frameCallback:typeof video.requestVideoFrameCallback === 'function',
      playbackQuality:typeof video.getVideoPlaybackQuality === 'function',
      h264:!!video.canPlayType('video/mp4; codecs="avc1.42E01E"'),
      aac:!!video.canPlayType('audio/mp4; codecs="mp4a.40.2"'),
    };
  });
}

export async function probeBrowser() {
  try {
    const {launchLocalBrowser} = await import('./webplate.mjs');
    const browser = await launchLocalBrowser();
    let timer;
    try {
      // Closing the browser also interrupts a stuck page or evaluation.
      return await Promise.race([
        capabilities(browser),
        new Promise(resolve => { timer = setTimeout(resolve,5000,null); }),
      ]);
    } finally {
      clearTimeout(timer);
      await browser.close();
    }
  } catch {
    return null;
  }
}
