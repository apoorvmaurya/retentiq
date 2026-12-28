import { useEffect, useState, useRef } from 'react';
import { createClient } from '@/lib/supabase/client';

export function useHealthScoreRealtime(
  orgId: string | undefined,
  onScoreUpdate: (payload: {
    customer_id: string;
    score: number;
    risk_tier: string;
    churn_probability: number;
    top_risk_factors: string[];
    recommended_action: string;
  }) => void,
) {
  const [updatedRowId, setUpdatedRowId] = useState<string | null>(null);

  // Keep reference to latest callback to avoid sub/unsub cycles
  const callbackRef = useRef(onScoreUpdate);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    callbackRef.current = onScoreUpdate;
  }, [onScoreUpdate]);

  useEffect(() => {
    if (!orgId) return;

    const supabase = createClient();

    const channel = supabase
      .channel(`realtime-health-scores-${orgId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'health_scores',
          filter: `org_id=eq.${orgId}`,
        },
        (payload: any) => {
          if (payload.eventType === 'DELETE') return;
          const newRecord = payload.new;
          if (!newRecord || !newRecord.customer_id || newRecord.score === undefined) return;

          const score = Number(newRecord.score);
          const churnProbability = Number(newRecord.churn_probability);
          if (!Number.isFinite(score)) return;

          callbackRef.current({
            customer_id: newRecord.customer_id,
            score,
            risk_tier: newRecord.risk_tier,
            churn_probability: Number.isFinite(churnProbability) ? churnProbability : 0,
            top_risk_factors: Array.isArray(newRecord.top_risk_factors)
              ? newRecord.top_risk_factors
              : [],
            recommended_action: newRecord.recommended_action || '',
          });

          // Trigger the 600ms yellow highlight animation
          setUpdatedRowId(newRecord.customer_id);
          if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
          highlightTimerRef.current = setTimeout(() => {
            setUpdatedRowId(null);
            highlightTimerRef.current = null;
          }, 600);
        },
      )
      .subscribe();

    return () => {
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = null;
      }
      supabase.removeChannel(channel);
    };
  }, [orgId]);

  return { updatedRowId };
}
