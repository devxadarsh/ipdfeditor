import { strFromU8, unzipSync } from 'fflate';

export type OoxmlFiles = Record<string, Uint8Array>;

export function unzipOoxml(bytes: Uint8Array): OoxmlFiles {
  try {
    return unzipSync(bytes);
  } catch {
    throw new Error('The Office file could not be opened. It may be corrupt or password-protected.');
  }
}

export function readXml(
  files: OoxmlFiles,
  path: string,
): Document | null {
  const bytes = files[path];
  if (!bytes) return null;
  const text = strFromU8(bytes);
  const document = new DOMParser().parseFromString(text, 'application/xml');
  if (document.querySelector('parsererror')) {
    return null;
  }
  return document;
}

export function readTextFile(files: OoxmlFiles, path: string): string | null {
  const bytes = files[path];
  return bytes ? strFromU8(bytes) : null;
}

export function elementsByLocalName(
  root: Document | Element,
  localName: string,
): Element[] {
  const all = root.getElementsByTagName('*');
  const result: Element[] = [];
  for (let index = 0; index < all.length; index++) {
    const element = all.item(index);
    if (element?.localName === localName) {
      result.push(element);
    }
  }
  return result;
}

export function firstByLocalName(
  root: Document | Element,
  localName: string,
): Element | null {
  const all = root.getElementsByTagName('*');
  for (let index = 0; index < all.length; index++) {
    const element = all.item(index);
    if (element?.localName === localName) {
      return element;
    }
  }
  return null;
}

export function attr(element: Element | null, localName: string): string | null {
  if (!element) return null;
  for (const attribute of Array.from(element.attributes)) {
    if (attribute.localName === localName || attribute.name === localName) {
      return attribute.value;
    }
  }
  return null;
}

export function textContent(element: Element | null): string {
  return element?.textContent ?? '';
}

export function resolveRelationshipPath(
  baseDir: string,
  target: string,
): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = `${baseDir}/${target}`.split('/');
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') stack.pop();
    else stack.push(part);
  }
  return stack.join('/');
}

export function xmlEscape(value: string): string {
  return value
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
