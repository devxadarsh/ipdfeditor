import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ToastContainerComponent } from './shared/components/toast/toast-container.component';
import { DialogHostComponent } from './shared/components/dialog/dialog-host.component';
import { PwaDisplayService } from './core/services/pwa-display.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, ToastContainerComponent, DialogHostComponent],
  templateUrl: './app.component.html',
  styleUrl: './app.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppComponent {
  // Eagerly instantiate so standalone PWA display-mode is reflected on <html>.
  protected readonly pwaDisplay = inject(PwaDisplayService);
  title = 'iPDFEditor';
}
