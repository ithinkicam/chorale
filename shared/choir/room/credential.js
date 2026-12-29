// What looks like a password or key is never kept where others can read it.
export const credential = [
  /-----BEGIN [A-Z ]*PRIVATE KEY/,
  /\bsk-[A-Za-z0-9_-]{16,}/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\bglpat-[A-Za-z0-9_-]{16,}/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}/,
  /\bAIza[0-9A-Za-z_-]{30,}/,
  /\b(?:npm|hf)_[A-Za-z0-9]{30,}/,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+/,
  /\bBearer\s+[A-Za-z0-9._~+/-]{20,}/i,
  /(?:password|passwd|pwd)\s*=\s*\S{4,}|(?:password|passwd)\s*:\s*\S{6,}/i,
  /(?:secret|token|api[_-]?key)\s*=\s*\S{8,}|(?:secret|api[_-]?key)\s*:\s*\S{8,}/i,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s/@:]+:[^\s/@]+@/i,
];
