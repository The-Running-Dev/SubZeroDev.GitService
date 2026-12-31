export const PATCH_PREVIEW_BYTES = 48 * 1024;

export interface DiffPreview {
  readonly text: string;
  readonly truncated: boolean;
}

export function diffPreview(result: { readonly stdout: string; readonly stdoutTruncated?: boolean }): DiffPreview {
  return { text: result.stdout, truncated: result.stdoutTruncated === true };
}
