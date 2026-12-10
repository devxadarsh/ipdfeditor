import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DialogHostComponent } from './dialog-host.component';
import { DialogService } from '../../../core/services/dialog.service';

describe('DialogHostComponent', () => {
  let fixture: ComponentFixture<DialogHostComponent>;
  let component: DialogHostComponent;
  let dialogs: DialogService;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DialogHostComponent],
    }).compileComponents();

    dialogs = TestBed.inject(DialogService);
    fixture = TestBed.createComponent(DialogHostComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('renders export confirmation details and resolves with edited filename on Export', async () => {
    const pending = dialogs.confirm({
      title: 'Export PDF',
      message: 'Ready to export locally.',
      confirmLabel: 'Export',
      cancelLabel: 'Cancel',
      input: 'text',
      inputLabel: 'Output filename',
      initialValue: 'doc-numbered.pdf',
      metaItems: [{ label: 'Size', value: '12 KB' }],
      privacyNote: '100% Private · Processed locally',
    });

    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('#dialog-title')?.textContent).toContain('Export PDF');
    expect(root.textContent).toContain('12 KB');
    expect(root.textContent).toContain('100% Private');

    const input = root.querySelector('input') as HTMLInputElement;
    expect(input.value).toBe('doc-numbered.pdf');
    input.value = 'final-report.pdf';
    input.dispatchEvent(new Event('input'));

    const exportBtn = root.querySelector('.pf-btn--primary') as HTMLButtonElement;
    exportBtn.click();

    const result = await pending;
    expect(result).toEqual({ confirmed: true, value: 'final-report.pdf' });
  });

  it('resolves with confirmed: false when Cancel or Escape is triggered', async () => {
    const pending = dialogs.confirm({
      title: 'Export PDF',
      message: 'Ready.',
      confirmLabel: 'Export',
      cancelLabel: 'Cancel',
      input: 'text',
      initialValue: 'doc.pdf',
    });

    fixture.detectChanges();
    component.onEscape(new KeyboardEvent('keydown', { key: 'Escape' }));

    const result = await pending;
    expect(result.confirmed).toBeFalse();
  });
});
