# Sign Pear App

Call `holepunchto/actions/.github/workflows/make-pear-app.yml@v2` at the job level for one macOS or Windows target per call. For Linux, use `holepunchto/actions/make-pear-app@v2` as a step.

The [workflow](../.github/workflows/make-pear-app.yml) runs two jobs on separate runners.

| Job                            | What runs                                                                                                                  | Access                                                                                              |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `build-pear-app`               | The app's npm scripts on a GitHub-hosted runner. Uploads one `unsigned-*` artifact.                                        | Read-only repository token, no signing credentials.                                                 |
| `sign-macos` or `sign-windows` | [`holepunchto/actions/sign-pear-app@v1`](action.yml) runs the [macOS](macos/sign.js) or [Windows](windows/sign.js) signer. | The caller's signing environment and `actions: write` to delete the unsigned artifact after upload. |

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
    uses: holepunchto/actions/.github/workflows/make-pear-app.yml@v2
    secrets:
      macos_development_certificate_base64: ${{ secrets.MACOS_DEVELOPMENT_CERTIFICATE_BASE64 }}
      macos_development_password: ${{ secrets.MACOS_DEVELOPMENT_PASSWORD }}
      macos_codesign_identity: ${{ secrets.MACOS_CODESIGN_IDENTITY }}
      macos_api_key_base64: ${{ secrets.MACOS_API_KEY_BASE64 }}
      macos_api_key_id: ${{ secrets.MACOS_API_KEY_ID }}
      macos_api_issuer: ${{ secrets.MACOS_API_ISSUER }}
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
    uses: holepunchto/actions/.github/workflows/make-pear-app.yml@v2
    secrets:
      windows_cert_sha1: ${{ secrets.WINDOWS_CERT_SHA1 }}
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

To reuse a checkout from an earlier job in the same run, pass its `source_artifact_id` instead of `repository` and `ref`. The artifact must contain a `source.tar` with the app at its root. Only the build runner extracts it.

For private npm dependencies on GitHub Packages, set `github_packages_scope: '@holepunchto'` under `with` and grant the calling repository read access to the packages. This gives the install step, `prepare_script` and `script` the build job's read-only GitHub token as `NODE_AUTH_TOKEN`. Omit the scope to use the public npm registry.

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

For a portable Windows app, use `script: package`, `file: MyApp.zip` and `zip_executable: MyApp.exe`. The build action zips the contents of `out/*-win32-*/` with the executable at the root.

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

Only the signing job selects the caller's `release` environment. Set `signing_environment` under `with` to select another environment. Store environment secrets under the names below and [pass each by name](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows#using-inputs-and-secrets-in-a-reusable-workflow) at each workflow call, as shown above. GitHub stores secret names in uppercase.

For environment secrets with app-specific names such as `SNAKE_WINDOWS_CERT_SHA1`, use the [separate signing job](#custom-builds) to map them inside the environment.

- **Developer ID** — `macos_development_certificate_base64`, `macos_development_password`, `macos_codesign_identity`.
- **Notarization** — `macos_api_key_base64`, `macos_api_key_id`, `macos_api_issuer`. For `macos_notarization_method: apple_id_password`, use `macos_apple_id`, `macos_apple_password`, `macos_apple_team_id`.
- **Mac App Store** — Pass `macos_distribution_certificate_base64`, `macos_distribution_password`, `macos_distribution_provisioning_profile_base64`, `macos_installer_distribution_certificate_base64` and `macos_installer_distribution_password` under `secrets`. Set `macos_distribution_identity` and `macos_installer_distribution_identity` under `with`.
- **Windows** — `windows_cert_sha1` selects the installed certificate on `windows-signer`. Reserve this runner for trusted signing jobs. The action sets up Node.js 24 and uses SignTool from the Windows SDK. The runner needs the SDK, PowerShell 7 for artifact and certificate checks, and access to the certificate and private key in the current user's personal store.
- **Windows PFX** — Set `windows_signing_method: cert_pfx` and provide `windows_cert_pfx_base64` and `windows_cert_password` to sign on a fresh GitHub-hosted Windows runner.

## Custom builds

If you already build unsigned artifacts, call the signing action in a separate job. Run the build on a GitHub-hosted runner with no signing credentials or signing environment.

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
