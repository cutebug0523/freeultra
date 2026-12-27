import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export function stripBom(str) {
  return typeof str === 'string' ? str.replace(/^\uFEFF/, '') : '';
}

export function rejectSymlink(filePath) {
  try {
    if (fs.lstatSync(filePath).isSymbolicLink()) {
      const err = new Error(`Refusing symlink path: ${filePath}`);
      err.code = 'ULTRACODE_SYMLINK';
      throw err;
    }
  } catch (e) {
    if (e && e.code === 'ENOENT') return;
    throw e;
  }
}

export function safeReadText(filePath) {
  try {
    rejectSymlink(filePath);
    return stripBom(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

export function safeReadJson(filePath) {
  const txt = safeReadText(filePath);
  if (!txt) return null;
  try {
    return JSON.parse(txt);
  } catch {
    return null;
  }
}

export function atomicWriteText(filePath, text, mode = 0o600) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  rejectSymlink(filePath);
  const tmp = path.join(
    dir,
    `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
  );
  const fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, mode);
  try {
    fs.writeSync(fd, text, null, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, filePath);
}

export function atomicWriteJson(filePath, obj, mode = 0o600) {
  atomicWriteText(filePath, JSON.stringify(obj, null, 2) + '\n', mode);
}
