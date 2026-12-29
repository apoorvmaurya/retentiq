'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, Brain, CheckCircle2 } from 'lucide-react';
import { FloatingInput } from '@/components/FloatingInput';
import { createClient } from '@/lib/supabase/client';

export default function ResetPasswordPage() {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [done, setDone] = useState(false);

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (password.length < 8) {
      setErrorMsg('Password must be at least 8 characters long.');
      return;
    }
    if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password)) {
      setErrorMsg('Password must include uppercase, lowercase, and numeric characters.');
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.updateUser({ password });
      if (error) {
        setErrorMsg(
          error.message || 'Unable to update password. Your reset link may have expired.',
        );
        return;
      }
      setDone(true);
      setTimeout(() => {
        router.push('/dashboard');
      }, 1500);
    } catch {
      setErrorMsg('Unexpected error updating password. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6 w-full max-w-sm">
      <div className="space-y-2 text-center lg:text-left">
        <div className="flex lg:hidden items-center justify-center gap-2 mb-6">
          <div className="w-8 h-8 rounded-lg bg-linear-to-tr from-[#00D4FF] to-indigo-500 flex items-center justify-center shadow-lg">
            <Brain className="w-4.5 h-4.5 text-[#0A0F1E]" />
          </div>
          <span className="font-bold text-sm tracking-widest text-white uppercase">RetentIQ</span>
        </div>
        <h1 className="text-2xl font-bold text-white tracking-tight">Set new password</h1>
        <p className="text-xs text-[#8B95AB]">
          Choose a strong password with uppercase, lowercase, and at least one number.
        </p>
      </div>

      {errorMsg && (
        <div className="flex items-start gap-2 p-3.5 bg-rose-500/10 border border-rose-500/20 rounded-xl text-rose-400 text-xs">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {done ? (
        <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 text-xs space-y-2">
          <div className="flex items-center gap-2 font-bold">
            <CheckCircle2 className="w-4 h-4" />
            Password updated
          </div>
          <p>Redirecting you to your workspace...</p>
        </div>
      ) : (
        <form onSubmit={handleReset} className="space-y-4">
          <FloatingInput
            label="New password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            autoComplete="new-password"
            disabled={loading}
          />
          <FloatingInput
            label="Confirm new password"
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            required
            autoComplete="new-password"
            disabled={loading}
          />
          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 rounded-xl bg-[#00D4FF] hover:bg-[#00D4FF]/90 text-[#0A0F1E] font-bold text-xs tracking-wider uppercase transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            {loading ? 'Updating password...' : 'Update password'}
          </button>
        </form>
      )}

      <div className="text-center text-xs text-[#8B95AB]">
        <Link href="/login" className="text-[#00D4FF] hover:underline font-semibold">
          Back to sign in
        </Link>
      </div>
    </div>
  );
}
