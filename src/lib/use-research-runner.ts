'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ResearchJob, ResearchMode } from './types';

interface UseResearchRunnerOptions {
  onJobDone?: (job: ResearchJob) => void;
  /**
   * Max /api/research/run requests in flight at once. Default: unlimited, which is the
   * single-item behaviour. The Batch tab sets 1 so a whole batch never fans out.
   */
  runConcurrency?: number;
  /** Called when the server reports the workspace is out of scan credits (HTTP 402). */
  onOutOfCredits?: () => void;
}

export function useResearchRunner(options?: UseResearchRunnerOptions) {
  const [jobsById, setJobsById] = useState<Record<string, ResearchJob>>({});
  const [enqueueError, setEnqueueError] = useState<string | null>(null);
  const [outOfCredits, setOutOfCredits] = useState(false);
  const runTriggeredRef = useRef<Set<string>>(new Set());
  const notifiedDoneRef = useRef<Set<string>>(new Set());
  const onJobDoneRef = useRef(options?.onJobDone);
  const onOutOfCreditsRef = useRef(options?.onOutOfCredits);
  const runLimit = options?.runConcurrency ?? Number.POSITIVE_INFINITY;
  const runInFlightRef = useRef(0);
  const runWaitingRef = useRef<Array<() => void>>([]);

  useEffect(() => {
    onJobDoneRef.current = options?.onJobDone;
    onOutOfCreditsRef.current = options?.onOutOfCredits;
  }, [options?.onJobDone, options?.onOutOfCredits]);

  const activeJobs = Object.values(jobsById).filter(
    (j) => j.status === 'queued' || j.status === 'running'
  );
  const isRunning = activeJobs.length > 0;

  const triggerRun = useCallback(async (jobId: string) => {
    if (runTriggeredRef.current.has(jobId)) return;
    runTriggeredRef.current.add(jobId);

    if (runInFlightRef.current >= runLimit) {
      await new Promise<void>((resolve) => runWaitingRef.current.push(resolve));
    }
    runInFlightRef.current += 1;

    try {
      const res = await fetch('/api/research/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobId }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        job?: ResearchJob;
        error?: string;
      };
      if (res.status === 402) {
        setOutOfCredits(true);
        onOutOfCreditsRef.current?.();
      }
      if (data.job) {
        const updatedJob = data.job;
        setJobsById((prev) => ({ ...prev, [updatedJob.id]: updatedJob }));
        if (updatedJob.status === 'done' && !notifiedDoneRef.current.has(updatedJob.id)) {
          notifiedDoneRef.current.add(updatedJob.id);
          onJobDoneRef.current?.(updatedJob);
        }
      } else if (!res.ok) {
        setJobsById((prev) => {
          const cur = prev[jobId];
          if (!cur) return prev;
          return {
            ...prev,
            [jobId]: {
              ...cur,
              status: 'failed',
              error: data.error || `Research failed (${res.status})`,
            },
          };
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Research request failed';
      setJobsById((prev) => {
        const cur = prev[jobId];
        if (!cur) return prev;
        return {
          ...prev,
          [jobId]: { ...cur, status: 'failed', error: msg },
        };
      });
    } finally {
      runInFlightRef.current -= 1;
      runWaitingRef.current.shift()?.();
    }
  }, [runLimit]);

  const startResearch = useCallback(
    async (itemIds: string[], mode: ResearchMode) => {
      if (itemIds.length === 0) return;
      setEnqueueError(null);

      try {
        const res = await fetch('/api/research/enqueue', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ itemIds, mode }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          jobs?: ResearchJob[];
          error?: string;
        };

        if (res.status === 402) {
          setOutOfCredits(true);
          onOutOfCreditsRef.current?.();
        }
        if (!res.ok || !data.jobs) {
          throw new Error(data.error || `Failed to start research (${res.status})`);
        }

        setJobsById((prev) => {
          const next = { ...prev };
          for (const j of data.jobs!) {
            next[j.id] = j;
          }
          return next;
        });

        for (const j of data.jobs) {
          void triggerRun(j.id);
        }
      } catch (err) {
        setEnqueueError(
          err instanceof Error ? err.message : 'Failed to start research'
        );
      }
    },
    [triggerRun]
  );

  /**
   * Adopt jobs started elsewhere (e.g. a batch resumed after leaving the page): queued/running
   * ones join the polling loop, finished ones just become readable via getLatestJobForItem.
   * Already-tracked jobs are only replaced by a newer status, never regressed.
   */
  const trackJobs = useCallback((jobs: ResearchJob[]) => {
    if (jobs.length === 0) return;
    setJobsById((prev) => {
      const next = { ...prev };
      for (const j of jobs) {
        const cur = next[j.id];
        if (cur && (cur.status === 'done' || cur.status === 'failed') && j.status !== cur.status) continue;
        next[j.id] = j;
      }
      return next;
    });
    for (const j of jobs) {
      if (j.status === 'done') notifiedDoneRef.current.add(j.id);
    }
  }, []);

  useEffect(() => {
    if (!isRunning) return;

    const poll = async () => {
      const ids = activeJobs.map((j) => j.id);
      if (ids.length === 0) return;

      try {
        const res = await fetch(
          `/api/research/status?jobIds=${encodeURIComponent(ids.join(','))}`
        );
        if (!res.ok) return;
        const data = (await res.json()) as { jobs?: ResearchJob[] };

        const updatedJobs = data.jobs ?? [];
        if (updatedJobs.length > 0) {
          setJobsById((prev) => {
            const next = { ...prev };
            for (const j of updatedJobs) {
              next[j.id] = j;
            }
            return next;
          });

          for (const j of updatedJobs) {
            if (j.status === 'done' && !notifiedDoneRef.current.has(j.id)) {
              notifiedDoneRef.current.add(j.id);
              onJobDoneRef.current?.(j);
            } else if (j.status === 'queued') {
              // Adopted job that was never run (e.g. page closed mid-batch): run it now.
              // claim_research_job is atomic and the credit debit is idempotent per job.
              void triggerRun(j.id);
            }
          }
        }
      } catch {
        // Keep polling on transient network blips
      }
    };

    const timer = window.setInterval(() => {
      void poll();
    }, 1500);

    return () => window.clearInterval(timer);
  }, [activeJobs, isRunning, triggerRun]);

  const getLatestJobForItem = useCallback(
    (itemId: string): ResearchJob | null => {
      const matching = Object.values(jobsById).filter((j) => j.item_id === itemId);
      if (matching.length === 0) return null;
      matching.sort(
        (a, b) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );
      return matching[0];
    },
    [jobsById]
  );

  return {
    jobsById,
    isRunning,
    outOfCredits,
    enqueueError,
    startResearch,
    trackJobs,
    getLatestJobForItem,
  };
}
