# Make Pear Apps :pear:

`holepunchto/actions/make-pear-app@v2` runs your app's npm build script and uploads the requested artifacts. It does not import certificates, sign files or notarize builds.

For signed macOS and Windows releases, call `holepunchto/actions/.github/workflows/make-pear-app.yml@v2` at the job level. It builds and signs on separate runners. See [Sign Pear App](../sign-pear-app/README.md) for examples and credential setup.

## Migrating from v1

- **Build only** — Remove `signed` and all signing inputs. Configure the app's build script to produce unsigned files. Run it on a GitHub-hosted runner without signing credentials.
- **Build and sign** — Pass the [signing environment's secrets by name](../sign-pear-app/README.md#signing-credentials) to the reusable workflow. Changing the step's version alone would leave the artifacts unsigned.
- **Custom builds** — Use `holepunchto/actions/sign-pear-app@v1` in a separate signing job that downloads the unsigned artifact.

If your default npm script signs during packaging, set `script` to an npm script that builds unsigned artifacts.

## Build example

```yaml
jobs:
  build:
    runs-on: macos-latest
    permissions:
      contents: read
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: holepunchto/actions/node-base-extended@v1
        with:
          version: 24
          clean-install: true
      - uses: holepunchto/actions/make-pear-app@v2
        with:
          channel: dev
          script: package
          macos_app: unsigned-macos-app.zip
```

## Inputs

Only `channel` is required. The build runs with `NODE_ENV=production`.

| Input            | Description                                                                 |
| ---------------- | --------------------------------------------------------------------------- |
| `channel`        | Release channel passed as `CHANNEL`.                                        |
| `script`         | npm script to run, defaults to `make`.                                      |
| `host`           | Target passed as `HOST`.                                                    |
| `upgrade_key`    | Pear upgrade link passed as `UPGRADE_KEY`.                                  |
| `sfw`            | Run npm through Socket Firewall, defaults to `true`.                        |
| `macos_app`      | ZIP filename and artifact name for the app bundle.                          |
| `macos_platform` | Selects `out/*-darwin-*/*.app` (default) or `out/*-mas-*/*.app` with `mas`. |

For other artifacts, specify the filename under `out/make/` or a subdirectory. With `script: package`, set `windows_zip` to an exact ZIP filename to archive a single `out/*-win32-*/` directory. The artifact name defaults to the filename. Set the corresponding name input to override it.

| File             | Artifact name                  |
| ---------------- | ------------------------------ |
| `standalone`     | `standalone_artifact_name`     |
| `linux_appimage` | `linux_appimage_artifact_name` |
| `linux_snap`     | `linux_snap_artifact_name`     |
| `linux_flatpak`  | `linux_flatpak_artifact_name`  |
| `macos_dmg`      | `macos_dmg_artifact_name`      |
| `macos_mas_pkg`  | `macos_mas_pkg_artifact_name`  |
| `windows_msix`   | `windows_msix_artifact_name`   |
| `windows_zip`    | `windows_zip_artifact_name`    |
