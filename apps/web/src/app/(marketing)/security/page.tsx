'use client';

import React from 'react';
import Navbar from '@/components/Navbar';
import Footer from '@/components/Footer';
import { motion } from 'framer-motion';
import { Shield, ChevronRight } from 'lucide-react';

export default function SecurityPage() {
  const sections = [
    { id: 'architecture', title: '1. Security Architecture' },
    { id: 'multitenancy', title: '2. Multi-Tenancy & RLS' },
    { id: 'encryption', title: '3. Data Encryption Standards' },
    { id: 'secrets', title: '4. Secrets & API Keys' },
    { id: 'ai-privacy', title: '5. Groq LLM Safeguards' },
    { id: 'hosting', title: '6. Hosting Infrastructure' },
    { id: 'incident', title: '7. Incident Management' },
    { id: 'compliance', title: '8. Audits & Compliance' },
  ];

  const handleScroll = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      const offset = el.getBoundingClientRect().top + window.scrollY - 120;
      window.scrollTo({ top: offset, behavior: 'smooth' });
    }
  };

  return (
    <div className="bg-[#0A0F1E] text-[#F8F6F0] min-h-screen overflow-x-hidden font-sans selection:bg-[#00D4FF]/20 selection:text-[#00D4FF]">
      {/* Decorative gradient meshes */}
      <div className="absolute top-[-10%] left-[10%] w-[600px] h-[600px] rounded-full bg-indigo-950/20 blur-[120px] pointer-events-none" />
      <div className="absolute top-[20%] right-[-10%] w-[500px] h-[500px] rounded-full bg-[#00D4FF]/5 blur-[150px] pointer-events-none" />

      {/* Shared Navbar */}
      <Navbar />

      <main className="relative pt-24 pb-16 sm:pt-32 sm:pb-20 px-4 md:px-8 max-w-6xl mx-auto z-10">
        {/* Header */}
        <div className="space-y-4 mb-8 sm:mb-12 md:mb-16 text-center md:text-left">
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
            className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/[0.03] border border-white/[0.08] backdrop-blur-md"
          >
            <Shield className="w-3.5 h-3.5 text-[#00D4FF]" />
            <span className="text-[10px] font-bold tracking-wider text-[#8B95AB] uppercase">
              RetentIQ Trust & Security
            </span>
          </motion.div>

          <motion.h1
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.1 }}
            className="font-serif text-4xl md:text-6xl font-normal tracking-tight text-[#F8F6F0]"
          >
            Security Operations
          </motion.h1>
          <motion.p
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.2 }}
            className="text-xs md:text-sm text-slate-400 font-semibold"
          >
            Last Updated: June 8, 2026 &bull; Version 1.0.0-Beta
          </motion.p>
        </div>

        {/* Content Layout Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 md:gap-12 items-start">
          {/* Left Sticky Sidebar (Table of Contents) */}
          <aside className="hidden lg:block lg:col-span-3 sticky top-32 space-y-4 bg-white/[0.01] border border-white/[0.04] p-6 rounded-2xl backdrop-blur-md">
            <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest border-b border-white/[0.06] pb-3 mb-4">
              Table of Contents
            </h3>
            <nav className="flex flex-col gap-2">
              {sections.map((s) => (
                <button
                  key={s.id}
                  onClick={() => handleScroll(s.id)}
                  className="text-xs font-semibold text-slate-400 hover:text-[#00D4FF] transition-all text-left flex items-center justify-between group py-1.5 cursor-pointer"
                >
                  <span>{s.title}</span>
                  <ChevronRight className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity text-[#00D4FF]" />
                </button>
              ))}
            </nav>
          </aside>

          {/* Right Document Text Container */}
          <div className="lg:col-span-9 bg-white/[0.015] border border-white/[0.06] rounded-2xl p-4 sm:p-6 md:p-10 backdrop-blur-md shadow-2xl space-y-10 text-slate-400 leading-relaxed font-sans text-xs md:text-sm">
            {/* Section 1 */}
            <section id="architecture" className="space-y-4 scroll-mt-32">
              <h2 className="font-serif text-xl md:text-2xl text-white font-normal">
                1. Security Architecture
              </h2>
              <p>
                RetentIQ is built from the ground up to ensure data protection, compliance, and
                isolation. Our platform aggregates customer success indicators to predict churn
                metrics, meaning we process critical business records.
              </p>
              <p>
                Our system uses a defense-in-depth model, enforcing access controls, network
                segregation, background checks, and encryption keys across all full-stack
                operations.
              </p>
            </section>

            {/* Section 2 */}
            <section id="multitenancy" className="space-y-4 scroll-mt-32">
              <h2 className="font-serif text-xl md:text-2xl text-white font-normal">
                2. Multi-Tenancy & RLS Isolation
              </h2>
              <p>
                Database isolation is the foundation of our multi-tenant SaaS. RetentIQ utilizes{' '}
                <strong className="text-white">Supabase PostgreSQL Row-Level Security (RLS)</strong>
                .
              </p>
              <p>
                Every table in our database containing sensitive parameters (including workspace
                definitions, customer health scores, playbooks, and events) is bound to strict RLS
                policies:
              </p>
              <div className="p-4 bg-white/[0.02] border border-white/[0.04] rounded-xl text-xs font-mono text-cyan-400">
                CREATE POLICY tenant_isolation_policy ON customers <br />
                &nbsp;&nbsp;FOR ALL <br />
                &nbsp;&nbsp;TO authenticated <br />
                &nbsp;&nbsp;USING (org_id = (SELECT org_id FROM users WHERE id = auth.uid()));
              </div>
              <p>
                This ensures that database queries from any tenant account are strictly scoped to
                that tenant's organization, preventing cross-tenant data leaks.
              </p>
            </section>

            {/* Section 3 */}
            <section id="encryption" className="space-y-4 scroll-mt-32">
              <h2 className="font-serif text-xl md:text-2xl text-white font-normal">
                3. Data Encryption Standards
              </h2>
              <p>We protect data during both transit and storage phases:</p>
              <ul className="list-disc pl-5 space-y-2">
                <li>
                  <strong className="text-white">Data in Transit:</strong> All web requests to our
                  Next.js standalone portal, Express backend, or FastAPI microservice are protected
                  using TLS 1.3 encryption. Unencrypted connections (HTTP) are blocked and
                  redirected to secure sockets.
                </li>
                <li>
                  <strong className="text-white">Data at Rest:</strong> Database backups and block
                  storage volumes are encrypted at rest by our managed database provider (Supabase),
                  and user authentication is handled by Supabase Auth.
                </li>
              </ul>
            </section>

            {/* Section 4 */}
            <section id="secrets" className="space-y-4 scroll-mt-32">
              <h2 className="font-serif text-xl md:text-2xl text-white font-normal">
                4. Secrets &amp; API Keys Protection
              </h2>
              <p>
                To aggregate usage indicators, RetentIQ stores credentials for connected
                integrations (such as Stripe, Intercom, Mixpanel, Segment, HubSpot, and Salesforce).
              </p>
              <p>
                Integration credentials and secrets are encrypted in the Express API using
                AES-256-GCM (random salt envelope keyed by{' '}
                <code className="text-cyan-400">ENCRYPTION_KEY</code>) before database storage.
                Runtime keys live in server environment variables only and are never sent to the
                browser.
              </p>
            </section>

            {/* Section 5 */}
            <section id="ai-privacy" className="space-y-4 scroll-mt-32">
              <h2 className="font-serif text-xl md:text-2xl text-white font-normal">
                5. Groq LLM Processing
              </h2>
              <p>
                To generate qualitative risk explanations and recovery playbooks, RetentIQ calls the
                Groq API (defaulting to open-weight models{' '}
                <code className="text-cyan-400">openai/gpt-oss-20b</code> and{' '}
                <code className="text-cyan-400">openai/gpt-oss-120b</code>).
              </p>
              <p>To limit exposure during this processing:</p>
              <ul className="list-disc pl-5 space-y-2">
                <li>
                  Prompts focus on structured telemetry metrics, TreeSHAP feature contributions, and
                  account-level risk context rather than raw billing credentials or secrets.
                </li>
                <li>
                  Requests sent to Groq are governed by Groq&apos;s published API terms and data
                  handling policies. RetentIQ does not currently maintain a custom
                  zero-data-retention enterprise SLA with Groq.
                </li>
              </ul>
            </section>

            {/* Section 6 */}
            <section id="hosting" className="space-y-4 scroll-mt-32">
              <h2 className="font-serif text-xl md:text-2xl text-white font-normal">
                6. Hosting Infrastructure
              </h2>
              <p>Production components run on managed cloud platforms:</p>
              <ul className="list-disc pl-5 space-y-2">
                <li>
                  <strong className="text-white">Database &amp; Auth:</strong> Supabase managed
                  PostgreSQL with Row-Level Security enabled on all tenant tables.
                </li>
                <li>
                  <strong className="text-white">Web &amp; Backend Services:</strong> Next.js
                  frontend hosted on Vercel and Express API / FastAPI AI service hosted on Render,
                  with internal AI requests authenticated by a shared server secret.
                </li>
              </ul>
            </section>

            {/* Section 7 */}
            <section id="incident" className="space-y-4 scroll-mt-32">
              <h2 className="font-serif text-xl md:text-2xl text-white font-normal">
                7. Incident Response
              </h2>
              <p>In the event of a confirmed security incident affecting customer data:</p>
              <ul className="list-disc pl-5 space-y-2">
                <li>
                  We work to isolate affected resources, review application and database logs, and
                  remediate the root cause as quickly as possible.
                </li>
                <li>
                  Affected workspace owners will be notified via email with a summary of impact and
                  recommended actions once an incident affecting their data is confirmed.
                </li>
              </ul>
            </section>

            {/* Section 8 */}
            <section id="compliance" className="space-y-4 scroll-mt-32">
              <h2 className="font-serif text-xl md:text-2xl text-white font-normal">
                8. Security Practices &amp; Automated Checks
              </h2>
              <p>
                RetentIQ does not currently hold SOC 2 Type II or ISO 27001 certification and has
                not commissioned external penetration tests. Controls maintained in the repository
                include PostgreSQL Row-Level Security, role-based API access control, webhook
                signature verification, AES-256-GCM encryption for stored integration credentials,
                and automated CI checks for leaked secrets (Gitleaks) and dependency vulnerabilities
                (<code className="text-cyan-400">pnpm audit</code>,{' '}
                <code className="text-cyan-400">pip-audit</code>, and Dependabot).
              </p>
            </section>
          </div>
        </div>
      </main>

      {/* Shared Footer */}
      <Footer />
    </div>
  );
}
