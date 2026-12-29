'use client';

import React, { useEffect, useState } from 'react';
import Navbar from '@/components/Navbar';
import Footer from '@/components/Footer';
import { motion } from 'framer-motion';
import { Database, Cpu, Globe, RefreshCw } from 'lucide-react';

type ServiceState = 'checking' | 'operational' | 'degraded';

interface ServiceStatus {
  name: string;
  detail: string;
  state: ServiceState;
  icon: React.ReactNode;
}

export default function StatusPage() {
  const [webState, setWebState] = useState<ServiceState>('checking');
  const [apiState, setApiState] = useState<ServiceState>('checking');
  const [dbState, setDbState] = useState<ServiceState>('checking');
  const [lastChecked, setLastChecked] = useState<string>('');
  const [checking, setChecking] = useState(false);

  const runLiveChecks = async () => {
    setChecking(true);
    setWebState('checking');
    setApiState('checking');
    setDbState('checking');

    // 1. Check Web Frontend
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      setWebState(res.ok ? 'operational' : 'degraded');
    } catch {
      setWebState('degraded');
    }

    // 2. Check Express API + Supabase DB via API /health
    const rawApi = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api').replace(
      /\/+$/,
      '',
    );
    const apiBase = rawApi.endsWith('/api') ? rawApi.slice(0, -4) : rawApi;
    try {
      const res = await fetch(`${apiBase}/health`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        setApiState(data.status === 'ok' ? 'operational' : 'degraded');
        setDbState(data.db === 'ok' ? 'operational' : 'degraded');
      } else {
        setApiState('degraded');
        setDbState('degraded');
      }
    } catch {
      setApiState('degraded');
      setDbState('degraded');
    } finally {
      setLastChecked(new Date().toUTCString());
      setChecking(false);
    }
  };

  useEffect(() => {
    runLiveChecks();
  }, []);

  const services: ServiceStatus[] = [
    {
      name: 'Core Web Platform',
      detail: 'Next.js application & edge routes',
      state: webState,
      icon: <Globe className="w-5 h-5 text-cyan-400" />,
    },
    {
      name: 'Express REST API',
      detail: 'Authentication, webhooks & job workers',
      state: apiState,
      icon: <Cpu className="w-5 h-5 text-cyan-400" />,
    },
    {
      name: 'Supabase PostgreSQL Layer',
      detail: 'Verified via live API database ping',
      state: dbState,
      icon: <Database className="w-5 h-5 text-cyan-400" />,
    },
  ];

  const allOperational =
    webState === 'operational' && apiState === 'operational' && dbState === 'operational';
  const anyChecking = webState === 'checking' || apiState === 'checking' || dbState === 'checking';

  const badgeStyle = (state: ServiceState) => {
    if (state === 'operational') {
      return 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400';
    }
    if (state === 'checking') {
      return 'bg-slate-500/10 border-slate-500/20 text-slate-300';
    }
    return 'bg-amber-500/10 border-amber-500/20 text-amber-400';
  };

  const badgeLabel = (state: ServiceState) => {
    if (state === 'operational') return 'Operational';
    if (state === 'checking') return 'Checking...';
    return 'Degraded / Warming Up';
  };

  return (
    <div className="bg-[#0A0F1E] text-[#F8F6F0] min-h-screen overflow-x-hidden font-sans selection:bg-[#00D4FF]/20 selection:text-[#00D4FF]">
      <div className="absolute top-[-10%] left-[10%] w-[300px] sm:w-[600px] h-[300px] sm:h-[600px] rounded-full bg-indigo-950/20 blur-[80px] sm:blur-[120px] pointer-events-none" />
      <div className="absolute top-[20%] right-[-10%] w-[250px] sm:w-[500px] h-[250px] sm:h-[500px] rounded-full bg-[#00D4FF]/5 blur-[100px] sm:blur-[150px] pointer-events-none" />

      <Navbar />

      <main className="relative pt-32 pb-20 px-4 md:px-8 max-w-4xl mx-auto z-10">
        <div className="text-center space-y-6 max-w-3xl mx-auto mb-16">
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
            className={`inline-flex items-center gap-2 px-3 py-1 rounded-full border backdrop-blur-md ${
              anyChecking
                ? 'bg-slate-500/5 border-slate-500/20'
                : allOperational
                  ? 'bg-emerald-500/[0.05] border-emerald-500/[0.15]'
                  : 'bg-amber-500/[0.05] border-amber-500/[0.20]'
            }`}
          >
            <span className="relative flex h-2 w-2">
              <span
                className={`relative inline-flex rounded-full h-2 w-2 ${
                  anyChecking ? 'bg-slate-400' : allOperational ? 'bg-emerald-500' : 'bg-amber-500'
                }`}
              />
            </span>
            <span
              className={`text-[10px] font-bold tracking-wider uppercase ${
                anyChecking
                  ? 'text-slate-300'
                  : allOperational
                    ? 'text-emerald-400'
                    : 'text-amber-400'
              }`}
            >
              {anyChecking
                ? 'Running Live Probes'
                : allOperational
                  ? 'All Checked Systems Operational'
                  : 'One or More Services Degraded or Warming Up'}
            </span>
          </motion.div>

          <motion.h1
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.1 }}
            className="font-serif text-3xl sm:text-5xl font-normal tracking-tight text-[#F8F6F0]"
          >
            System Status
          </motion.h1>
          <motion.p
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.2 }}
            className="text-xs sm:text-sm text-slate-400 max-w-lg mx-auto"
          >
            Live browser-triggered health checks against the RetentIQ web app, Express API, and
            PostgreSQL database.
          </motion.p>
        </div>

        <div className="p-6 sm:p-8 rounded-2xl border border-white/[0.06] bg-white/[0.015] backdrop-blur-md space-y-6">
          <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
            <h2 className="text-sm font-bold text-white uppercase tracking-wider">
              Live Service Probes
            </h2>
            <button
              type="button"
              onClick={runLiveChecks}
              disabled={checking}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-cyan-400 hover:text-cyan-300 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
          <div className="grid grid-cols-1 gap-4">
            {services.map((s) => (
              <div
                key={s.name}
                className="p-4 rounded-xl border border-white/[0.04] bg-white/[0.01] flex items-center justify-between gap-4"
              >
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-lg bg-cyan-500/10 border border-cyan-500/20 shrink-0">
                    {s.icon}
                  </div>
                  <div>
                    <h3 className="text-xs font-bold text-white uppercase tracking-wider">
                      {s.name}
                    </h3>
                    <span className="text-[10px] text-slate-400">{s.detail}</span>
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 border rounded text-[9px] font-bold uppercase shrink-0 select-none ${badgeStyle(s.state)}`}
                >
                  {badgeLabel(s.state)}
                </span>
              </div>
            ))}
          </div>
          {lastChecked && (
            <p className="text-[10px] text-slate-500 text-right font-mono">
              Last checked: {lastChecked}
            </p>
          )}
          <p className="text-[10px] text-slate-500">
            Note: The internal AI scoring service is private behind the Express API and is not
            probed directly from the browser.
          </p>
        </div>
      </main>

      <Footer />
    </div>
  );
}
