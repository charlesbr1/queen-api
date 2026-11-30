export class HeadPipelineError extends Error {
  constructor(code, message) { super(message); this.name = 'HeadPipelineError'; this.code = code; }
}
export function requireThat(value, code, message) {
  if (!value) throw new HeadPipelineError(code, message);
}
export function cancelled(signal) {
  if (signal?.aborted) throw new HeadPipelineError('CANCELLED', 'Head job cancelled');
}
// Child stderr, argv, environment, native exceptions and caller abort reasons are
// deliberately never exposed through the API or persisted in diagnostic state.
export function safeError(error) {
  return error instanceof HeadPipelineError ? error : new HeadPipelineError('IO_ERROR', 'Local operation failed');
}
