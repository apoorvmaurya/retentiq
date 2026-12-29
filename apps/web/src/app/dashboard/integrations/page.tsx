'use client';

import React, { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { fetchFromApi } from '@/lib/api';
import { useToast } from '@/components/Toast';
import { copyToClipboard } from '@/lib/clipboard';

import { PROVIDERS } from './components/constants';
import { IntegrationConfig } from './components/types';
import { IntegrationCard } from './components/IntegrationCard';
import { CsvUploadModal } from './components/CsvUploadModal';
import { IntegrationConfigModal } from './components/IntegrationConfigModal';

export default function IntegrationsPage() {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [dbIntegrations, setDbIntegrations] = useState<IntegrationConfig[]>([]);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [orgId, setOrgId] = useState<string>('');

  // Guide and Config state
  const [selectedGuideProvider, setSelectedGuideProvider] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'overview' | 'guide' | 'status'>('overview');
  const [configForm, setConfigForm] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Ingestion Jobs state
  const [providerJobs, setProviderJobs] = useState<any[]>([]);
  const [loadingProviderJobs, setLoadingProviderJobs] = useState(false);

  // CSV Modal state
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);

  const getWebhookUrl = (providerId: string) => {
    let baseUrl = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api').replace(
      /\/+$/,
      '',
    );
    if (!baseUrl.endsWith('/api')) {
      baseUrl = `${baseUrl}/api`;
    }
    const baseWebhook = `${baseUrl}/integrations/${providerId}/webhook`;
    return orgId ? `${baseWebhook}/${orgId}` : baseWebhook;
  };

  const handleCopy = async (text: string, id: string) => {
    const success = await copyToClipboard(text);
    if (success) {
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
      toast.success('Copied to clipboard!');
    } else {
      toast.error('Failed to copy to clipboard');
    }
  };

  const loadIntegrations = async () => {
    setLoading(true);
    try {
      const [data, profile] = await Promise.all([
        fetchFromApi('/integrations'),
        fetchFromApi('/users/profile').catch(() => null),
      ]);
      setDbIntegrations(data || []);
      if (profile?.org_id) {
        setOrgId(String(profile.org_id));
      }
    } catch (err) {
      console.error('Error fetching integrations:', err);
      toast.error('Failed to load integrations status.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadIntegrations();
  }, []);

  const loadProviderJobs = async (providerId: string) => {
    setLoadingProviderJobs(true);
    try {
      const jobsData = await fetchFromApi('/integrations/jobs');
      const list = Array.isArray(jobsData) ? jobsData : jobsData?.data || [];
      setProviderJobs(
        list.filter(
          (job: any) => !job?.type || job.type.toLowerCase() === providerId.toLowerCase(),
        ),
      );
    } catch (err) {
      console.error(`Error loading jobs for ${providerId}:`, err);
      setProviderJobs([]);
    } finally {
      setLoadingProviderJobs(false);
    }
  };

  useEffect(() => {
    if (selectedGuideProvider && activeTab === 'status') {
      loadProviderJobs(selectedGuideProvider);
    }
  }, [selectedGuideProvider, activeTab]);

  const handleToggle = async (providerId: string, isCurrentlyActive: boolean) => {
    setActionLoading(providerId);
    try {
      const nextStatus = isCurrentlyActive ? 'inactive' : 'active';
      const hasConfigEntries = Object.values(configForm).some(
        (v) => typeof v === 'string' && v.trim().length > 0,
      );
      const bodyPayload: Record<string, unknown> = {
        provider: providerId,
        status: nextStatus,
      };
      if (nextStatus === 'active' && hasConfigEntries) {
        bodyPayload.config = configForm;
      }

      await fetchFromApi('/integrations', {
        method: 'POST',
        body: JSON.stringify(bodyPayload),
      });

      if (nextStatus === 'active' && hasConfigEntries) {
        setConfigForm({});
      }
      await loadIntegrations();
      toast.success(`${providerId} integration status updated to ${nextStatus}!`);
    } catch (err) {
      console.error('Error toggling integration:', err);
      toast.error(
        `Failed to update ${providerId}: ${err instanceof Error ? err.message : 'Unknown error'}`,
      );
    } finally {
      setActionLoading(null);
    }
  };

  const handleSaveSettings = async () => {
    if (!selectedGuideProvider) return;
    setActionLoading(selectedGuideProvider);
    try {
      await fetchFromApi('/integrations', {
        method: 'POST',
        body: JSON.stringify({
          provider: selectedGuideProvider,
          status: 'active',
          config: configForm,
        }),
      });
      await loadIntegrations();
      setConfigForm({});
      toast.success('Configuration saved successfully!');
    } catch (err: any) {
      console.error('Save config failed:', err);
      toast.error(`Failed to save configuration: ${err.message || 'Unknown error'}`);
    } finally {
      setActionLoading(null);
    }
  };

  const handleSyncNow = async (providerId: string) => {
    setActionLoading(`sync-${providerId}`);
    try {
      await fetchFromApi(`/integrations/sync/${providerId}`, { method: 'POST' });
      toast.success(`Sync triggered for ${providerId}!`);
      await loadIntegrations();
    } catch (err) {
      console.error('Sync failed:', err);
      toast.error(
        `Failed to trigger sync: ${err instanceof Error ? err.message : 'Unknown error'}`,
      );
    } finally {
      setActionLoading(null);
    }
  };

  const activeProviderObj = selectedGuideProvider
    ? PROVIDERS.find((p) => p.id === selectedGuideProvider) || null
    : null;
  const activeDbRecord = selectedGuideProvider
    ? dbIntegrations.find((item) => item.provider.toLowerCase() === selectedGuideProvider)
    : undefined;

  return (
    <div className="space-y-8 text-slate-100">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-3xl font-extrabold text-white tracking-tight font-sans">
            Integrations Catalog
          </h2>
          <p className="text-sm text-slate-400 font-medium mt-0.5">
            Connect your existing data sources to compute real-time health intelligence.
          </p>
        </div>
        <button onClick={loadIntegrations} disabled={loading} className="btn-secondary">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Status
        </button>
      </div>

      {loading ? (
        <div className="py-20 text-center text-slate-400">
          <RefreshCw className="w-8 h-8 animate-spin mx-auto text-cyan-400 mb-2" />
          Loading catalog providers...
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {PROVIDERS.map((prov) => {
            const dbRecord = dbIntegrations.find((item) => item.provider.toLowerCase() === prov.id);
            return (
              <IntegrationCard
                key={prov.id}
                provider={prov}
                dbRecord={dbRecord}
                actionLoading={actionLoading}
                onUploadCsv={() => setIsUploadModalOpen(true)}
                onSyncNow={handleSyncNow}
                onConfigure={(providerId) => {
                  if (providerId === 'csv') {
                    setIsUploadModalOpen(true);
                  } else {
                    setConfigForm({});
                    setSelectedGuideProvider(providerId);
                    const isActive = dbRecord ? dbRecord.status === 'active' : false;
                    setActiveTab(isActive ? 'status' : 'overview');
                  }
                }}
              />
            );
          })}
        </div>
      )}

      {/* CSV Upload Modal */}
      <CsvUploadModal
        isOpen={isUploadModalOpen}
        onClose={() => setIsUploadModalOpen(false)}
        onSuccess={loadIntegrations}
      />

      {/* Integration Guide / Config Modal */}
      <IntegrationConfigModal
        provider={activeProviderObj}
        dbRecord={activeDbRecord}
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        configForm={configForm}
        setConfigForm={setConfigForm}
        actionLoading={actionLoading}
        providerJobs={providerJobs}
        loadingProviderJobs={loadingProviderJobs}
        copiedId={copiedId}
        onCopy={handleCopy}
        onClose={() => {
          setSelectedGuideProvider(null);
          setConfigForm({});
        }}
        onSaveSettings={handleSaveSettings}
        onToggle={handleToggle}
        getWebhookUrl={getWebhookUrl}
      />
    </div>
  );
}
