import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';

import { AuthService } from './auth.service';
import { Role } from './models';

/** Logged in, and not forced to change the password first (the account page itself is exempt).
 * Awaits the initial auto-login attempt first, so a fresh page load lands straight on the
 * dashboard as the shared viewer instead of flashing the login screen. */
export const authGuard: CanActivateFn = async (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.ready;
  if (!auth.loggedIn()) {
    return router.createUrlTree(['/login']);
  }
  if (auth.user()?.must_change_password && !state.url.startsWith('/account')) {
    return router.createUrlTree(['/account'], { queryParams: { force: 1 } });
  }
  return true;
};

/** Login page when logged out, or logged in only as the shared auto-viewer (so a real
 * person can still reach the form to log in as themselves). */
export const guestGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  return !auth.loggedIn() || auth.isAutoViewer() ? true : inject(Router).createUrlTree(['/dashboard']);
};

/** Page needs at least `role` (the server enforces it too); others go to the dashboard. */
export function roleGuard(role: Role): CanActivateFn {
  return () => {
    const auth = inject(AuthService);
    return auth.can(role) ? true : inject(Router).createUrlTree(['/dashboard']);
  };
}
