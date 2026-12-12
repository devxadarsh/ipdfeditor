import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MobileNativeTextBarComponent } from './mobile-native-text-bar.component';
import type { NativeTextTargetView } from '../../models/native-text-edit.model';

function createTarget(overrides: Partial<NativeTextTargetView> = {}): NativeTextTargetView {
  return {
    text: 'Hello PDF',
    fontName: 'Helvetica',
    align: 'left',
    canAlign: true,
    style: {
      fontFamily: 'original',
      fontSize: 14,
      bold: false,
      italic: false,
      underline: false,
      strikethrough: false,
      color: { r: 17, g: 24, b: 39, a: 255 },
    },
    ...overrides,
  };
}

describe('MobileNativeTextBarComponent', () => {
  let fixture: ComponentFixture<MobileNativeTextBarComponent>;
  let component: MobileNativeTextBarComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [MobileNativeTextBarComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(MobileNativeTextBarComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('disables formatting controls when no native text target is selected', () => {
    expect(component.controlsDisabled()).toBeTrue();
    const boldBtn = fixture.nativeElement.querySelector('button[aria-label="Bold"]') as HTMLButtonElement;
    expect(boldBtn.disabled).toBeTrue();
  });

  it('enables controls and emits styleChange when a target is selected', () => {
    fixture.componentRef.setInput('nativeTarget', createTarget());
    fixture.detectChanges();

    const styleSpy = jasmine.createSpy('styleChange');
    component.styleChange.subscribe(styleSpy);

    const boldBtn = fixture.nativeElement.querySelector('button[aria-label="Bold"]') as HTMLButtonElement;
    expect(boldBtn.disabled).toBeFalse();
    boldBtn.click();
    expect(styleSpy).toHaveBeenCalledWith({ bold: true });

    const sizeBtn = fixture.nativeElement.querySelector('button[aria-label="Font size 18pt"]') as HTMLButtonElement;
    sizeBtn.click();
    expect(styleSpy).toHaveBeenCalledWith({ fontSize: 18 });

    const colorBtn = fixture.nativeElement.querySelector('button[aria-label="Set text color to #2563eb"]') as HTMLButtonElement;
    colorBtn.click();
    expect(styleSpy).toHaveBeenCalledWith({
      color: { r: 37, g: 99, b: 235, a: 255 },
    });
  });

  it('emits alignChange only when canAlign is true', () => {
    const alignSpy = jasmine.createSpy('alignChange');
    component.alignChange.subscribe(alignSpy);

    fixture.componentRef.setInput('nativeTarget', createTarget({ canAlign: false }));
    fixture.detectChanges();
    component.setAlign('center');
    expect(alignSpy).not.toHaveBeenCalled();

    fixture.componentRef.setInput('nativeTarget', createTarget({ canAlign: true }));
    fixture.detectChanges();
    component.setAlign('center');
    expect(alignSpy).toHaveBeenCalledWith('center');
  });

  it('emits openFullOptions when More button is clicked', () => {
    const openSpy = jasmine.createSpy('openFullOptions');
    component.openFullOptions.subscribe(openSpy);

    const moreBtn = fixture.nativeElement.querySelector('button[aria-label="More font and layout options"]') as HTMLButtonElement;
    moreBtn.click();
    expect(openSpy).toHaveBeenCalled();
  });
});
