import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { LoginResponse, Role, User } from './models';
import { hasRole } from './roles';

export const API = '/api/v1';
const STORAGE_KEY = 'pic.session';

// Shared, read-only account the app logs in as automatically so the dashboard opens with
// no login prompt. It's a real DB user (create with `manage.sh create-user viewer-auto
// --role viewer`) so sessions/audit stay normal, but the password ships in this bundle —
// anyone on the LAN can read it from dev tools. That's fine for a viewer-only role; never
// reuse a real person's password here.
export const VIEWER_USERNAME = 'viewer-auto';
const VIEWER_PASSWORD = 'Y8GDhgirgauR7ulg2KmE';

interface StoredSession {
  token: string;
  expiresAt: string; // ISO
  user: User;
}

/** Why the user landed on the login page (shown there). */
export type LogoutReason = 'expired' | 'logged-out';

/**
 * Login state. The token lives in sessionStorage — gone when the browser closes;
 * sessions also end server-side 12 h after login (then the next request gets 401).
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);

  private readonly session = signal<StoredSession | null>(this.restore());
  private expiryTimer: ReturnType<typeof setTimeout> | null = null;

  readonly user = computed(() => this.session()?.user ?? null);
  readonly loggedIn = computed(() => this.session() !== null);
  readonly isAutoViewer = computed(() => this.user()?.username === VIEWER_USERNAME);

  /** Resolves once the initial auto-login attempt (if any) has settled — authGuard awaits
   * this so a fresh page load lands on the dashboard instead of flashing the login screen. */
  readonly ready: Promise<void>;

  constructor() {
    this.scheduleExpiry();
    if (!this.loggedIn()) {
      // Deferred: calling http.post() here directly would run authInterceptor's
      // inject(AuthService) against this still-under-construction instance (NG0200).
      this.ready = new Promise((resolve) => {
        queueMicrotask(() => void this.tryAutoLoginViewer().then(() => resolve()));
      });
    } else {
      this.ready = Promise.resolve();
    }
  }

  /** Logs in as the shared viewer account so the app opens without a login prompt.
   * Returns false (instead of throwing) if that account doesn't exist yet or the
   * server is unreachable, so callers can fall back to a normal login screen. */
  private async tryAutoLoginViewer(): Promise<boolean> {
    try {
      await this.login(VIEWER_USERNAME, VIEWER_PASSWORD);
      return true;
    } catch {
      return false;
    }
  }

  get token(): string | null {
    return this.session()?.token ?? null;
  }

  can(required: Role): boolean {
    return hasRole(this.user()?.role, required);
  }

  async login(username: string, password: string): Promise<User> {
    const res = await firstValueFrom(this.http.post<LoginResponse>(`${API}/auth/login`, { username, password }));
    this.store({ token: res.token, expiresAt: res.expires_at, user: res.user });
    return res.user;
  }

  /** Ends the session on the server (best effort), then locally. */
  async logout(): Promise<void> {
    if (this.token) {
      try {
        await firstValueFrom(this.http.post(`${API}/auth/logout`, {}));
      } catch {
        // already expired / server unreachable — still log out locally
      }
    }
    this.endSession('logged-out');
  }

  /** Local logout (used on 401, when the 12 h are up, and on explicit logout). Falls back to the
   * shared viewer account so the app lands back on the dashboard instead of a login wall;
   * only goes to /login if that account is unavailable too. */
  endSession(reason: LogoutReason): void {
    this.clear();
    void (async () => {
      if (await this.tryAutoLoginViewer()) {
        void this.router.navigate(['/dashboard']);
      } else {
        void this.router.navigate(['/login'], { queryParams: { reason } });
      }
    })();
  }

  updateUser(patch: Partial<User>): void {
    const s = this.session();
    if (s) {
      this.store({ ...s, user: { ...s.user, ...patch } });
    }
  }

  private store(s: StoredSession): void {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(s));
    } catch {
      // storage blocked — session lives in memory only
    }
    this.session.set(s);
    this.scheduleExpiry();
  }

  private clear(): void {
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
    this.session.set(null);
    this.scheduleExpiry();
  }

  private restore(): StoredSession | null {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (!raw) {
        return null;
      }
      const s = JSON.parse(raw) as StoredSession;
      if (!s.token || !s.expiresAt || new Date(s.expiresAt).getTime() <= Date.now()) {
        sessionStorage.removeItem(STORAGE_KEY);
        return null;
      }
      return s;
    } catch {
      return null;
    }
  }

  private scheduleExpiry(): void {
    if (this.expiryTimer !== null) {
      clearTimeout(this.expiryTimer);
      this.expiryTimer = null;
    }
    const s = this.session();
    if (!s) {
      return;
    }
    const ms = new Date(s.expiresAt).getTime() - Date.now();
    // setTimeout caps at ~24.8 days; sessions are 12 h
    this.expiryTimer = setTimeout(() => this.endSession('expired'), Math.max(0, ms));
  }
}
