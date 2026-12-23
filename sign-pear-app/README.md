# Sign Pear App

Call `holepunchto/actions/.github/workflows/make-pear-app.yml@v1` at the job level for one macOS or Windows target per call. For Linux, use `holepunchto/actions/make-pear-app@v1` as a step.

The [workflow](../.github/workflows/make-pear-app.yml) runs two jobs on separate runners.

| Job                            | What runs                                                                                                                  | Access                                                                                                          |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `build-pear-app`               | The app's npm scripts on a GitHub-hosted runner. Uploads one `unsigned-*` artifact.                                        | Read-only repository token, no signing credentials.                                                             |
| `sign-macos` or `sign-windows` | [`holepunchto/actions/sign-pear-app@v1`](action.yml) runs the [macOS](macos/sign.js) or [Windows](windows/sign.js) signer. | The caller's protected `release` environment and `actions: write` to delete the unsigned artifact after upload. |

The signing job never checks out the app. Approve only trusted source revisions because the build still determines what gets signed.

## Usage

```yaml
name: Release
on: workflow_dispatch
permissions:
  contents: read
  packages: read
  actions: write

jobs:
  macos:
    uses: holepunchto/actions/.github/workflows/make-pear-app.yml@v1
    secrets:
      MACOS_CERTIFICATE_BASE64: ${{ secrets.MACOS_CERTIFICATE_BASE64 }}
      MACOS_P12_PASSWORD: ${{ secrets.MACOS_P12_PASSWORD }}
      MACOS_CODESIGN_IDENTITY: ${{ secrets.MACOS_CODESIGN_IDENTITY }}
      APPLE_API_PRIVATE_KEY_BASE64: ${{ secrets.APPLE_API_PRIVATE_KEY_BASE64 }}
      APPLE_API_KEY_ID: ${{ secrets.APPLE_API_KEY_ID }}
      APPLE_API_ISSUER_ID: ${{ secrets.APPLE_API_ISSUER_ID }}
    with:
      repository: holepunchto/snake
      ref: main
      channel: production
      platform: darwin
      arch: arm64
      allow_git: all
      script: package
      file: Snake.app
      identifier: com.electron.snake
      artifact: snake-darwin-arm64-app.zip
      dmg_artifact: snake-darwin-arm64-dmg
      entitlements: |
        {"^$|[.]app$": {"com.apple.security.cs.allow-jit": true, "com.apple.security.cs.allow-unsigned-executable-memory": true}}

  windows:
    uses: holepunchto/actions/.github/workflows/make-pear-app.yml@v1
    secrets:
      WINDOWS_CERT_SHA1: ${{ secrets.WINDOWS_CERT_SHA1 }}
    with:
      repository: holepunchto/snake
      ref: main
      channel: production
      platform: win32
      arch: x64
      allow_git: all
      script: make:win32
      file: Snake.msix
      identifier: snake
      artifact: snake-win32-x64-msix
```

Omit `repository` and `ref` to build the calling commit. For a public source repository, prefer a reviewed commit SHA. Choose `x64` or `arm64`. The workflow uses Node 24, npm ci, Socket Firewall and Bare. Use `prepare_script` for an extra npm step before `script` (default `make`). The build also accepts `host` and `upgrade_key`.

For private npm dependencies on GitHub Packages, set `github_packages_scope: '@holepunchto'` under `with` and grant the calling repository read access to the packages. This gives the install step and `prepare_script` the build job's read-only GitHub token as `NODE_AUTH_TOKEN`. Omit the scope to use the public npm registry.

The app must [support unsigned builds](../make-pear-app/README.md). Supply an exact filename and a unique final artifact name. Downstream jobs should wait for successful signing and use the `artifact-id` and optional `dmg-artifact-id` outputs.

For `Snake.app`, the signed files are `Snake-app.zip` and optionally `Snake.dmg`. If `dmg_artifact` ends in `.dmg`, it also names the disk image, for example `Keet-1.2.3-x64.dmg`.

| Target              | Build output                               | What gets signed                                                                                              |
| ------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `darwin`            | One `.app` in `out/*-darwin-*/`            | Nested code and bundle, then notarization and stapling. Produces a ZIP and an optional signed, notarized DMG. |
| `mas`               | One `.app` in `out/*-mas-*/`               | Nested code, provisioned app and installer PKG.                                                               |
| `win32`             | MSIX in `out/make/` or a subdirectory      | Package with the specified identity name. The manifest publisher must match the certificate subject.          |
| `win32`             | ZIP in `out/make/` or a subdirectory       | Root EXE named by `zip_executable`, then repackaged in the ZIP.                                               |
| `darwin` or `win32` | Standalone Mach-O or EXE under `out/make/` | Outer executable only. Apps that must sign add-ons before embedding them need a separate packaging step.      |

Standalone macOS executables are packaged in a ZIP to preserve execute permissions. For `file: pear`, extract `pear.zip` after downloading the artifact.

For macOS apps, `identifier` must match the bundle ID. Supply `entitlements` as a JSON object of regular expressions mapped to entitlement dictionaries. The first matching rule wins. The app path is the empty string and nested paths start with `/Contents/`. Keep these rules in trusted CI configuration.

### Mac App Store

Use Electron's `mas` build and set `ElectronTeamID` in the app's `Info.plist` to your Apple team ID before signing. The action uses `codesign` directly, so supply the [sandbox entitlements](https://www.electronjs.org/docs/latest/tutorial/mac-app-store-submission-guide#enable-apples-app-sandbox) for the app and its helpers. Replace `TEAM_ID` and `BUNDLE_ID` with your Apple team ID and app bundle ID.

```yaml
entitlements: |
  {
    "^$": {
      "com.apple.security.app-sandbox": true,
      "com.apple.security.application-groups": ["TEAM_ID.BUNDLE_ID"]
    },
    "[.]app$": {
      "com.apple.security.app-sandbox": true,
      "com.apple.security.inherit": true
    }
  }
```

## Signing credentials

Store the credentials in the calling repository's **release** environment. [Pass each required secret by name](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows#using-inputs-and-secrets-in-a-reusable-workflow) as shown above. Only the signing jobs use this environment.

- **Developer ID** — `MACOS_CERTIFICATE_BASE64`, `MACOS_P12_PASSWORD`, `MACOS_CODESIGN_IDENTITY`.
- **Notarization** — `APPLE_API_PRIVATE_KEY_BASE64`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER_ID`. For `notarization_method: apple_id_password`, use `MACOS_APPLE_ID`, `MACOS_APPLE_PASSWORD`, `MACOS_APPLE_TEAM_ID`.
- **Mac App Store** — `MACOS_DISTRIBUTION_CERTIFICATE_BASE64`, `MACOS_DISTRIBUTION_PASSWORD`, `MACOS_DISTRIBUTION_IDENTITY`, `MACOS_DISTRIBUTION_PROVISIONING_PROFILE_BASE64`, `MACOS_INSTALLER_DISTRIBUTION_CERTIFICATE_BASE64`, `MACOS_INSTALLER_DISTRIBUTION_PASSWORD`, `MACOS_INSTALLER_DISTRIBUTION_IDENTITY`.
- **Windows** — `WINDOWS_CERT_SHA1` selects the installed certificate on `windows-signer`. Reserve this runner for trusted signing jobs. The action sets up Node.js 24 and uses SignTool from the Windows SDK. The runner needs the SDK, PowerShell 7 for artifact and certificate checks, and access to the certificate and private key in the current user's personal store.
- **Windows PFX** — Set `windows_signing_method: cert_pfx` and provide `WINDOWS_CERT_PFX_BASE64` and `WINDOWS_CERT_PASSWORD` to sign on a fresh GitHub-hosted Windows runner.

## Custom builds or prefixed environment secrets

If your environment uses app-specific names, map them explicitly in a separate signing job. The build job must run on a GitHub-hosted runner with no signing credentials or signing environment. Use `holepunchto/actions/make-pear-app@v1` with `signed: false` and a distinct unsigned artifact name.

```yaml
sign-windows:
  needs: build-windows
  runs-on: windows-signer
  environment: release
  steps:
    - uses: holepunchto/actions/sign-pear-app@v1
      with:
        platform: win32
        unsigned_artifact: unsigned-snake-win32-x64
        artifact: snake-win32-x64-msix
        file: Snake.msix
        identifier: snake
        cert_sha1: ${{ secrets.SNAKE_WINDOWS_CERT_SHA1 }}
```

Run only trusted signing steps on this runner. Use one signing job per artifact because calls in the same job share temporary directories. See [all signing inputs](action.yml). The standalone action leaves cleanup of the unsigned artifact to the caller.
