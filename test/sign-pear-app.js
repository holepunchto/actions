const assert = require('assert/strict')
const { execFileSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const test = require('node:test')

const windows = require.resolve('../sign-pear-app/windows/artifact.ps1')
const macos = require.resolve('../sign-pear-app/macos/sign.js')

function fixture(t, file) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pear-test-'))
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }))
  const input = path.join(cwd, 'input')
  fs.mkdirSync(input)
  const env = { PATH: process.env.PATH, INPUT_DIR: input, FILE_NAME: file, PACKAGE_ID: 'test.app' }
  return { cwd, env, stdio: 'pipe' }
}

test('Windows ZIP replaces the root executable and preserves nested files', (t) => {
  const options = fixture(t, 'Test.zip')
  const { cwd, env } = options
  env.ZIP_EXECUTABLE = 'Test.exe'
  fs.writeFileSync(path.join(cwd, 'Test.exe'), 'unsigned')
  fs.writeFileSync(path.join(cwd, 'locales\\af.pak'), 'locale')
  execFileSync('zip', ['-q', 'input/Test.zip', 'Test.exe', 'locales\\af.pak'], options)
  fs.unlinkSync(path.join(cwd, 'Test.exe'))

  const args = ['-NoProfile', '-NonInteractive', '-File', windows, cwd]
  execFileSync('pwsh', args, options)
  assert.equal(fs.readFileSync(path.join(cwd, 'Test.exe'), 'utf8'), 'unsigned')
  fs.writeFileSync(path.join(cwd, 'Test.exe'), 'signed')
  execFileSync('pwsh', [...args, '-Repack'], options)
  assert.equal(execFileSync('unzip', ['-p', 'Test.zip', 'Test.exe'], options).toString(), 'signed')
  assert.equal(execFileSync('unzip', ['-p', 'Test.zip', '*.pak'], options).toString(), 'locale')
})

test('MSIX rejects a publisher that differs from the signing certificate', (t) => {
  const options = fixture(t, 'Test.msix')
  const manifest = '<Package><Identity Name="test.app" Publisher="CN=Other"/></Package>'
  fs.writeFileSync(path.join(options.cwd, 'AppxManifest.xml'), manifest)
  execFileSync('zip', ['-q', 'input/Test.msix', 'AppxManifest.xml'], options)

  options.env.WINDOWS_CERT_SHA1 = '0'.repeat(40)
  options.env.SCRIPT = windows
  const check = `
    function Get-Item([string]$LiteralPath, [switch]$Force) {
      if ($LiteralPath -like 'Cert:*') { return @{ Subject = 'CN=Test' } }
      Microsoft.PowerShell.Management\\Get-Item @PSBoundParameters
    }
    & $env:SCRIPT $PWD
  `
  assert.throws(
    () => execFileSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', check], options),
    /MSIX publisher does not match/
  )
})

test('macOS rejects a symlink outside the app', { skip: process.platform !== 'darwin' }, (t) => {
  const options = fixture(t, 'Test.app')
  const { cwd, env } = options
  const contents = path.join(cwd, 'Test.app', 'Contents')
  fs.mkdirSync(path.join(contents, 'MacOS'), { recursive: true })
  fs.writeFileSync(path.join(contents, 'MacOS', 'Test'), 'test')
  fs.writeFileSync(
    path.join(contents, 'Info.plist'),
    JSON.stringify({ CFBundleIdentifier: env.PACKAGE_ID, CFBundleExecutable: 'Test' })
  )
  fs.symlinkSync('../..', path.join(contents, 'outside'))
  execFileSync('ditto', ['-c', '-k', '--keepParent', 'Test.app', 'input/Test.zip'], options)

  env.RUNNER_TEMP = cwd
  env.OUTPUT_DIR = path.join(cwd, 'output')
  env.IDENTITY = 'Test'
  assert.throws(() => execFileSync(process.execPath, [macos], options), /Link outside the app/)
})
