import type { ImportErrorCode, ImportProposal, ImportUploadKind } from './types.ts';

export interface ImportWorkerJob {
  kind: ImportUploadKind;
  bytes: Uint8Array;
}

export type ImportWorkerReply =
  | { type: 'proposal'; proposal: ImportProposal }
  | { type: 'input-error'; status: number; code: ImportErrorCode; message: string }
  | { type: 'internal-error'; stage: 'decode' | 'interpret' };

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const inputCodes = new Set<string>([
  'unsupported_file', 'legacy_office_format', 'format_mismatch', 'unsafe_document', 'encrypted_pdf',
  'encrypted_docx', 'corrupt_file', 'no_readable_text', 'input_too_large', 'invalid_input',
] satisfies ImportErrorCode[]);

export function isImportWorkerReply(value: unknown, kind: ImportUploadKind): value is ImportWorkerReply {
  if (!record(value)) return false;
  if (value.type === 'internal-error') return value.stage === 'decode' || value.stage === 'interpret';
  if (value.type === 'input-error') {
    return (value.status === 413 || value.status === 415 || value.status === 422) &&
      typeof value.code === 'string' && inputCodes.has(value.code) && typeof value.message === 'string';
  }
  const { proposal } = value;
  return value.type === 'proposal' && record(proposal) && typeof proposal.title === 'string' &&
    typeof proposal.instructions === 'string' && Array.isArray(proposal.questions) && Array.isArray(proposal.warnings) &&
    Array.isArray(proposal.unmappedBlocks) && record(proposal.source) && proposal.source.kind === kind &&
    Number.isSafeInteger(proposal.source.blockCount);
}
