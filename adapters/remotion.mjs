import {constants, copyFileSync, existsSync, readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {homedir} from 'node:os';
import {extname, join, resolve} from 'node:path';

// Match Remotion 4's composition ID grammar without loading its optional runtime.
export function validCompositionId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9\u4e00-\u9fff-]+$/.test(value);
}

function installation() {
  const checkout = resolve(import.meta.dirname, '..');
  const local = existsSync(join(checkout, 'node_modules/@remotion/renderer/package.json'));
  const root = resolve(process.env.FOLIO_REMOTION_ROOT ||
    (local ? checkout : join(homedir(), '.local/share/folio/remotion')));
  const versions = {};
  for (const pkg of ['remotion', '@remotion/renderer', '@remotion/bundler', 'react', 'react-dom']) {
    const file = join(root, 'node_modules', pkg, 'package.json');
    if (!existsSync(file))
      throw Error('Missing ' + pkg + '. Set FOLIO_REMOTION_ROOT to the folder containing your Remotion node_modules.');
    versions[pkg] = JSON.parse(readFileSync(file, 'utf8')).version;
  }
  return {root, versions};
}

export function remotionVersions() {
  return installation().versions;
}

export async function remotion({source, project, root, output, settings, cues}, propsFile) {
  const id = settings.compositionId;
  if (!validCompositionId(id)) throw Error('Specify a valid Remotion settings.compositionId');
  const ext = extname(source);
  if (!/^\.[jt]sx?$/.test(ext)) throw Error('Remotion needs a .jsx, .tsx, .js or .ts entry point');
  if (settings.start !== undefined || settings.duration !== undefined)
    throw Error('Set the Remotion duration in the composition or timed shot. Trim in a separate edit stage.');
  const props = propsFile ? JSON.parse(readFileSync(propsFile, 'utf8')) : {};
  if (!props || typeof props !== 'object' || Array.isArray(props) || Object.hasOwn(props, 'folio'))
    throw Error('Remotion inputs.props must be a JSON object without the reserved folio key');
  const folio = {...cues};
  if (settings.fps !== undefined) folio.fps = settings.fps;
  for (const key of ['width', 'height']) {
    const value = settings[key];
    if (value === undefined) continue;
    if (!Number.isSafeInteger(value) || value <= 0 || value % 2)
      throw Error('Remotion ' + key + ' must be a positive even integer');
    folio[key] = value;
  }
  const inputProps = {...props, folio};
  const entryPoint = join(project, 'index' + ext);
  copyFileSync(source, entryPoint, constants.COPYFILE_EXCL);
  const {root: runtime} = installation();
  const require = createRequire(join(runtime, 'package.json'));
  const {bundle} = require('@remotion/bundler');
  const {selectComposition, renderMedia} = require('@remotion/renderer');
  const browserExecutable = process.env.FOLIO_REMOTION_BROWSER_BIN;
  if (browserExecutable && !existsSync(browserExecutable)) throw Error('Cannot find FOLIO_REMOTION_BROWSER_BIN');
  // This adapter runs as a standalone process. Remotion looks up its installed
  // headless browser relative to the working directory, separate from the shot.
  const cwd = process.cwd();
  try {
    process.chdir(runtime);
    const serveUrl = await bundle({
      entryPoint, rootDir: project, outDir: join(root, 'bundle'), enableCaching: false,
      webpackOverride: config => ({
        ...config,
        resolve: {...config.resolve, modules: [join(runtime, 'node_modules'), 'node_modules']},
      }),
    });
    const common = {
      serveUrl, inputProps, logLevel: 'error',
      browserExecutable: browserExecutable && resolve(cwd, browserExecutable),
      onBrowserDownload() {
        throw Error('No installed Remotion browser. Prepare the browser in FOLIO_REMOTION_ROOT or set FOLIO_REMOTION_BROWSER_BIN.');
      },
    };
    const composition = await selectComposition({...common, id});
    for (const [field, expected] of Object.entries({
      fps: folio.fps, durationInFrames: folio.frames, width: folio.width, height: folio.height,
    })) {
      if (expected !== undefined && composition[field] !== expected)
        throw Error(`Remotion ${id} has ${field} ${composition[field]}, expected ${expected}. Check calculateMetadata().`);
    }
    await renderMedia({
      ...common, composition, codec: 'h264', muted: true, concurrency: 1, outputLocation: output,
      isProduction: process.env.FOLIO_REMOTION_TEST !== '1',
      licenseKey: process.env.REMOTION_PRIVATE_LICENSE_KEY || undefined,
    });
    return composition;
  } finally {
    process.chdir(cwd);
  }
}
