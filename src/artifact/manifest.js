const RES_XML_TYPE = 0x0003;
const RES_STRING_POOL_TYPE = 0x0001;
const RES_XML_START_NAMESPACE_TYPE = 0x0100;
const RES_XML_END_NAMESPACE_TYPE = 0x0101;
const RES_XML_START_ELEMENT_TYPE = 0x0102;
const RES_XML_END_ELEMENT_TYPE = 0x0103;
const UTF8_FLAG = 0x00000100;
const NO_INDEX = 0xffffffff;
const ANDROID_URI = 'http://schemas.android.com/apk/res/android';

export function parseAndroidManifest(input) {
  const text = input.toString('utf8').trim();
  if (text.startsWith('<')) return parseTextManifest(text);
  return parseBinaryManifest(input);
}

function parseTextManifest(xml) {
  const application = attributes(firstTag(xml, 'application'));
  const usesSdk = attributes(firstTag(xml, 'uses-sdk'));
  const manifestAttributes = attributes(firstTag(xml, 'manifest'));
  const packageName = manifestAttributes.package || '';
  const permissions = [...xml.matchAll(/<uses-permission(?:-sdk-\d+)?\b([^>]*)>/g)].map((match) => {
    const attrs = attributes(match[1]);
    return attrs['android:name'] || attrs.name;
  }).filter(Boolean);
  const components = [];
  for (const type of ['activity', 'activity-alias', 'service', 'receiver', 'provider']) {
    for (const match of xml.matchAll(new RegExp(`<${type}\\b([^>]*)>`, 'g'))) components.push(component(type, attributes(match[1]), packageName));
  }
  return normalizeManifest({ packageName, manifestAttributes, application, usesSdk, permissions, components, xml });
}

function parseBinaryManifest(buffer) {
  if (buffer.readUInt16LE(0) !== RES_XML_TYPE) throw new Error('APK AndroidManifest.xml is not a supported Android binary XML file');
  const strings = readStringPool(buffer, 8);
  const namespaces = new Map();
  const result = { packageName: '', manifestAttributes: {}, application: {}, usesSdk: {}, permissions: [], components: [], xml: '' };
  let offset = 8 + buffer.readUInt32LE(12);
  const stack = [];
  const xmlLines = ['<?xml version="1.0" encoding="utf-8"?>'];
  while (offset + 8 <= buffer.length) {
    const type = buffer.readUInt16LE(offset);
    const headerSize = buffer.readUInt16LE(offset + 2);
    const size = buffer.readUInt32LE(offset + 4);
    if (size < headerSize || offset + size > buffer.length) break;
    if (type === RES_XML_START_NAMESPACE_TYPE) {
      const prefix = stringAt(strings, buffer.readUInt32LE(offset + 16));
      const uri = stringAt(strings, buffer.readUInt32LE(offset + 20));
      namespaces.set(uri, prefix);
    } else if (type === RES_XML_END_NAMESPACE_TYPE) {
      const uri = stringAt(strings, buffer.readUInt32LE(offset + 20));
      namespaces.delete(uri);
    } else if (type === RES_XML_START_ELEMENT_TYPE) {
      const name = stringAt(strings, buffer.readUInt32LE(offset + 20));
      const attributeStart = buffer.readUInt16LE(offset + 24);
      const attributeSize = buffer.readUInt16LE(offset + 26);
      const attributeCount = buffer.readUInt16LE(offset + 28);
      const attrs = {};
      for (let index = 0; index < attributeCount; index += 1) {
        const attr = offset + 16 + attributeStart + index * attributeSize;
        const namespace = stringAt(strings, buffer.readUInt32LE(attr));
        const key = stringAt(strings, buffer.readUInt32LE(attr + 4));
        const raw = buffer.readUInt32LE(attr + 8);
        const value = raw !== NO_INDEX ? stringAt(strings, raw) : typedValue(buffer, attr + 12, strings);
        attrs[namespace === ANDROID_URI || namespaces.get(namespace) === 'android' ? `android:${key}` : key] = value;
      }
      const xmlAttrs = name === 'manifest' && !Object.hasOwn(attrs, 'xmlns:android')
        ? { 'xmlns:android': ANDROID_URI, ...attrs }
        : attrs;
      xmlLines.push(`${'  '.repeat(stack.length)}<${name}${formatXmlAttributes(xmlAttrs)}>`);
      stack.push(name);
      if (name === 'manifest') { result.packageName = attrs.package || ''; result.manifestAttributes = attrs; }
      else if (name === 'application') result.application = attrs;
      else if (name === 'uses-sdk') result.usesSdk = attrs;
      else if ((name === 'uses-permission' || name.startsWith('uses-permission-sdk-')) && (attrs['android:name'] || attrs.name)) result.permissions.push(attrs['android:name'] || attrs.name);
      else if (['activity', 'activity-alias', 'service', 'receiver', 'provider'].includes(name)) result.components.push(component(name, attrs, result.packageName));
    } else if (type === RES_XML_END_ELEMENT_TYPE) {
      const name = stack.pop();
      if (name) xmlLines.push(`${'  '.repeat(stack.length)}</${name}>`);
    }
    offset += size;
  }
  result.xml = xmlLines.join('\n');
  return normalizeManifest(result);
}

function readStringPool(buffer, offset) {
  if (buffer.readUInt16LE(offset) !== RES_STRING_POOL_TYPE) throw new Error('invalid APK: manifest string pool missing');
  const headerSize = buffer.readUInt16LE(offset + 2);
  const count = buffer.readUInt32LE(offset + 8);
  const flags = buffer.readUInt32LE(offset + 16);
  const stringsStart = buffer.readUInt32LE(offset + 20);
  const offsetsStart = offset + headerSize;
  return Array.from({ length: count }, (_, index) => {
    const start = offset + stringsStart + buffer.readUInt32LE(offsetsStart + index * 4);
    return flags & UTF8_FLAG ? decodeUtf8(buffer, start) : decodeUtf16(buffer, start);
  });
}

function decodeUtf8(buffer, start) {
  let offset = start;
  const [, next] = readLength8(buffer, offset); offset = next;
  const [byteLength, contentOffset] = readLength8(buffer, offset);
  return buffer.subarray(contentOffset, contentOffset + byteLength).toString('utf8');
}

function decodeUtf16(buffer, start) {
  const [length, offset] = readLength16(buffer, start);
  return buffer.subarray(offset, offset + length * 2).toString('utf16le');
}

function readLength8(buffer, offset) {
  const first = buffer[offset];
  return first & 0x80 ? [((first & 0x7f) << 8) | buffer[offset + 1], offset + 2] : [first, offset + 1];
}

function readLength16(buffer, offset) {
  const first = buffer.readUInt16LE(offset);
  return first & 0x8000 ? [((first & 0x7fff) << 16) | buffer.readUInt16LE(offset + 2), offset + 4] : [first, offset + 2];
}

function typedValue(buffer, offset, strings) {
  const type = buffer[offset + 3];
  const value = buffer.readUInt32LE(offset + 4);
  if (type === 0x03) return stringAt(strings, value);
  if (type === 0x12) return value ? 'true' : 'false';
  if (type >= 0x10 && type <= 0x11) return String(value);
  return `0x${value.toString(16)}`;
}

function stringAt(strings, index) { return index === NO_INDEX ? '' : strings[index] || ''; }
function firstTag(xml, name) { return new RegExp(`<${name}\\b([^>]*)>`, 'i').exec(xml)?.[1] || ''; }
function attributes(source) {
  const result = {};
  for (const match of source.matchAll(/(?:android:)?([\w.-]+)\s*=\s*"([^"]*)"/g)) result[match[0].startsWith('android:') ? `android:${match[1]}` : match[1]] = match[2];
  return result;
}
function component(type, attrs, packageName) {
  const name = attrs['android:name'] || attrs.name || '';
  return { type, name: normalizeClassName(name, packageName), exported: attrs['android:exported'] || attrs.exported || null, permission: attrs['android:permission'] || attrs.permission || null, launchMode: attrs['android:launchMode'] || attrs.launchMode || null };
}
function normalizeClassName(name, packageName) {
  if (!name) return '';
  if (name.startsWith('.')) return `${packageName}${name}`;
  return name.includes('.') ? name : `${packageName}.${name}`;
}
function normalizeManifest(manifest) {
  return {
    packageName: manifest.packageName,
    versionName: manifest.manifestAttributes?.['android:versionName'] || manifest.manifestAttributes?.versionName || null,
    versionCode: manifest.manifestAttributes?.['android:versionCode'] || manifest.manifestAttributes?.versionCode || null,
    minSdk: manifest.usesSdk['android:minSdkVersion'] || manifest.usesSdk.minSdkVersion || null,
    targetSdk: manifest.usesSdk['android:targetSdkVersion'] || manifest.usesSdk.targetSdkVersion || null,
    application: manifest.application,
    permissions: [...new Set(manifest.permissions)].sort(),
    components: manifest.components,
    xml: manifest.xml
  };
}
function formatXmlAttributes(attrs) { return Object.entries(attrs).map(([key, value]) => ` ${key}="${escapeXml(value)}"`).join(''); }
function escapeXml(value) { return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[char])); }
