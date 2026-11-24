import { TestBed } from '@angular/core/testing';
import * as forge from 'node-forge';
import { PdfSignatureVerifierService } from './pdf-signature-verifier.service';

interface SignedFixture {
  readonly pdf: Uint8Array;
  readonly payloadLength: number;
}

function createSignedFixture(payload: string): SignedFixture {
  const keys = forge.pki.rsa.generateKeyPair(1024);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date();
  cert.validity.notAfter = new Date(Date.now() + 24 * 60 * 60 * 1000);

  const attributes = [{ name: 'commonName', value: 'Test Signer' }];
  cert.setSubject(attributes);
  cert.setIssuer(attributes);
  cert.sign(keys.privateKey, forge.md.sha256.create());

  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(payload);
  p7.addCertificate(cert);
  p7.addSigner({
    key: keys.privateKey,
    certificate: cert,
    digestAlgorithm: forge.pki.oids['sha256'],
    authenticatedAttributes: [
      { type: forge.pki.oids['contentType'], value: forge.pki.oids['data'] },
      { type: forge.pki.oids['messageDigest'] },
      {
        type: forge.pki.oids['signingTime'],
        value: new Date() as unknown as string,
      },
    ] as any,
  });
  p7.sign({ detached: true });

  const contentsHex = forge.util.bytesToHex(
    forge.asn1.toDer(p7.toAsn1()).getBytes(),
  );
  const payloadBytes = new TextEncoder().encode(payload);
  const dictionary = new TextEncoder().encode(
    `\n<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /adbe.pkcs7.detached ` +
      `/ByteRange [0 ${payloadBytes.length} ${payloadBytes.length} 0] ` +
      `/Contents <${contentsHex}> >>\n%%EOF`,
  );

  const pdf = new Uint8Array(payloadBytes.length + dictionary.length);
  pdf.set(payloadBytes, 0);
  pdf.set(dictionary, payloadBytes.length);

  return { pdf, payloadLength: payloadBytes.length };
}

describe('PdfSignatureVerifierService', () => {
  let service: PdfSignatureVerifierService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(PdfSignatureVerifierService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('should report unsigned for empty pdf buffer', async () => {
    const result = await service.verifySignatures(new Uint8Array(0));
    expect(result.hasSignature).toBeFalse();
    expect(result.overallStatus).toBe('unsigned');
  });

  it('should report unsigned for regular unsigned pdf', async () => {
    const encoder = new TextEncoder();
    const mockPdf = encoder.encode('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF');
    const result = await service.verifySignatures(mockPdf);
    expect(result.hasSignature).toBeFalse();
    expect(result.overallStatus).toBe('unsigned');
  });

  it('verifies a detached PKCS#7 signature and reports trust as not evaluated', async () => {
    const fixture = createSignedFixture('signed payload');
    const result = await service.verifySignatures(fixture.pdf);

    expect(result.hasSignature).toBeTrue();
    expect(result.overallStatus).toBe('valid');
    expect(result.signatures[0].integrity).toBe('valid');
    expect(result.signatures[0].certificateTrust).toBe('not-evaluated');
    expect(result.signatures[0].signerName).toBe('Test Signer');
  });

  it('reports tampered when the signed payload changes after signing', async () => {
    const fixture = createSignedFixture('signed payload');
    fixture.pdf[0] = 'X'.charCodeAt(0);

    const result = await service.verifySignatures(fixture.pdf);

    expect(result.hasSignature).toBeTrue();
    expect(result.overallStatus).toBe('tampered');
    expect(result.signatures[0].integrity).toBe('invalid');
  });
});
