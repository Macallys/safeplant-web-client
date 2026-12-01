import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { DATE_PIPE_DEFAULT_OPTIONS } from '@angular/common';
import { routes } from './app.routes';
import { authInterceptor } from './core/auth.interceptor';
import { PERU_UTC_OFFSET } from './core/peru-time';
import { AUTH_API } from './features/auth/auth.mock.api';
import { AuthApi } from './features/auth/auth.api';
import { METRICS_API, MetricsApi } from './features/metrics/metrics.api';
import { ACCOUNTS_API, AccountsApi } from './features/accounts/accounts.api';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes),
    provideHttpClient(withInterceptors([authInterceptor])),
    // Todas las fechas del pipe `date` se muestran en hora de Perú.
    { provide: DATE_PIPE_DEFAULT_OPTIONS, useValue: { timezone: PERU_UTC_OFFSET } },
    { provide: AUTH_API, useClass: AuthApi },
    { provide: METRICS_API, useClass: MetricsApi },
    { provide: ACCOUNTS_API, useClass: AccountsApi },
  ],
};
