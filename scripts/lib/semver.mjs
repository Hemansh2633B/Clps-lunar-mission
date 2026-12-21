// SemVer 2.0.0: numeric core and numeric prerelease identifiers cannot have
// leading zeros; build identifiers may. Build metadata does not affect identity
// matching: the export must still equal package.json byte-for-byte.
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
export function isSemVer(value) { return typeof value === 'string' && SEMVER.test(value); }
