import { readFile } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const ZIP64_MAGIC_16 = 0xffff;
const ZIP64_MAGIC_32 = 0xffffffff;
const MAX_ENTRIES = 100_000;
const MAX_ENTRY_BYTES = 64 * 1024 * 1024;

export async function readZipArchive(filePath) {
  const buffer = await readFile(filePath);
  const entries = readCentralDirectory(buffer);
  return {
    filePath,
    size: buffer.length,
    bytes: buffer,
    entries,
    readEntry(name) {
      const entry = entries.find((item) => item.name === name);
      if (!entry) return null;
      return readEntryContent(buffer, entry);
    }
  };
}

function readCentralDirectory(buffer) {
  const eocdOffset = findEndOfCentralDirectory(buffer);
  if (eocdOffset < 0) throw new Error('invalid APK: ZIP end record not found');
  const entryCount = buffer.readUInt16LE(eocdOffset + 10);
  const directorySize = buffer.readUInt32LE(eocdOffset + 12);
  const directoryOffset = buffer.readUInt32LE(eocdOffset + 16);
  if (entryCount === ZIP64_MAGIC_16 || directorySize === ZIP64_MAGIC_32 || directoryOffset === ZIP64_MAGIC_32) {
    throw new Error('unsupported APK: ZIP64 archives are not supported');
  }
  if (entryCount > MAX_ENTRIES) throw new Error(`APK has too many ZIP entries (${entryCount})`);
  if (directoryOffset + directorySize > buffer.length) throw new Error('invalid APK: ZIP central directory is truncated');
  const entries = [];
  let offset = directoryOffset;
  while (offset < directoryOffset + directorySize && entries.length < entryCount) {
    if (offset + 46 > directoryOffset + directorySize) throw new Error('invalid APK: truncated ZIP central directory entry');
    if (buffer.readUInt32LE(offset) !== CENTRAL_SIGNATURE) throw new Error('invalid APK: malformed ZIP entry');
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const next = offset + 46 + nameLength + extraLength + commentLength;
    if (next > directoryOffset + directorySize) throw new Error('invalid APK: truncated ZIP entry name');
    const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');
    entries.push({ name, method, compressedSize, uncompressedSize, localOffset, isDirectory: name.endsWith('/') });
    offset = next;
  }
  if (entries.length !== entryCount || offset !== directoryOffset + directorySize) throw new Error('invalid APK: inconsistent ZIP central directory');
  return entries;
}

function findEndOfCentralDirectory(buffer) {
  const start = Math.max(0, buffer.length - 65_557);
  for (let offset = buffer.length - 22; offset >= start; offset -= 1) {
    if (buffer.readUInt32LE(offset) === EOCD_SIGNATURE) return offset;
  }
  return -1;
}

function readEntryContent(buffer, entry) {
  if (entry.uncompressedSize > MAX_ENTRY_BYTES) throw new Error(`APK entry is too large to inspect: ${entry.name}`);
  if (entry.localOffset + 30 > buffer.length || buffer.readUInt32LE(entry.localOffset) !== LOCAL_SIGNATURE) {
    throw new Error(`invalid APK: local ZIP entry missing for ${entry.name}`);
  }
  const nameLength = buffer.readUInt16LE(entry.localOffset + 26);
  const extraLength = buffer.readUInt16LE(entry.localOffset + 28);
  const start = entry.localOffset + 30 + nameLength + extraLength;
  const compressed = buffer.subarray(start, start + entry.compressedSize);
  if (compressed.length !== entry.compressedSize) throw new Error(`invalid APK: truncated entry ${entry.name}`);
  if (entry.method === 0) return Buffer.from(compressed);
  if (entry.method === 8) return inflateRawSync(compressed, { maxOutputLength: MAX_ENTRY_BYTES });
  throw new Error(`unsupported ZIP compression method ${entry.method} for ${entry.name}`);
}
