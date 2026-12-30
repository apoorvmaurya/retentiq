'use client';

import React from 'react';
import Navbar from '@/components/Navbar';
import Footer from '@/components/Footer';
import CodeSnippet from '@/components/CodeSnippet';
import { motion } from 'framer-motion';
import { FileText, Terminal, Layers, RefreshCw, Zap, Brain, ShieldCheck } from 'lucide-react';

export default function DocumentationPage() {
  return (
    <div className="bg-[#0A0F1E] text-[#F8F6F0] min-h-screen overflow-x-hidden font-sans selection:bg-[#00D4FF]/20 selection:text-[#00D4FF]">
      {/* Decorative gradient meshes */}
      <div className="absolute top-[-10%] left-[10%] w-75 sm:w-150 h-75 sm:h-150 rounded-full bg-indigo-950/20 blur-[80px] sm:blur-[120px] pointer-events-none" />
      <div className="absolute top-[20%] right-[-10%] w-62.5 sm:w-125 h-62.5 sm:h-125 rounded-full bg-[#00D4FF]/5 blur-[100px] sm:blur-[150px] pointer-events-none" />

      <Navbar />

      <main className="relative pt-24 pb-16 sm:pt-32 sm:pb-20 px-4 md:px-8 max-w-5xl mx-auto z-10">
        {/* Header */}
        <div className="space-y-4 mb-8 sm:mb-12 md:mb-16 text-center md:text-left">
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
            className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/3 border border-white/8 backdrop-blur-md"
          >
            <FileText className="w-3.5 h-3.5 text-[#00D4FF]" />
            <span className="text-[10px] font-bold tracking-wider text-[#8B95AB] uppercase">
              RetentIQ Platform Documentation
            </span>
          </motion.div>

          <motion.h1
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.1 }}
            className="font-serif text-3xl sm:text-5xl font-normal tracking-tight text-[#F8F6F0]"
          >
            Developer Guide & APIs
          </motion.h1>
          <motion.p
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.2 }}
            className="text-xs sm:text-sm text-slate-400 font-semibold"
          >
            Last Updated: June 13, 2026 &bull; Version 1.0.0-Beta
          </motion.p>
        </div>

        {/* Content Layout Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 md:gap-12 items-start">
          {/* Documentation Sections */}
          <div className="lg:col-span-12 bg-white/1.5 border border-white/6 rounded-2xl p-4 sm:p-6 md:p-10 backdrop-blur-md shadow-2xl space-y-10 text-slate-400 leading-relaxed font-sans text-xs md:text-sm">
            {/* Section 1 */}
            <section id="getting-started" className="space-y-4">
              <div className="flex items-center gap-2.5">
                <Terminal className="w-5 h-5 text-cyan-400 shrink-0" />
                <h2 className="font-serif text-lg sm:text-2xl text-white font-normal">
                  1. Quick Start Ingestion
                </h2>
              </div>
              <p>
                To ingest customer actions and telemetry logs into RetentIQ, send a POST request
                containing telemetry data in JSON payload format to our events endpoint.
              </p>
              <CodeSnippet
                tabs={[
                  {
                    id: 'curl',
                    label: 'cURL',
                    language: 'bash',
                    code: `curl -X POST https://api.retentiq.com/api/events/ingest \\
  -H "Authorization: Bearer <YOUR_API_KEY>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "events": [
      {
        "customer_id": "customer-uuid-1234",
        "event_type": "feature_use",
        "source": "web",
        "occurred_at": "2026-06-13T12:00:00.000Z",
        "payload": { "feature": "dashboard_export" }
      }
    ]
  }'`,
                  },
                  {
                    id: 'json',
                    label: 'JSON Payload',
                    language: 'json',
                    code: JSON.stringify(
                      {
                        events: [
                          {
                            customer_id: 'customer-uuid-1234',
                            event_type: 'feature_use',
                            source: 'web',
                            occurred_at: '2026-06-13T12:00:00.000Z',
                            payload: { feature: 'dashboard_export' },
                          },
                        ],
                      },
                      null,
                      2,
                    ),
                  },
                ]}
              />
            </section>

            {/* Section 2 */}
            <section id="scoring-weights" className="space-y-4">
              <div className="flex items-center gap-2.5">
                <Layers className="w-5 h-5 text-cyan-400 shrink-0" />
                <h2 className="font-serif text-lg sm:text-2xl text-white font-normal">
                  2. Churn Risk Engine Calculations
                </h2>
              </div>
              <p>RetentIQ uses a dual scoring pipeline:</p>
              <ul className="list-disc pl-5 space-y-2">
                <li>
                  <strong className="text-white">LightGBM Machine Learning Classifier:</strong>{' '}
                  Trained on historical customer data to calculate a raw probability of churn (0.0
                  to 1.0).
                </li>
                <li>
                  <strong className="text-white">Rule-based weights alignment:</strong> The platform
                  blends this probability with tenant-configured weight percentages (defined in the
                  Score Weights setting) to compute the final 0–100 health index.
                </li>
              </ul>
            </section>

            {/* Section 3 */}
            <section id="webhooks" className="space-y-4">
              <div className="flex items-center gap-2.5">
                <RefreshCw className="w-5 h-5 text-cyan-400 shrink-0" />
                <h2 className="font-serif text-lg sm:text-2xl text-white font-normal">
                  3. Inbound Webhooks Sync
                </h2>
              </div>
              <p>
                Configure Segment, HubSpot, Salesforce, Stripe, and Intercom webhooks to route
                customer activity directly to RetentIQ. All endpoints are mapped to path format:
              </p>
              <CodeSnippet
                title="Webhook URL Template"
                language="http"
                code="https://api.retentiq.com/api/integrations/<provider>/webhook"
              />
            </section>

            {/* Section 4 */}
            <section id="demo-access" className="space-y-4">
              <div className="flex items-center gap-2.5">
                <Zap className="w-5 h-5 text-cyan-400 shrink-0" />
                <h2 className="font-serif text-lg sm:text-2xl text-white font-normal">
                  4. One-Click Recruiter & Guest Evaluation Sandbox
                </h2>
              </div>
              <p>
                To evaluate RetentIQ without email verification or manual onboarding, anyone can
                access our live recruiter demo workspace. Clicking{' '}
                <strong className="text-white">&quot;Try as Guest / Recruiter&quot;</strong> on the
                sign-in screen or navigating to{' '}
                <code className="text-cyan-400">/login?guest=true</code> automatically provisions an
                isolated demo workspace.
              </p>
              <ul className="list-disc pl-5 space-y-2">
                <li>
                  <strong className="text-white">50 Pre-Populated Customer Accounts:</strong> Evenly
                  distributed across all 4 operational risk tiers (
                  <span className="text-emerald-400">Low</span>,{' '}
                  <span className="text-amber-400">Medium</span>,{' '}
                  <span className="text-orange-400">High</span>,{' '}
                  <span className="text-rose-400">Critical</span>).
                </li>
                <li>
                  <strong className="text-white">Active Operational Telemetry:</strong> Live Stripe
                  billing decline events, high-volume telemetry activity, and pre-triggered alert
                  queues with automated recovery playbooks.
                </li>
              </ul>
            </section>

            {/* Section 5 */}
            <section id="ai-explainability" className="space-y-4">
              <div className="flex items-center gap-2.5">
                <Brain className="w-5 h-5 text-cyan-400 shrink-0" />
                <h2 className="font-serif text-lg sm:text-2xl text-white font-normal">
                  5. TreeSHAP Mathematical Attribution &amp; Groq Playbooks
                </h2>
              </div>
              <p>
                RetentIQ pairs deterministic scoring with game-theoretic explainability and LLM
                synthesis:
              </p>
              <ul className="list-disc pl-5 space-y-2">
                <li>
                  <strong className="text-white">TreeSHAP Explainability:</strong> Computes Shapley
                  values across 12 behavioral dimensions (including 7d/14d/30d login velocities,
                  feature adoption ratio, and billing failure events) to surface the top drivers
                  behind each baseline score.
                </li>
                <li>
                  <strong className="text-white">Groq-Hosted Open Models:</strong> Risk drivers and
                  telemetry summaries are sent directly to Groq-hosted open models (defaulting to{' '}
                  <code className="text-cyan-400">openai/gpt-oss-20b</code> and{' '}
                  <code className="text-cyan-400">openai/gpt-oss-120b</code>) to draft structured
                  recovery explanations and 3-step playbooks. There is no vector database or
                  embedding retrieval step.
                </li>
              </ul>
            </section>

            {/* Section 6 */}
            <section id="cold-start-resiliency" className="space-y-4">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="w-5 h-5 text-cyan-400 shrink-0" />
                <h2 className="font-serif text-lg sm:text-2xl text-white font-normal">
                  6. Cold Start Handling &amp; Deterministic Fallback
                </h2>
              </div>
              <p>
                When hosted services wake from idle or external LLM endpoints return errors (HTTP
                429/503), RetentIQ degrades gracefully:
              </p>
              <ul className="list-disc pl-5 space-y-2">
                <li>
                  <strong className="text-white">Cold Start UI Notice:</strong> Displays a clear
                  retry state with backoff so users can wait for sleeping services to come online.
                </li>
                <li>
                  <strong className="text-white">Local Deterministic Fallback:</strong> When Groq is
                  unavailable or unconfigured, the AI service falls back to local LightGBM scoring
                  and rule-based explanation templates without external LLM dependencies.
                </li>
              </ul>
            </section>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
