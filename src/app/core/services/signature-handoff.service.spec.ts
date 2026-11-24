import { TestBed } from '@angular/core/testing';
import { SignatureHandoffService } from './signature-handoff.service';

describe('SignatureHandoffService', () => {
  let service: SignatureHandoffService;

  beforeEach(() => {
    sessionStorage.clear();
    TestBed.configureTestingModule({});
    service = TestBed.inject(SignatureHandoffService);
  });

  afterEach(() => {
    sessionStorage.clear();
  });

  it('stores, peeks at, and consumes a pending signature once', () => {
    service.set({ dataUrl: 'data:image/png;base64,abc', width: 300, height: 120 });

    expect(service.peek()).toEqual({
      dataUrl: 'data:image/png;base64,abc',
      width: 300,
      height: 120,
    });

    expect(service.take()).toEqual({
      dataUrl: 'data:image/png;base64,abc',
      width: 300,
      height: 120,
    });
    expect(service.peek()).toBeNull();
    expect(service.take()).toBeNull();
  });

  it('restores a pending signature from sessionStorage', () => {
    sessionStorage.setItem(
      'ipdfeditor.pending-signature',
      JSON.stringify({ dataUrl: 'data:image/png;base64,xyz', width: 10, height: 20 }),
    );
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({});

    const restored = TestBed.inject(SignatureHandoffService);
    expect(restored.peek()?.dataUrl).toBe('data:image/png;base64,xyz');
  });
});
