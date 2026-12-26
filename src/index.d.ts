export type IssueLevel = 'error' | 'warning' | 'info';

export interface Issue {
  level: IssueLevel;
  /** Stable identifier of the check, e.g. "updates-url-mismatch". */
  id: string;
  message: string;
  fix?: string;
  /**
   * Project-relative file (with the platform's path separator), sometimes with ":line".
   * With `resolve`, a finding about the evaluated config has "expo config" here.
   */
  file?: string;
}

export interface CheckInfo {
  /** The file the config was read from, or "expo config" with `resolve`. */
  configSource: string | null;
  /**
   * "full": the config that was checked is the real one.
   * "partial": a dynamic app.config.js / .ts exists and was not evaluated.
   * "none": nothing could be checked.
   */
  coverage: 'full' | 'partial' | 'none';
  projectId?: unknown;
  slug?: unknown;
  owner?: unknown;
  iosNative?: {
    file: string;
    ids: string[];
    /** Version(s) the app target(s) ship with: Info.plist CFBundleShortVersionString, else MARKETING_VERSION. */
    versions: string[];
    /** Where each version was read from. */
    versionSources?: { version: string; file: string; key: 'CFBundleShortVersionString' | 'MARKETING_VERSION' }[];
    [key: string]: unknown;
  };
  androidNative?: { file: string; appId: string | null; versionName: string | null; [key: string]: unknown };
}

export interface CheckOptions {
  /** Evaluate app.config.js / app.config.ts with the project's own Expo CLI. Runs project code. */
  resolve?: boolean;
}

export interface CheckResult {
  info: CheckInfo;
  issues: Issue[];
}

/** Run every check on an Expo project folder. Throws if `resolve` could not run. */
export function runChecks(dir: string, opts?: CheckOptions): CheckResult;

export function loadAppConfig(dir: string, opts?: CheckOptions): {
  config: Record<string, unknown> | null;
  source: string | null;
  dynamic: string | undefined;
  hasExpoKey: boolean;
};

/** Thrown by loadAppConfig for an app config file that is broken or not an object. */
export class ConfigFileError extends Error {
  constructor(file: string, message: string);
  file: string;
}
