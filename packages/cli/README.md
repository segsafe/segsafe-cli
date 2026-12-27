# segsafe-cli

Offline, zero-runtime-dependency HL7 v2 de-identification CLI with a bundled US HIPAA baseline policy.

- **Zero egress:** no network calls, telemetry, or dynamic downloads.
- **Zero runtime dependencies:** uses only Node.js built-in modules.
- **Closed policy surface:** always applies the bundled `hipaa-baseline` policy (`"jurisdiction": "US"`).
- **Deterministic output:** optional `--reference-year <YYYY>` makes repeated runs identical.

Requires Node.js `>=22.0.0`.

## Install

```bash
npm install -g segsafe-cli
```

Or run from a checkout after building:

```bash
npm install
npm run build
npm link --workspace=packages/cli
```

### If `npm link` fails with a permission error

If npm's global prefix is owned by `root` (for example `/usr`), `npm link` fails with `EACCES`. Configure a user-owned npm prefix instead of using `sudo`:

```bash
mkdir -p "$HOME/.npm-global"
npm config set prefix "$HOME/.npm-global"
export PATH="$HOME/.npm-global/bin:$PATH"
npm link --workspace=packages/cli
```

To make the change persistent, add the `PATH` export to your shell profile, for example:

```bash
echo 'export PATH="$HOME/.npm-global/bin:$PATH"' >> "$HOME/.bashrc"
```

Use `$HOME/.zshrc` for zsh. Then open a new shell or reload your profile.

You can also skip `npm link` and run the built CLI directly from the repository root:

```bash
node packages/cli/dist/segsafe-cli.js synth --count 1
```

Or use an absolute path from any directory:

```bash
node "$HOME/path/to/segsafe-cli/packages/cli/dist/segsafe-cli.js" synth --count 1
```

## Commands

### `scrub`

```bash
segsafe-cli scrub <input|-> [--out <file> | --out-dir <dir>] [--reference-year <YYYY>] [--json]
```

De-identifies one file, standard input (`-`), or a directory of top-level `.hl7`/`.txt` files.

- Follows the bundled `hipaa-baseline.json` policy (US HIPAA baseline, `"jurisdiction": "US"`).
- Directory input requires `--out-dir` and processes files in lexicographical order.
- `--reference-year` sets the year used when shifting dates (default: `2000`).
- `--out` writes the scrubbed payload to a file; `--out-dir` writes `basename` into a directory.
- `--json` prints a machine-readable report including `output` and `metrics` (`rulesFired`, `obxRedactions`, `unmappedZSegments`, `warnings`).

Examples:

```bash
segsafe-cli scrub patient.hl7 --out patient.deid.hl7
segsafe-cli scrub inbox/ --out-dir deidentified/ --reference-year 2030
cat message.hl7 | segsafe-cli scrub - --json
```

### `validate`

```bash
segsafe-cli validate <input|-> [--json]
```

Validates HL7 v2 structural syntax (MSH header, delimiters, encoding characters, segment identifiers). Exits `0` when valid and `1` when invalid.

Validation rules:

- Input must be non-empty and contain at least one MSH-delimited message.
- Each message must start with an `MSH` segment.
- `MSH-1` field separator must exist and must not be alphanumeric or whitespace.
- `MSH-2` encoding characters must be at least four characters long.
- `MSH-9` message type is required.
- `MSH-12` version is required.
- Body segment identifiers must match `[A-Z][A-Z0-9]{2}`.
- Body segments must not contain another `MSH` segment.
- Body segments must use the field separator declared by `MSH-1`.

Warnings (reported but do not affect the exit code):

- `MSH-9` message type has no trigger event (missing component separator).
- `MSH-10` message control ID is empty.

Validation checks syntax only and does not validate policy signatures or de-identification content. Use `--json` for machine-readable `valid`, `messageCount`, `errors`, and `warnings` fields.

### `synth`

```bash
segsafe-cli synth --count <1-5> [--out <file>]
```

Emits 1–5 standalone synthetic `ADT^A01` / `ORU^R01` fixtures containing no real patient data. Fixtures alternate by position: odd-numbered fixtures (1, 3, 5) are `ADT^A01`, and even-numbered fixtures (2, 4) are `ORU^R01`. Use them for smoke tests:

```bash
segsafe-cli synth --count 2 --out fixtures.hl7
segsafe-cli validate fixtures.hl7
segsafe-cli scrub fixtures.hl7 --out fixtures.deid.hl7
```

#### `ADT^A01` fixture contents

A synthetic inpatient admission message with these segments:

- **`MSH`** — HL7 `2.5.1` header with synthetic sending/receiving applications and facilities, timestamp `20240115093000`, and control ID `SYNTH-XX-ADT`.
- **`EVN`** — event type `A01` with the same event timestamp.
- **`PID`** — synthetic patient including MRN `SYNTH-MRN-000N`, name `SYNTHETIC^PATIENTN`, date of birth `19800101`, sex `F`, address `123 SYNTHETIC ST^^SYNTH CITY^CA^99999^USA`, phone `555-010-1001`, marital status `S`, account number `SYNTH-ACCT-000N`, SSN `123-45-6789`, driver's license `SYNTH-LICENSE-0001`, birth place `SYNTH PLACE`, and last-updated timestamp `20240115093000`.
- **`PV1`** — inpatient encounter including patient class `I`, location `SYNTH WARD^101^A`, admission type `E`, pre-admit number `SYNTH-PREADMIT-0001`, provider `PROVIDER^SYNTH^A`, visit number `SYNTH-VISIT-0001`, admit timestamp `20240115093000`, and discharge timestamp `20240116093000`.
- **`NK1`** — synthetic next of kin including name `RELATIVE^SYNTHETIC`, relationship `SPO`, address `456 SYNTHETIC AVE^^SYNTH CITY^CA^99999^USA`, phone `555-010-2002`, start date `20240115093000`, organization `SYNTH ORGANIZATION`, and date of birth `19750101`.

#### `ORU^R01` fixture contents

A synthetic observation result message with these segments:

- **`MSH`** — HL7 `2.5.1` header with synthetic sending/receiving applications and facilities, timestamp `20240115100000`, and control ID `SYNTH-XX-ORU`.
- **`PID`** — the same synthetic patient fields used by the `ADT^A01` fixture.
- **`ORC`** — order control `RE`, placer order number `SYNTH-ORDER-N`, filler order number `SYNTH-FILLER-N`, and transaction timestamp `20240115100000`.
- **`OBR`** — observation request with the same order and filler numbers, panel `SYNTH-PANEL^SYNTH PANEL^LN`, observation timestamp `20240115100000`, and observation end timestamp `20240115100000`.
- **`OBX` (numeric)** — value type `NM`, observation `SYNTH-HGB^HEMOGLOBIN^LN`, value `13.5`, unit `g/dL`, reference range `12.0-16.0`, abnormal flag `N`, result status `F`, and observation timestamp `20240115100000`.
- **`OBX` (text)** — value type `TX`, observation `SYNTH-NOTE^SYNTHETIC NOTE^LN`, free-text value `Synthetic free-text note with no real patient information.`, result status `F`, and observation timestamp `20240115100000`.
- **`NTE`** — comment with source `L` and text `Synthetic comment for de-identification testing.`

All values are synthetic. Scrubbing redacts the patient identifiers, addresses, phone numbers, names, and free-text values, shifts the dates to the reference year, and preserves the numeric OBX value.

## Exit codes

| Code | Meaning |
| :--- | :--- |
| `0` | Success |
| `1` | Validation or processing error |
| `2` | Invalid CLI arguments or conflicting flags |

## Guardrails

- `npm run guard` — runs the core import-boundary check and the repository leakage check.
- `npm run guard:imports` — verifies `packages/core/src` has no `node:*` imports and does not reference `process`.
- `npm run guard:leakage` — scans repository files for forbidden references.
- `npm run pack:audit` — runs `npm pack --dry-run --workspace=packages/cli` to verify the published tarball includes only the allowed files (`dist/`, `README.md`, `LICENSE`, and `package.json`).

## License

Apache-2.0. See [LICENSE](./LICENSE).
