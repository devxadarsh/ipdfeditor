import { Injectable } from '@angular/core';

export type SignatureIntegrity = 'valid' | 'invalid' | 'unsupported';
export type SignatureTrust = 'not-evaluated';

export interface SignatureDetails {
  readonly signerName?: string;
  readonly signerOrganization?: string;
  readonly signerEmail?: string;
  readonly signingTime?: Date;
  readonly reason?: string;
  readonly location?: string;
  readonly contactInfo?: string;
  readonly filter?: string;
  readonly subFilter?: string;
  readonly digestAlgorithm?: string;
  readonly signatureAlgorithm?: string;
  readonly byteRange: number[];
  readonly sha256Calculated: string;
  readonly sha256Embedded?: string;
  readonly integrity: SignatureIntegrity;
  readonly certificateTrust: SignatureTrust;
  readonly verificationMethod: 'pkcs7' | 'digest-only';
  readonly isValid: boolean;
  readonly isTampered: boolean;
  readonly hasSubsequentUpdates: boolean;
  readonly summary: string;
}

export interface SignatureVerificationResult {
  readonly hasSignature: boolean;
  readonly signatureCount: number;
  readonly signatures: SignatureDetails[];
  readonly overallStatus: 'valid' | 'tampered' | 'unsupported' | 'unsigned';
  readonly message: string;
}

interface Pkcs7Verification {
  readonly supported: boolean;
  readonly integrity: SignatureIntegrity;
  readonly certificateTrust: SignatureTrust;
  readonly signerName?: string;
  readonly signerOrganization?: string;
  readonly signerEmail?: string;
  readonly signingTime?: Date;
  readonly digestAlgorithm?: string;
  readonly signatureAlgorithm?: string;
  readonly embeddedDigestHex?: string;
  readonly message: string;
}

const OID_CONTENT_TYPE = '1.2.840.113549.1.9.3';
const OID_MESSAGE_DIGEST = '1.2.840.113549.1.9.4';
const OID_SIGNING_TIME = '1.2.840.113549.1.9.5';

const RSA_PKCS1_SIGNATURE_NAMES = new Set([
  // PKCS#7 SignerInfo usually names only the key algorithm here; the hash is
  // carried by the separate digestAlgorithm field.
  'rsaEncryption',
  'md5WithRSAEncryption',
  'sha1WithRSAEncryption',
  'sha224WithRSAEncryption',
  'sha256WithRSAEncryption',
  'sha384WithRSAEncryption',
  'sha512WithRSAEncryption',
]);

@Injectable({ providedIn: 'root' })
export class PdfSignatureVerifierService {
  /**
   * Scans a PDF file's raw bytes for digital signatures and verifies their
   * ByteRange, PKCS#7 signature, and signed content digest locally.
   *
   * Certificate chain trust and revocation are deliberately not evaluated:
   * no trust store or network access is available in a privacy-first,
   * client-side app. The UI must present that limitation explicitly.
   */
  async verifySignatures(pdfBytes: Uint8Array): Promise<SignatureVerificationResult> {
    if (!pdfBytes || pdfBytes.byteLength === 0) {
      return {
        hasSignature: false,
        signatureCount: 0,
        signatures: [],
        overallStatus: 'unsigned',
        message: 'No PDF data provided.',
      };
    }

    try {
      const signatureBlocks = this.extractSignatureBlocks(pdfBytes);
      if (signatureBlocks.length === 0) {
        return {
          hasSignature: false,
          signatureCount: 0,
          signatures: [],
          overallStatus: 'unsigned',
          message: 'No cryptographic digital signatures found in this document.',
        };
      }

      const verifiedSignatures: SignatureDetails[] = [];
      for (const block of signatureBlocks) {
        verifiedSignatures.push(
          await this.verifySingleSignature(pdfBytes, block),
        );
      }

      const anyTampered = verifiedSignatures.some(
        (signature) => signature.integrity === 'invalid',
      );
      const allValid = verifiedSignatures.every(
        (signature) => signature.integrity === 'valid',
      );
      const hasUnsupported = verifiedSignatures.some(
        (signature) => signature.integrity === 'unsupported',
      );

      let overallStatus: SignatureVerificationResult['overallStatus'];
      let message: string;

      if (anyTampered) {
        overallStatus = 'tampered';
        message =
          'Signature verification failed. The document or signature data has been modified.';
      } else if (allValid) {
        overallStatus = 'valid';
        message =
          'Signature integrity verified. Certificate trust and revocation were not evaluated offline.';
      } else if (hasUnsupported) {
        overallStatus = 'unsupported';
        message =
          'A signature was found, but this browser could not fully verify its algorithm. Integrity was not confirmed.';
      } else {
        overallStatus = 'unsupported';
        message = 'The signature could not be verified.';
      }

      return {
        hasSignature: true,
        signatureCount: verifiedSignatures.length,
        signatures: verifiedSignatures,
        overallStatus,
        message,
      };
    } catch (err) {
      console.error('[PdfSignatureVerifierService] Verification error:', err);
      return {
        hasSignature: false,
        signatureCount: 0,
        signatures: [],
        overallStatus: 'unsigned',
        message:
          err instanceof Error
            ? err.message
            : 'Error during signature verification.',
      };
    }
  }

  /**
   * Scans PDF buffer for /ByteRange [ ... ] and /Contents < ... > signatures.
   */
  private extractSignatureBlocks(
    bytes: Uint8Array,
  ): Array<{ byteRange: number[]; contentsHex: string; rawDict: string }> {
    const latinText = this.bytesToLatin1(bytes);
    const results: Array<{
      byteRange: number[];
      contentsHex: string;
      rawDict: string;
    }> = [];

    const byteRangeRegex = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g;
    let match: RegExpExecArray | null;

    while ((match = byteRangeRegex.exec(latinText)) !== null) {
      const offset1 = parseInt(match[1], 10);
      const len1 = parseInt(match[2], 10);
      const offset2 = parseInt(match[3], 10);
      const len2 = parseInt(match[4], 10);
      const byteRange = [offset1, len1, offset2, len2];

      const dictStart = latinText.lastIndexOf('<<', match.index);
      const dictEnd = latinText.indexOf('>>', match.index);
      const rawDict =
        dictStart !== -1 && dictEnd !== -1
          ? latinText.substring(dictStart, dictEnd + 2)
          : '';

      let contentsHex = '';
      const contentsMatch = /\/Contents\s*<([0-9a-fA-F\s]+)>/i.exec(rawDict);
      if (contentsMatch) {
        contentsHex = contentsMatch[1].replace(/\s+/g, '');
      } else {
        const widerMatch = /\/Contents\s*<([0-9a-fA-F\s]+)>/i.exec(
          latinText.substring(
            Math.max(0, match.index - 65536),
            Math.min(latinText.length, match.index + 65536),
          ),
        );
        if (widerMatch) {
          contentsHex = widerMatch[1].replace(/\s+/g, '');
        }
      }

      if (contentsHex) {
        results.push({ byteRange, contentsHex, rawDict });
      }
    }

    return results;
  }

  private async verifySingleSignature(
    pdfBytes: Uint8Array,
    block: { byteRange: number[]; contentsHex: string; rawDict: string },
  ): Promise<SignatureDetails> {
    const [offset1, len1, offset2, len2] = block.byteRange;
    const totalCovered = offset2 + len2;
    const hasSubsequentUpdates = pdfBytes.byteLength > totalCovered;

    if (
      offset1 < 0 ||
      len1 < 0 ||
      offset2 < 0 ||
      len2 < 0 ||
      totalCovered > pdfBytes.byteLength
    ) {
      return {
        byteRange: block.byteRange,
        sha256Calculated: '',
        integrity: 'invalid',
        certificateTrust: 'not-evaluated',
        verificationMethod: 'digest-only',
        isValid: false,
        isTampered: true,
        hasSubsequentUpdates,
        summary: 'Invalid ByteRange offsets (out of file bounds).',
      };
    }

    const chunk1 = pdfBytes.subarray(offset1, offset1 + len1);
    const chunk2 = pdfBytes.subarray(offset2, offset2 + len2);
    const signedData = new Uint8Array(len1 + len2);
    signedData.set(chunk1, 0);
    signedData.set(chunk2, len1);

    const [sha256Buf, sha384Buf, sha512Buf, sha1Buf] = await Promise.all([
      crypto.subtle.digest('SHA-256', signedData.buffer as ArrayBuffer),
      crypto.subtle.digest('SHA-384', signedData.buffer as ArrayBuffer),
      crypto.subtle.digest('SHA-512', signedData.buffer as ArrayBuffer),
      crypto.subtle.digest('SHA-1', signedData.buffer as ArrayBuffer),
    ]);

    const sha256Calculated = this.bufferToHex(new Uint8Array(sha256Buf));
    const sha384Calculated = this.bufferToHex(new Uint8Array(sha384Buf));
    const sha512Calculated = this.bufferToHex(new Uint8Array(sha512Buf));
    const sha1Calculated = this.bufferToHex(new Uint8Array(sha1Buf));

    const dict = block.rawDict;
    const reason = this.extractPdfString(dict, '/Reason');
    const location = this.extractPdfString(dict, '/Location');
    const contactInfo = this.extractPdfString(dict, '/ContactInfo');
    const filter = this.extractPdfName(dict, '/Filter');
    const subFilter = this.extractPdfName(dict, '/SubFilter');
    const pdfSigningTime = this.extractPdfDate(dict, '/M');

    const pkcs7 = await this.verifyPkcs7(block.contentsHex, signedData);

    if (pkcs7) {
      return {
        signerName:
          pkcs7.signerName ||
          this.extractSignerFromHex(block.contentsHex) ||
          'Digital Signer',
        signerOrganization: pkcs7.signerOrganization,
        signerEmail: pkcs7.signerEmail,
        signingTime: pdfSigningTime || pkcs7.signingTime,
        reason,
        location,
        contactInfo,
        filter,
        subFilter,
        digestAlgorithm: pkcs7.digestAlgorithm,
        signatureAlgorithm: pkcs7.signatureAlgorithm,
        byteRange: block.byteRange,
        sha256Calculated,
        sha256Embedded: pkcs7.embeddedDigestHex,
        integrity: pkcs7.integrity,
        certificateTrust: 'not-evaluated',
        verificationMethod: 'pkcs7',
        isValid: pkcs7.integrity === 'valid',
        isTampered: pkcs7.integrity === 'invalid',
        hasSubsequentUpdates,
        summary: pkcs7.message,
      };
    }

    // Integrity-only fallback: the PKCS#7 container could not be parsed. We can
    // report whether a matching digest appears in the container, but this must
    // never be presented as cryptographic authenticity.
    const digestInfo = this.inspectPkcs7Digest(
      block.contentsHex,
      sha256Calculated,
      sha384Calculated,
      sha512Calculated,
      sha1Calculated,
    );

    return {
      signerName: this.extractSignerFromHex(block.contentsHex) || 'Digital Signer',
      signingTime: pdfSigningTime,
      reason,
      location,
      contactInfo,
      filter,
      subFilter,
      digestAlgorithm: digestInfo.digestAlgorithm,
      byteRange: block.byteRange,
      sha256Calculated,
      sha256Embedded: digestInfo.embeddedDigest,
      integrity: 'unsupported',
      certificateTrust: 'not-evaluated',
      verificationMethod: 'digest-only',
      isValid: false,
      isTampered: false,
      hasSubsequentUpdates,
      summary:
        digestInfo.matchesDigest
          ? 'A matching digest is present, but the PKCS#7 signature could not be fully verified. Integrity is unconfirmed.'
          : 'The PKCS#7 container could not be parsed or verified. Integrity is unconfirmed.',
    };
  }

  /**
   * Parses the PDF /Contents PKCS#7 SignedData and verifies:
   * 1. the signature over the DER-encoded signed attributes, and
   * 2. the signed messageDigest attribute against the PDF ByteRange.
   */
  private async verifyPkcs7(
    contentsHex: string,
    signedData: Uint8Array,
  ): Promise<Pkcs7Verification | null> {
    let forge: any;
    try {
      const mod: any = await import('node-forge');
      forge = mod?.default ?? mod;
    } catch (err) {
      console.warn('[PdfSignatureVerifierService] node-forge unavailable:', err);
      return null;
    }

    let message: any;
    let rawCapture: any;
    try {
      const derBytes = forge.util.hexToBytes(contentsHex);
      const asn1 = forge.asn1.fromDer(derBytes, {
        strict: false,
        parseAllBytes: false,
      });
      message = forge.pkcs7.messageFromAsn1(asn1);
      rawCapture = message?.rawCapture;
    } catch (err) {
      console.warn('[PdfSignatureVerifierService] PKCS#7 parse failed:', err);
      return null;
    }

    if (!rawCapture) {
      return null;
    }

    const digestOid =
      typeof rawCapture.digestAlgorithm === 'string'
        ? forge.asn1.derToOid(rawCapture.digestAlgorithm)
        : undefined;
    const digestName = digestOid ? forge.pki.oids[digestOid] : undefined;
    const digestFactory = digestName ? forge.md[digestName] : undefined;

    if (!digestOid || !digestFactory) {
      return {
        supported: false,
        integrity: 'unsupported',
        certificateTrust: 'not-evaluated',
        digestAlgorithm: digestOid || 'Unknown',
        message:
          'The signature uses a digest algorithm this offline verifier does not support.',
      };
    }

    const attributes = rawCapture.authenticatedAttributes;
    if (!Array.isArray(attributes) || attributes.length === 0) {
      return {
        supported: false,
        integrity: 'unsupported',
        certificateTrust: 'not-evaluated',
        digestAlgorithm: this.formatDigestName(digestName),
        message:
          'The signature does not contain signed attributes, so it cannot be verified safely.',
      };
    }

    const signatureAlgorithm = this.extractSignatureAlgorithm(forge, rawCapture);
    if (
      signatureAlgorithm?.name &&
      !RSA_PKCS1_SIGNATURE_NAMES.has(signatureAlgorithm.name)
    ) {
      return {
        supported: false,
        integrity: 'unsupported',
        certificateTrust: 'not-evaluated',
        digestAlgorithm: this.formatDigestName(digestName),
        signatureAlgorithm: signatureAlgorithm.display,
        message:
          `The signature algorithm (${signatureAlgorithm.display}) is not supported by this offline verifier.`,
      };
    }

    const signedAttrsDer = forge.asn1
      .toDer(
        forge.asn1.create(
          forge.asn1.Class.UNIVERSAL,
          forge.asn1.Type.SET,
          true,
          attributes,
        ),
      )
      .getBytes();

    const attrsDigest = digestFactory.create();
    attrsDigest.update(signedAttrsDer);
    const attrsDigestBytes = attrsDigest.digest().getBytes();

    const certificates = Array.isArray(message.certificates)
      ? message.certificates
      : [];
    const rsaCertificates = certificates.filter(
      (cert: any) => cert?.publicKey?.n && cert?.publicKey?.e,
    );

    if (certificates.length > 0 && rsaCertificates.length === 0) {
      return {
        supported: false,
        integrity: 'unsupported',
        certificateTrust: 'not-evaluated',
        digestAlgorithm: this.formatDigestName(digestName),
        signatureAlgorithm: signatureAlgorithm?.display,
        message:
          'The embedded signer certificate uses a key type this offline verifier does not support.',
      };
    }

    let verifiedCertificate: any = null;
    for (const cert of rsaCertificates) {
      try {
        if (cert.publicKey.verify(attrsDigestBytes, rawCapture.signature)) {
          verifiedCertificate = cert;
          break;
        }
      } catch {
        // Malformed signature or unsupported padding; try the next certificate.
      }
    }

    if (!verifiedCertificate) {
      return {
        supported: true,
        integrity: rsaCertificates.length ? 'invalid' : 'unsupported',
        certificateTrust: 'not-evaluated',
        digestAlgorithm: this.formatDigestName(digestName),
        signatureAlgorithm: signatureAlgorithm?.display,
        message: rsaCertificates.length
          ? 'The signature does not match the embedded signer certificate.'
          : 'The signer certificate is not embedded in this document, so the signature cannot be verified.',
      };
    }

    const messageDigestAttr = this.findAttribute(
      forge,
      attributes,
      OID_MESSAGE_DIGEST,
    );
    const embeddedDigestHex = messageDigestAttr
      ? forge.util.bytesToHex(messageDigestAttr.value)
      : undefined;

    const contentDigest = digestFactory.create();
    contentDigest.update(this.uint8ToBinaryString(signedData));
    const calculatedContentDigestHex = contentDigest.digest().toHex();

    const contentMatches =
      embeddedDigestHex !== undefined
        ? embeddedDigestHex.toLowerCase() ===
          calculatedContentDigestHex.toLowerCase()
        : false;

    const signingTimeAttr = this.findAttribute(
      forge,
      attributes,
      OID_SIGNING_TIME,
    );
    const signingTime = signingTimeAttr
      ? this.parseSigningTime(forge, signingTimeAttr)
      : undefined;

    const subject = verifiedCertificate.subject;
    const signerName =
      this.getDistinguishedNameField(subject, 'CN') ||
      this.getDistinguishedNameField(subject, 'commonName');
    const signerOrganization =
      this.getDistinguishedNameField(subject, 'O') ||
      this.getDistinguishedNameField(subject, 'organizationName');
    const signerEmail =
      this.getDistinguishedNameField(subject, 'E') ||
      this.getDistinguishedNameField(subject, 'emailAddress');

    const integrity: SignatureIntegrity = contentMatches ? 'valid' : 'invalid';

    return {
      supported: true,
      integrity,
      certificateTrust: 'not-evaluated',
      signerName,
      signerOrganization,
      signerEmail,
      signingTime,
      digestAlgorithm: this.formatDigestName(digestName),
      signatureAlgorithm: signatureAlgorithm?.display,
      embeddedDigestHex,
      message: contentMatches
        ? 'Signature and signed document digest are valid. Certificate trust and revocation were not evaluated offline.'
        : 'The signed document digest does not match the PDF content. The document has been modified after signing.',
    };
  }

  private extractSignatureAlgorithm(
    forge: any,
    rawCapture: any,
  ): { name: string; display: string } | undefined {
    try {
      const algorithmNodes = Array.isArray(rawCapture.signatureAlgorithm)
        ? rawCapture.signatureAlgorithm
        : [];
      const oidNode = algorithmNodes.find(
        (node: any) => node?.type === forge.asn1.Type.OID,
      );
      if (!oidNode?.value) {
        return undefined;
      }
      const oid = forge.asn1.derToOid(oidNode.value);
      const name = forge.pki.oids[oid] || oid;
      return { name, display: this.formatOidName(name) };
    } catch {
      return undefined;
    }
  }

  private findAttribute(
    forge: any,
    attributes: any[],
    oid: string,
  ): { value: string; valueType: number } | undefined {
    for (const attr of attributes) {
      try {
        const attrOid = forge.asn1.derToOid(attr.value[0].value);
        if (attrOid !== oid) {
          continue;
        }
        const valueNode = attr.value?.[1]?.value?.[0];
        if (valueNode) {
          return { value: valueNode.value, valueType: valueNode.type };
        }
      } catch {
        // Ignore malformed attributes and keep scanning.
      }
    }
    return undefined;
  }

  private parseSigningTime(
    forge: any,
    attr: { value: string; valueType: number },
  ): Date | undefined {
    try {
      if (attr.valueType === forge.asn1.Type.UTCTIME) {
        return forge.asn1.utcTimeToDate(attr.value);
      }
      if (attr.valueType === forge.asn1.Type.GENERALIZEDTIME) {
        return forge.asn1.generalizedTimeToDate(attr.value);
      }
      const parsed = new Date(attr.value);
      return isNaN(parsed.getTime()) ? undefined : parsed;
    } catch {
      return undefined;
    }
  }

  private getDistinguishedNameField(
    subject: any,
    field: string,
  ): string | undefined {
    try {
      return subject?.getField?.(field)?.value || undefined;
    } catch {
      return undefined;
    }
  }

  private formatDigestName(name: string | undefined): string | undefined {
    if (!name) return undefined;
    return name.toUpperCase().replace(/^SHA(\d)/, 'SHA-$1');
  }

  private formatOidName(name: string): string {
    if (!name || !/[a-z]/.test(name)) {
      return name;
    }
    return name
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/With RSA Encryption/i, ' with RSA')
      .trim();
  }

  private uint8ToBinaryString(bytes: Uint8Array): string {
    let result = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      result += String.fromCharCode(
        ...bytes.subarray(i, Math.min(i + chunkSize, bytes.length)),
      );
    }
    return result;
  }

  /**
   * Fallback check used only when the PKCS#7 container cannot be parsed.
   * It intentionally never claims authenticity.
   */
  private inspectPkcs7Digest(
    hex: string,
    sha256Calc: string,
    sha384Calc: string,
    sha512Calc: string,
    sha1Calc: string,
  ): {
    matchesDigest: boolean;
    embeddedDigest?: string;
    digestAlgorithm?: string;
  } {
    const lowerHex = hex.toLowerCase();
    const cleanSha256 = sha256Calc.toLowerCase();
    const cleanSha384 = sha384Calc.toLowerCase();
    const cleanSha512 = sha512Calc.toLowerCase();
    const cleanSha1 = sha1Calc.toLowerCase();

    const hasSha256 = lowerHex.includes(cleanSha256);
    const hasSha384 = lowerHex.includes(cleanSha384);
    const hasSha512 = lowerHex.includes(cleanSha512);
    const hasSha1 = lowerHex.includes(cleanSha1);
    const matchesDigest = hasSha256 || hasSha384 || hasSha512 || hasSha1;

    return {
      matchesDigest,
      embeddedDigest: hasSha256
        ? cleanSha256
        : hasSha384
          ? cleanSha384
          : hasSha512
            ? cleanSha512
            : hasSha1
              ? cleanSha1
              : undefined,
      digestAlgorithm: hasSha256
        ? 'SHA-256'
        : hasSha384
          ? 'SHA-384'
          : hasSha512
            ? 'SHA-512'
            : hasSha1
              ? 'SHA-1'
              : undefined,
    };
  }

  private extractSignerFromHex(hex: string): string | undefined {
    const strings = this.extractStringsFromHex(hex);
    for (const s of strings) {
      if (
        /^[A-Z][a-zA-Z\s.-]{2,40}$/.test(s) &&
        !s.includes('Adobe') &&
        !s.includes('Certificate')
      ) {
        return s;
      }
    }
    return undefined;
  }

  private extractStringsFromHex(hex: string): string[] {
    const strings: string[] = [];
    const bytes: number[] = [];
    const len = hex.length;

    for (let i = 0; i < len; i += 2) {
      bytes.push(parseInt(hex.substring(i, i + 2), 16));
    }

    let current = '';
    for (const byte of bytes) {
      if (byte >= 32 && byte <= 126) {
        current += String.fromCharCode(byte);
      } else {
        if (current.length >= 3) {
          strings.push(current);
        }
        current = '';
      }
    }
    if (current.length >= 3) {
      strings.push(current);
    }

    let bmpCurrent = '';
    for (let i = 0; i < bytes.length - 1; i += 2) {
      if (bytes[i] === 0 && bytes[i + 1] >= 32 && bytes[i + 1] <= 126) {
        bmpCurrent += String.fromCharCode(bytes[i + 1]);
      } else {
        if (bmpCurrent.length >= 3) {
          strings.push(bmpCurrent);
        }
        bmpCurrent = '';
      }
    }
    if (bmpCurrent.length >= 3) {
      strings.push(bmpCurrent);
    }

    return strings;
  }

  private extractPdfString(dict: string, key: string): string | undefined {
    const regex = new RegExp(`${key}\\s*\\(([^)]+)\\)`);
    const match = regex.exec(dict);
    return match ? match[1] : undefined;
  }

  private extractPdfName(dict: string, key: string): string | undefined {
    const regex = new RegExp(`${key}\\s*\\/([a-zA-Z0-9._]+)`);
    const match = regex.exec(dict);
    return match ? match[1] : undefined;
  }

  private extractPdfDate(dict: string, key: string): Date | undefined {
    const raw = this.extractPdfString(dict, key);
    if (!raw) return undefined;
    const cleaned = raw.replace(/^D:/, '');
    const year = parseInt(cleaned.substring(0, 4), 10);
    const month = parseInt(cleaned.substring(4, 6), 10) - 1;
    const day = parseInt(cleaned.substring(6, 8), 10) || 1;
    const hour = parseInt(cleaned.substring(8, 10), 10) || 0;
    const minute = parseInt(cleaned.substring(10, 12), 10) || 0;
    const second = parseInt(cleaned.substring(12, 14), 10) || 0;

    if (!isNaN(year) && !isNaN(month)) {
      const d = new Date(Date.UTC(year, month, day, hour, minute, second));
      return isNaN(d.getTime()) ? undefined : d;
    }
    return undefined;
  }

  private bytesToLatin1(bytes: Uint8Array): string {
    let result = '';
    const chunk = 8192;
    for (let i = 0; i < bytes.length; i += chunk) {
      result += String.fromCharCode(
        ...bytes.subarray(i, Math.min(i + chunk, bytes.length)),
      );
    }
    return result;
  }

  private bufferToHex(bytes: Uint8Array): string {
    return Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
}
