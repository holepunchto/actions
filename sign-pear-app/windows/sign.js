const fs = require('fs')
const path = require('path')
const { execFileSync, spawn } = require('child_process')
const { once } = require('events')

const thumbprint = process.env.WINDOWS_CERT_SHA1
if (!thumbprint) throw new Error('WINDOWS_CERT_SHA1 not set')

module.exports = sign

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}

async function main() {
  const { FILE_NAME, OUTPUT_DIR, RUNNER_TEMP, ZIP_EXECUTABLE } = process.env
  if (!/^[a-f0-9]{40}$/i.test(thumbprint)) {
    throw new Error('Invalid Windows certificate thumbprint.')
  }

  const tool = findSignTool()
  const work = fs.mkdtempSync(path.join(RUNNER_TEMP, 'pear-sign-'))
  try {
    prepareArtifact(work)
    fs.mkdirSync(OUTPUT_DIR)
    const zip = /\.zip$/i.test(FILE_NAME)
    const target = path.join(work, zip ? ZIP_EXECUTABLE : FILE_NAME)
    await sign(tool, target)
    execFileSync(tool, ['verify', '/pa', '/v', target], { stdio: 'inherit' })

    if (zip) prepareArtifact(work, '-Repack')
    fs.renameSync(path.join(work, FILE_NAME), path.join(OUTPUT_DIR, FILE_NAME))
  } finally {
    fs.rmSync(work, { recursive: true, force: true })
  }
}

async function sign(tool, file) {
  const timestamp = 'http://timestamp.digicert.com'
  const args = ['sign', '/tr', timestamp, '/td', 'sha256', '/fd', 'sha256', '/sha1']
  console.log(`Path to file to sign: ${file}`)
  console.log('Executing SignTool with args', { tool, args: [...args, '***'], filePath: file })

  const child = spawn(tool, [...args, thumbprint, file], { stdio: 'inherit' })
  const [code, signal] = await once(child, 'close').catch((error) => {
    throw new Error(`Could not start SignTool for ${file}: ${error.message}`)
  })
  const status = signal ? `signal ${signal}` : `exit code ${code}`
  console.log(`SignTool finished with ${status}`)
  if (code !== 0) throw new Error(`SignTool failed for ${file} with ${status}`)
}

function findSignTool() {
  const root = process.env['ProgramFiles(x86)']
  if (!root || !path.isAbsolute(root)) throw new Error('Missing Windows SDK root.')
  const sdk = path.join(root, 'Windows Kits', '10', 'bin')
  const versions = fs
    .readdirSync(sdk)
    .filter((name) => /^\d+\.\d+\.\d+\.\d+$/.test(name))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))

  for (const version of versions) {
    const tool = path.join(sdk, version, 'x64', 'signtool.exe')
    if (fs.existsSync(tool)) return tool
  }
  throw new Error('Install the Windows SDK with SignTool.')
}

function prepareArtifact(work, ...args) {
  const script = path.join(__dirname, 'artifact.ps1')
  const options = ['-NoProfile', '-NonInteractive', '-File', script]
  execFileSync('pwsh', [...options, work, ...args], { stdio: 'inherit' })
}
