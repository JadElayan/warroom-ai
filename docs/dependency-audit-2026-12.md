# Development dependency audit: 2026-12-26

The integrated cross-contract branch's `npm audit` reported eight affected
packages: one high and seven moderate. `npm audit --omit=dev` reported zero
findings. This is a dependency classification, not a guarantee that generated
artifacts or build systems cannot be affected.

| Package                             | Severity | Audit relationship                                                        |
| ----------------------------------- | -------- | ------------------------------------------------------------------------- |
| `tar`                               | High     | Transitive dependency of `app-builder-lib` and `node-gyp`                 |
| `minimatch`                         | Moderate | Transitive dependency of `app-builder-lib` and `@electron/universal`      |
| `semver`                            | Moderate | Transitive dependency of `app-builder-lib`                                |
| `@electron/universal`               | Moderate | Affected through `minimatch`                                              |
| `app-builder-lib`                   | Moderate | Affected through several transitive dependencies                          |
| `dmg-builder`                       | Moderate | Affected through `app-builder-lib`                                        |
| `electron-builder`                  | Moderate | Direct development dependency affected through its packaging dependencies |
| `electron-builder-squirrel-windows` | Moderate | Affected through `app-builder-lib`                                        |

The locked `tar` version is 7.5.24. Its advisories include archive extraction
containment bypasses and denial of service, for example
[GHSA-mhqm-9wj8-w7r4](https://github.com/advisories/GHSA-mhqm-9wj8-w7r4).
The Windows desktop packaging script imports `electron-builder`, and the
Windows workflow executes that packaging script. A malicious or compromised
archive processed by an affected extraction path could put the packaging
environment and its outputs at risk; the audit alone does not establish that a
particular untrusted archive reaches that path. Restrict packaging inputs to
trusted sources and investigate a tested update of the packaging dependency
chain before distributing desktop artifacts.

The moderate findings include denial-of-service and matching issues in
`minimatch` and a range-parsing denial-of-service issue in `semver`. Triage and
update those transitive dependencies with desktop packaging tests. The audit
suggested an `electron-builder` version change for several findings, but that
suggestion was not validated here and should not be applied blindly. The
affected lockfile entries are inherited from the integrated `main`; this
feature branch does not remediate them.
