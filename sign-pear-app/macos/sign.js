const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const { FILE_NAME: name, OUTPUT_DIR: output, RUNNER_TEMP: temp, IDENTITY: identity } = process.env
if (!name || name.startsWith('.') || path.basename(name) !== name) {
  throw new Error('Invalid filename')
}
if (!identity || identity === '-') throw new Error('Expected an Apple signing identity')

const isApp = name.endsWith('.app')
const mas = process.env.PLATFORM === 'mas'
const base = path.basename(name, '.app')
const keychain = path.join(temp, 'app-signing.keychain-db')
const signing = ['--force', '--timestamp', '--keychain', keychain, '--sign', identity]
const work = fs.mkdtempSync(path.join(fs.realpathSync(temp), 'pear-sign-'))

try {
  const target = prepareArtifact(process.env.INPUT_DIR)
  fs.mkdirSync(output)
  signCode(target)
  if (mas) createInstaller(target)
  else packageDarwin(target)
} finally {
  fs.rmSync(work, { recursive: true, force: true })
}

function prepareArtifact(directory) {
  const [entry, extra] = fs.readdirSync(directory, { withFileTypes: true })
  if (!entry || extra) throw new Error('Expected a single artifact file')
  const file = path.join(directory, entry.name)
  if (entry.isDirectory()) return prepareArtifact(file)
  if (!entry.isFile()) throw new Error('Invalid artifact file')
  if (isApp) return extractApp(file)

  if (mas) throw new Error('The Mac App Store requires an app bundle')
  if (entry.name !== name || !isMachO(file)) throw new Error('Expected a Mach-O executable')
  fs.chmodSync(file, 0o755)
  return file
}

function extractApp(file) {
  const unpacked = path.join(work, 'unpacked')
  const app = path.join(unpacked, name)
  fs.mkdirSync(unpacked)
  run('tar', '-xf', file, '-C', unpacked, '--no-mac-metadata')
  if (fs.readdirSync(unpacked).some((entry) => entry !== name && entry !== '__MACOSX')) {
    throw new Error('Expected one app bundle')
  }
  if (!fs.lstatSync(app).isDirectory()) throw new Error('Expected an app bundle')
  return app
}

function prepareEntitlements([pattern, values], index) {
  const plist = path.join(work, `entitlements-${index}.plist`)
  execFileSync('plutil', ['-convert', 'xml1', '-o', plist, '-'], { input: JSON.stringify(values) })
  const sandbox = values['com.apple.security.app-sandbox'] === true
  return { pattern: new RegExp(pattern), plist, sandbox }
}

function signCode(root) {
  const files = isApp ? collectCode(root) : [root]
  const entitlements = JSON.parse(process.env.ENTITLEMENTS || '{}')
  const rules = Object.entries(entitlements).map(prepareEntitlements)
  const match = (relative) => rules.find((rule) => rule.pattern.test(relative))
  if (mas) {
    if (!match('')?.sandbox) throw new Error('The Mac App Store app must enable the app sandbox')
    const profile = path.join(root, 'Contents', 'embedded.provisionprofile')
    fs.copyFileSync(process.env.PROVISIONING_PROFILE, profile, fs.constants.COPYFILE_EXCL)
  }

  for (const file of files) {
    const args = mas ? [] : ['--options', 'runtime']
    const rule = match(file.slice(root.length))
    if (rule) args.push('--entitlements', rule.plist)
    run('codesign', ...signing, ...args, file)
  }
  run('codesign', '--verify', '--deep', '--strict', root)
}

function packageDarwin(target) {
  const zip = path.join(work, 'notarize.zip')
  archive(target, zip)
  notarize(zip, isApp && target)
  if (!isApp) return fs.renameSync(zip, path.join(output, name + '.zip'))

  run('spctl', '--assess', '--type', 'execute', target)
  archive(target, path.join(output, base + '-app.zip'))
  if (process.env.DMG_ARTIFACT) createDMG(target, process.env.DMG_ARTIFACT)
}

function notarize(file, staple) {
  const credentials = ['--keychain-profile', process.env.KEYCHAIN_PROFILE, '--keychain', keychain]
  const submit = ['notarytool', 'submit', file, ...credentials, '--wait', '--output-format', 'json']
  const result = execFileSync('xcrun', submit)
  const { status, id } = JSON.parse(result)
  if (status !== 'Accepted') throw new Error(`Notarization ${id} failed: ${status}`)
  if (staple) {
    run('xcrun', 'stapler', 'staple', staple)
    run('xcrun', 'stapler', 'validate', staple)
  }
}

function createInstaller(app) {
  const pkg = path.join(output, base + '.pkg')
  const installer = ['--sign', process.env.INSTALLER_IDENTITY, '--keychain', keychain]
  run('productbuild', '--component', app, '/Applications', ...installer, pkg)
  run('pkgutil', '--check-signature', pkg)
}

function createDMG(app, artifact) {
  const stage = path.join(work, 'volume')
  const filename = artifact.endsWith('.dmg') ? path.basename(artifact) : base + '.dmg'
  const dmg = path.join(temp, 'pear-dmg', filename)
  fs.mkdirSync(path.dirname(dmg))
  fs.mkdirSync(stage)
  fs.renameSync(app, path.join(stage, name))
  fs.symlinkSync('/Applications', path.join(stage, 'Applications'))
  run('hdiutil', 'create', '-volname', base, '-srcfolder', stage, '-format', 'UDZO', dmg)
  run('codesign', ...signing, dmg)
  notarize(dmg, dmg)
  run('codesign', '--verify', '--strict', dmg)
}

function archive(file, destination) {
  const flags = isApp ? ['--keepParent'] : []
  run('ditto', '-c', '-k', '--sequesterRsrc', ...flags, file, destination)
}

function checkBundle(app, root) {
  const contents = path.join(app, 'Contents')
  const info = path.join(contents, 'Info.plist')
  const bin = path.join(contents, 'MacOS')
  for (const dir of [contents, bin]) {
    if (!fs.lstatSync(dir).isDirectory()) throw new Error('Invalid bundle directory')
  }
  if (!fs.lstatSync(info).isFile()) throw new Error('Invalid Info.plist')
  const id = process.env.PACKAGE_ID
  if (root && (!id || plist(info, 'CFBundleIdentifier') !== id)) {
    throw new Error('Unexpected bundle ID')
  }
  const exe = plist(info, 'CFBundleExecutable')
  if (!exe || path.basename(exe) !== exe || !fs.lstatSync(path.join(bin, exe)).isFile()) {
    throw new Error('Invalid bundle executable')
  }
  return path.join(bin, exe)
}

function collectCode(app) {
  const code = []
  visit(app)
  return code

  function visit(file, executable) {
    const stat = fs.lstatSync(file)
    if (stat.isSymbolicLink()) {
      if (path.isAbsolute(fs.readlinkSync(file)) || !fs.realpathSync(file).startsWith(app + '/')) {
        throw new Error('Link outside the app')
      }
      return
    }
    if (stat.isFile() && stat.nlink === 1) {
      // Signing a bundle also signs its main executable.
      if (file !== executable && isMachO(file)) code.push(file)
      return
    }
    if (!stat.isDirectory()) throw new Error('Unexpected bundle entry')

    if (file.endsWith('.app')) executable = checkBundle(file, file === app)
    if (file.endsWith('.framework')) {
      const binary = path.join(file, path.basename(file, '.framework'))
      if (fs.existsSync(binary)) executable = fs.realpathSync(binary)
    }
    for (const entry of fs.readdirSync(file)) visit(path.join(file, entry), executable)
    if (/\.(app|framework|xpc|appex)$/.test(file)) code.push(file)
  }
}

function isMachO(file) {
  const fd = fs.openSync(file, 'r')
  const magic = Buffer.alloc(4)
  try {
    fs.readSync(fd, magic)
  } finally {
    fs.closeSync(fd)
  }
  return ['cffaedfe', 'cefaedfe', 'cafebabe', 'cafebabf'].includes(magic.toString('hex'))
}

function plist(file, key) {
  return execFileSync('plutil', ['-extract', key, 'raw', '-o', '-', file]).toString().trim()
}

function run(command, ...args) {
  execFileSync(command, args, { stdio: 'inherit' })
}
