'use client';

import React, { useState, useEffect, useRef } from 'react';
import dynamic from 'next/dynamic';
import gsap from 'gsap';
import { Shield, Lock, Key, AlertTriangle, ChevronRight, Loader2 } from 'lucide-react';

const AdminMasterDashboard = dynamic(() => import('@/components/admin/AdminMasterDashboard'), {
  ssr: false,
  loading: () => (
    <main className="min-h-screen bg-[#070707] flex items-center justify-center font-mono text-xs text-neutral-400">
      <Loader2 className="w-6 h-6 animate-spin text-red-500 mr-2" />
      <span>Loading atelier console...</span>
    </main>
  ),
});

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_TIME_MS = 15 * 60 * 1000;

export default function MasterAdminPage() {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [passkeyInput, setPasskeyInput] = useState('');
  const [authError, setAuthError] = useState(false);
  const [authErrorMsg, setAuthErrorMsg] = useState('');
  const [isVerifyingAuth, setIsVerifyingAuth] = useState(true);

  const [failedAttempts, setFailedAttempts] = useState(0);
  const [lockoutUntil, setLockoutUntil] = useState<number | null>(null);
  const [lockoutRemaining, setLockoutRemaining] = useState<number>(0);

  const loginCardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const verifyExistingSession = async () => {
      try {
        const res = await fetch('/api/admin/verify', { cache: 'no-store' });
        if (res.ok) setIsAuthenticated(true);
      } catch (e) {
        console.error('Session verify failed:', (e as Error)?.message || 'verify error');
      } finally {
        setIsVerifyingAuth(false);
      }
    };

    verifyExistingSession();

    const savedLockout = localStorage.getItem('hidewood_admin_lockout_until');
    if (savedLockout) {
      const lockTime = parseInt(savedLockout, 10);
      if (lockTime > Date.now()) {
        setLockoutUntil(lockTime);
      } else {
        localStorage.removeItem('hidewood_admin_lockout_until');
        localStorage.removeItem('hidewood_admin_failed_attempts');
      }
    }
  }, []);

  useEffect(() => {
    if (!lockoutUntil) return;
    const interval = setInterval(() => {
      const diff = Math.max(0, Math.ceil((lockoutUntil - Date.now()) / 1000));
      setLockoutRemaining(diff);
      if (diff <= 0) {
        setLockoutUntil(null);
        setFailedAttempts(0);
        localStorage.removeItem('hidewood_admin_lockout_until');
        localStorage.removeItem('hidewood_admin_failed_attempts');
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [lockoutUntil]);

  const handleLoginTilt = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!loginCardRef.current || lockoutUntil) return;
    const rect = loginCardRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left - rect.width / 2;
    const y = e.clientY - rect.top - rect.height / 2;
    gsap.to(loginCardRef.current, {
      rotateX: (y / (rect.height / 2)) * -10,
      rotateY: (x / (rect.width / 2)) * 10,
      transformPerspective: 1000,
      duration: 0.3,
      ease: 'power2.out',
    });
  };

  const handleLoginReset = () => {
    if (!loginCardRef.current) return;
    gsap.to(loginCardRef.current, {
      rotateX: 0,
      rotateY: 0,
      duration: 0.6,
      ease: 'elastic.out(1, 0.4)',
    });
  };

  const handleAuthorize = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lockoutUntil) return;

    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passkey: passkeyInput }),
      });
      const data = await res.json();

      if (res.ok && data.ok) {
        setIsAuthenticated(true);
        setAuthError(false);
        setAuthErrorMsg('');
        setFailedAttempts(0);
        localStorage.removeItem('hidewood_admin_failed_attempts');
      } else {
        const newAttempts = failedAttempts + 1;
        setFailedAttempts(newAttempts);
        localStorage.setItem('hidewood_admin_failed_attempts', newAttempts.toString());

        if (newAttempts >= MAX_FAILED_ATTEMPTS) {
          const lockTime = Date.now() + LOCKOUT_TIME_MS;
          setLockoutUntil(lockTime);
          localStorage.setItem('hidewood_admin_lockout_until', lockTime.toString());
        }

        setAuthError(true);
        setAuthErrorMsg(typeof data?.error === 'string' && data.error ? data.error : 'Invalid passkey.');
        if (loginCardRef.current) {
          gsap.timeline()
            .to(loginCardRef.current, { x: -10, duration: 0.07 })
            .to(loginCardRef.current, { x: 10, duration: 0.07 })
            .to(loginCardRef.current, { x: -6, duration: 0.07 })
            .to(loginCardRef.current, { x: 0, duration: 0.07 });
        }
      }
    } catch (err) {
      console.error('Login request failed:', (err as Error)?.message || 'login error');
      setAuthError(true);
    }
  };

  if (isVerifyingAuth) {
    return (
      <main className="min-h-screen bg-[#070707] flex items-center justify-center font-mono text-xs text-neutral-400">
        <Loader2 className="w-6 h-6 animate-spin text-red-500 mr-2" />
        <span>Verifying secure atelier session...</span>
      </main>
    );
  }

  if (!isAuthenticated) {
    return (
      <main className="min-h-screen bg-[#070707] flex items-center justify-center p-4 select-none relative overflow-hidden">
        <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-red-950/20 rounded-full blur-[140px] pointer-events-none" />
        <div className="absolute bottom-1/4 right-1/4 w-96 h-96 bg-amber-950/20 rounded-full blur-[140px] pointer-events-none" />

        <div
          ref={loginCardRef}
          onMouseMove={handleLoginTilt}
          onMouseLeave={handleLoginReset}
          style={{ transformStyle: 'preserve-3d' }}
          className="w-full max-w-md bg-[#121212]/95 border border-white/10 p-6 sm:p-8 backdrop-blur-2xl shadow-[0_0_60px_rgba(0,0,0,0.9)] relative z-10"
        >
          <div className="flex items-center justify-between pb-4 mb-6 border-b border-white/10 font-mono text-[10px] text-neutral-400 uppercase tracking-widest">
            <span className="flex items-center gap-1.5 text-red-500 font-bold">
              <Shield className="w-3.5 h-3.5" />
              RESTRICTED VAULT
            </span>
            <span>KANPUR ATELIER</span>
          </div>

          <div className="text-center mb-6">
            <div className="w-12 h-12 rounded-full bg-white/5 border border-white/10 flex items-center justify-center mx-auto mb-3 text-white">
              <Lock className="w-5 h-5 text-red-500 animate-pulse" />
            </div>
            <h1 className="text-xl sm:text-2xl font-black uppercase tracking-tight text-white font-sans">
              ATELIER COMMAND
            </h1>
            <p className="text-xs font-mono text-neutral-400 mt-1">
              Enter master cryptographic passkey to unlock store operations.
            </p>
          </div>

          <form onSubmit={handleAuthorize} className="space-y-4">
            <div>
              <label htmlFor="admin-passkey" className="sr-only">
                Master passkey
              </label>
              <div className="relative">
                <input
                  id="admin-passkey"
                  type="password"
                  required
                  value={passkeyInput}
                  onChange={(e) => setPasskeyInput(e.target.value)}
                  placeholder="••••••••••••"
                  className="w-full bg-[#1A1A1A] border border-white/10 px-3.5 py-3 text-sm font-mono text-white placeholder-neutral-600 focus:outline-none focus:border-red-500 transition-colors"
                />
                <Key className="w-4 h-4 text-neutral-500 absolute right-3.5 top-3.5 pointer-events-none" />
              </div>

              {authError && (
                <div role="alert" className="text-[11px] font-mono text-red-500 mt-2 flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    {lockoutUntil && lockoutRemaining > 0
                      ? `Locked out. Retry in ${lockoutRemaining}s.`
                      : authErrorMsg || 'Invalid passkey.'}
                  </span>
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={Boolean(lockoutUntil && lockoutRemaining > 0)}
              className="w-full py-3.5 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white font-mono text-xs uppercase font-bold tracking-widest transition-all cursor-pointer shadow-lg active:scale-98 flex items-center justify-center gap-2"
            >
              <span>Unlock Admin Panel</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </form>
        </div>
      </main>
    );
  }

  return (
    <AdminMasterDashboard
      onLogout={() => {
        setIsAuthenticated(false);
        setPasskeyInput('');
      }}
    />
  );
}
